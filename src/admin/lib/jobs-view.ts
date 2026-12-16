// How the Jobs page presents the jobs in src/admin/api/dev-actions.mjs (JOBS): grouped by what a
// job does, each with a short name, one line on what it does, and badges for what a run costs or
// touches. Design: the "Jobs" canvas (claude.ai/artifact/L4GJbnuAiUrmY8qUUVm4bV).

/** What a run costs or needs, shown as a badge before you press it. */
export type Badge = "kiro" | "neon" | "claude" | "cursor" | "free" | "local" | "video" | "brief" | "deploy" | "deploy-optional";
export const BADGES: Record<Badge, { text: string; tone: string }> = {
  kiro: { text: "Kiro credits", tone: "kiro" },
  neon: { text: "Neon credits", tone: "neon" },
  claude: { text: "Claude plan", tone: "plan" },
  cursor: { text: "Cursor plan", tone: "plan" },
  free: { text: "Free", tone: "free" },
  local: { text: "Free, local", tone: "free" },
  video: { text: "Needs a video id", tone: "input" },
  brief: { text: "Needs a brief", tone: "input" },
  deploy: { text: "Deploys to madewithwhat.net", tone: "deploy" },
  "deploy-optional": { text: "Deploys if you choose", tone: "deploy" },
};

/** One row: `ids` are the JOBS it stands for (the nightly row starts one of two). */
export type JobRow = { ids: string[]; name: string; detail: string; badges: Badge[]; kind?: "deploy" | "nightly" | "video" | "brief" };
export type JobSection = { id: string; title: string; note: string; subs: Array<{ label: string; rows: JobRow[] }> };

