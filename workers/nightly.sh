#!/usr/bin/env bash
# Nightly content run, started by cron (see the crontab line below):
#   crawl until 100 new projects pass the filters → write the About text for every one of them
#   → publish them once → 10 transcribed videos
#   → commit the new content (locally, never pushed) → production build → S3 deploy.
#
# Blog articles are not written here: the editor writes one on request from the
# admin (workers/posts/write_article.py) and approves and schedules it
# (approve.py); workers/posts/publish_due.py deploys it when it is due. The
# build below includes any approved article whose time has come. New projects go
# live only if they clear the bar in workers/projects/publish.py (NEW_PROJECT_MIN_STARS).
#
#   0 2 * * * /home/secret/Code/MadeWith/workers/nightly.sh
#
# Needs, without anyone at the keyboard:
#   - LM Studio's local server on http://localhost:1234 (LM Studio → Developer →
#     "Start server", and enable starting it on login). Models load on demand.
#   - The passwordless VPN rule: run once `sudo workers/videos/install-vpn-sudoers.sh`.
#   - AWS keys in .env (deploy_s3.py reads them).
#
# Each run logs to workers/logs/nightly/<date>.log (gitignored). A step that
# fails is logged and the run moves on, but nothing is deployed unless the
# build succeeds. Counts are overridable: NIGHTLY_TARGET (stop the GitHub crawl
# once this many new projects pass the filters, default 100; the crawl is still
# time-boxed by NIGHTLY_CRAWL_HOURS), NIGHTLY_PROJECTS (cap on new projects
# per night; unset = all that pass the filters), NIGHTLY_DESCRIBE (cap on the
# About texts written for them; unset = every new project, the rest otherwise
# publish with their GitHub text), NIGHTLY_VIDEOS,
# NIGHTLY_CRAWL_HOURS, NIGHTLY_DEPLOY=0 to skip the deploy.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# Options from workers/nightly.conf (the control panel's Settings page). A
# variable already set in the environment wins, so one run can override it.
if [[ -f "$ROOT/workers/nightly.conf" ]]; then
  while IFS='=' read -r key value; do
    [[ "$key" =~ ^(NIGHTLY_[A-Z_]+|NEW_PROJECT_MIN_STARS)$ ]] || continue
    [[ -n "${!key+x}" ]] && continue
    export "$key=$value"
  done < "$ROOT/workers/nightly.conf"
fi

# cron starts with a bare PATH: add bun, node, LM Studio and the system tools.
export PATH="$HOME/.bun/bin:$HOME/.local/share/mise/shims:$HOME/.lmstudio/bin:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
export PYTHONUNBUFFERED=1

TARGET="${NIGHTLY_TARGET:-100}"         # stop crawling at this many new projects
PROJECTS="${NIGHTLY_PROJECTS:-}"       # empty: no cap on new projects
DESCRIBE="${NIGHTLY_DESCRIBE:-}"      # empty: describe every new project
VIDEOS="${NIGHTLY_VIDEOS:-10}"
CRAWL_HOURS="${NIGHTLY_CRAWL_HOURS:-2}"
DEPLOY="${NIGHTLY_DEPLOY:-1}"
LLM_URL="${LLM_BASE_URL:-http://localhost:1234/v1}"

LOG_DIR="$ROOT/workers/logs/nightly"
mkdir -p "$LOG_DIR"
LOG="$LOG_DIR/$(date +%F).log"
exec >>"$LOG" 2>&1

# One run at a time (a slow night must not overlap the next).
exec 9>"${XDG_RUNTIME_DIR:-/tmp}/madewith-nightly.lock"
if ! flock -n 9; then
  echo "$(date '+%F %T') another nightly run is still going — skipping"
  exit 0
fi

failures=()
section() { printf '\n==== %s  %s ====\n' "$(date '+%F %T')" "$*"; }
run_step() {  # run_step <label> <command...>
  local label="$1"; shift
  section "$label"
  local rc=0
  "$@" || rc=$?
  if (( rc != 0 )); then
    echo "!! $label failed (exit $rc)"
    failures+=("$label")
    return 1
  fi
}

section "nightly start: crawl to $TARGET new projects, describe ${DESCRIBE:-all of them}, publish ${PROJECTS:-all of them}, $VIDEOS videos"

# --- prerequisites ---------------------------------------------------------
run_step "start Postgres" bun run db:start || true

if ! curl -sf --max-time 5 "$LLM_URL/models" >/dev/null; then
  # The lms CLI can start the server when it is paired with the app.
  lms server start >/dev/null 2>&1 || true
  sleep 5
fi
if ! curl -sf --max-time 5 "$LLM_URL/models" >/dev/null; then
  echo "!! LM Studio server not reachable at $LLM_URL — every step needs it; stopping."
  echo "   Open LM Studio → Developer → Start server (and enable it on login)."
  exit 1
fi

# --- content -----------------------------------------------------------------
# NEW_PROJECTS_LIMIT only when a cap is set: unset, every repo that passes the
# filters is published.
run_step "add:projects" env NEW_PROJECTS_TARGET="$TARGET" ${PROJECTS:+NEW_PROJECTS_LIMIT="$PROJECTS"} ${DESCRIBE:+ENRICH_LIMIT="$DESCRIBE"} \
  CRAWL_HOURS="$CRAWL_HOURS" bun run add:projects
run_step "add:videos" env VIDEO_LIMIT="$VIDEOS" bun run add:videos </dev/null
# Content quality on what was just published (workers/quality), one pipeline per content type,
# each its own step: projects (moderation and gallery fit of new repos by Claude, licenses from
# GitHub, text claims, texts, links, report), articles and videos (texts, links, report). Every
# stage's result is in workers/logs/quality/<date>/.
run_step "quality: projects" bun run quality run projects --apply || true
run_step "quality: articles" bun run quality run articles --apply || true
run_step "quality: videos" bun run quality run videos --apply || true
# Daily stars and forks of every published repo (repository_star_snapshots / repository_metrics):
# the observations growth rankings and Insights trends need. About 8 minutes, GitHub GraphQL only.
run_step "metrics: daily GitHub counts" bun run quality run projects.metrics --apply || true

# --- commit the content (only content paths; your other work is untouched) ---
CONTENT=(src/data src/content/blog public/assets workers/posts/data src/config/project-categories.json src/config/moderation.json src/config/hidden-projects.json src/config/project-overrides.json)
section "commit content"
git add -- "${CONTENT[@]}"
if git diff --cached --quiet -- "${CONTENT[@]}"; then
  echo "nothing new to commit"
else
  # --only commits just these paths, even if something else is staged.
  git commit --only -q -m "content: nightly update $(date +%F)" -- "${CONTENT[@]}" \
    && git log --oneline -1 || failures+=("commit")
fi

# --- build and deploy --------------------------------------------------------
if run_step "build" bun run build; then
  # The build stamps the sitemap date of every project page whose content
  # changed (src/config/page-lastmod.json) and records every blog/video URL it
  # published (src/config/published-content.json, so removed ones redirect);
  # keep both with the content.
  BUILD_STATE=(src/config/page-lastmod.json src/config/published-content.json)
  git add -- "${BUILD_STATE[@]}"
  if ! git diff --cached --quiet -- "${BUILD_STATE[@]}"; then
    git commit --only -q -m "content: page dates and published pages $(date +%F)" -- "${BUILD_STATE[@]}" \
      || failures+=("commit build state")
  fi
  if [[ "$DEPLOY" == 1 ]]; then
    # The SEO checks on the build (sitemap, canonicals, redirects, links): a failing build is not
    # uploaded (workers/utils/crawl_site.py; report in workers/logs/seo/crawl/).
    if run_step "seo-check" bun run seo:crawl; then
      run_step "deploy" bun run deploy:s3 --delete || true
    else
      echo "deploy skipped: the SEO check failed"
    fi
  else
    echo "deploy skipped (NIGHTLY_DEPLOY=$DEPLOY)"
  fi
else
  echo "!! build failed — nothing deployed; the live site keeps yesterday's version"
fi

section "nightly done"
if (( ${#failures[@]} )); then
  echo "steps with problems: ${failures[*]}"
  exit 1
fi
echo "all steps OK"