export const JOB_SECTIONS: JobSection[] = [
  {
    id: "seo", title: "SEO", note: "Grade and rewrite pages; a rewrite is kept only when it scores higher",
    subs: [{ label: "", rows: [
      { ids: ["score-pages"], name: "Score pages", detail: "Grades every article and 500+ star project that changed since its last score.", badges: ["neon"] },
      { ids: ["fix-seo"], name: "Rewrite project SEO", detail: "Sonnet 5 on Kiro rewrites projects below 70, lowest first; Neon grades each rewrite.", badges: ["kiro", "neon"] },
      { ids: ["fix-articles"], name: "Rewrite article SEO", detail: "Rewrites blog articles below 80 from their review; images, links and facts stay.", badges: ["kiro", "neon"] },
      { ids: ["fill-technologies"], name: "Fill technology pages", detail: "Title tag, meta description, hero and footer text for galleries below 80.", badges: ["claude", "cursor"] },
      { ids: ["fix-seo-local"], name: "Rewrite projects locally", detail: "The LM Studio model chosen in Settings rewrites every scored project below 80.", badges: ["local", "cursor"] },
      { ids: ["site-audit"], name: "Site audit", detail: "Reads every page of the last build: broken links, redirect chains, duplicates. About 30 s, offline.", badges: ["free"] },
    ] }],
  },
  {
    id: "quality", title: "Quality", note: "Check and fix what the site publishes, per content type (workers/quality); each run's result is in workers/logs/quality",
    subs: [
      { label: "Projects", rows: [
        { ids: ["quality-projects"], name: "Projects pipeline", detail: "New projects moderated and gallery-checked by Sonnet, new licenses from GitHub, then text claims, texts and links fixed.", badges: ["claude"] },
        { ids: ["quality-licenses"], name: "Refresh every license", detail: "Every project's license looked up again on GitHub (about 25 minutes).", badges: ["free"] },
        { ids: ["quality-identity"], name: "GitHub ids and renamed duplicates", detail: "Real ids for repos that lack one; repos published under an old and a current name merged.", badges: ["free"] },
      ] },
      { label: "Articles", rows: [
        { ids: ["quality-articles"], name: "Articles pipeline", detail: "Localhost links and broken fences repaired, internal links fixed; report on front matter and duplicate topics.", badges: ["free"] },
      ] },
      { label: "Videos", rows: [
        { ids: ["quality-videos"], name: "Videos pipeline", detail: "Summaries and transcriptions repaired and their links fixed; report on missing summaries, orphans and duplicates.", badges: ["free"] },
      ] },
      { label: "Site", rows: [
        { ids: ["quality-fix"], name: "Fix everything without models", detail: "Licenses, texts and links across projects, articles and videos.", badges: ["free"] },
        { ids: ["quality-report"], name: "Quality reports", detail: "Projects, articles and videos, with the affected records. Changes nothing.", badges: ["free"] },
        { ids: ["quality-crawl"], name: "Check the build", detail: "The pre-deploy gate: sitemap, canonicals, redirects and links of dist/. About 10 s.", badges: ["free"] },
      ] },
    ],
  },
  {
    id: "content", title: "Content", note: "Find, describe and publish projects, videos and articles",
    subs: [
      { label: "Projects", rows: [
        { ids: ["add-projects"], name: "Find and publish new projects", detail: "Searches GitHub, describes what it finds and adds it to the galleries.", badges: ["local"] },
        { ids: ["publish-projects"], name: "Publish projects", detail: "Writes the projects from Postgres into the gallery files.", badges: ["free"] },
        { ids: ["check-categories"], name: "Check categories", detail: "Checks the next 1,000 projects' categories with AI, likeliest-wrong first.", badges: ["local"] },
      ] },
      { label: "Videos", rows: [
        { ids: ["videos-scrape"], name: "Find new videos", detail: "Searches YouTube for videos about the galleries' technologies.", badges: ["free"] },
        { ids: ["videos-publish"], name: "Transcribe and publish videos", detail: "Transcribes, summarises and publishes the videos found.", badges: ["local"] },
        { ids: ["fix-summaries"], name: "Fix malformed summaries", detail: "Rewrites video summaries that came out broken.", badges: ["local"] },
        { ids: ["resummarize"], name: "Rewrite one video's summary", detail: "For one video, by its YouTube id.", badges: ["video"], kind: "video" },
        { ids: ["retranscribe"], name: "Re-enrich one video", detail: "Chapters and summary again, for one video.", badges: ["video"], kind: "video" },
      ] },
      { label: "Blog", rows: [
        { ids: ["write-article"], name: "Write an article", detail: "Writes a draft from your brief; nothing is published until you approve it.", badges: ["claude", "brief"], kind: "brief" },
        { ids: ["gsc-ideas"], name: "Refresh article ideas", detail: "Search Console queries with real demand, for the nightly writer.", badges: ["free"] },
        { ids: ["review-drafts"], name: "Review drafts", detail: "Advice on every draft; changes nothing.", badges: ["claude"] },
      ] },
    ],
  },
  {
    id: "publishing", title: "Publishing", note: "Build the site and put it live on madewithwhat.net",
    subs: [{ label: "", rows: [
      { ids: ["build"], name: "Production build", detail: "Builds the whole site into dist/ (about 20 minutes); changes nothing live.", badges: ["free"] },
      { ids: ["publish-due"], name: "Publish scheduled articles", detail: "Publishes the articles whose time has come; they go live with the next deploy.", badges: ["free"] },
      { ids: ["deploy", "build-deploy"], name: "Deploy", detail: "Uploads dist/ to the live site and deletes files the build no longer has; can build first.", badges: ["deploy"], kind: "deploy" },
      { ids: ["nightly", "nightly-deploy"], name: "Nightly run", detail: "Everything the nightly does (new projects, videos, articles, build), with or without the deploy at the end.", badges: ["deploy-optional"], kind: "nightly" },
    ] }],
  },
];

/** The short name of a job id, for the running card and the history. */
export const JOB_NAMES: Record<string, string> = Object.fromEntries(
  JOB_SECTIONS.flatMap((s) => s.subs.flatMap((sub) => sub.rows.flatMap((r) => r.ids.map((id) => [id, r.name])))),
);
