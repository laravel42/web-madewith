// Actions behind the dev-only admin panel, served at /admin/dev-api/<action> by
// a Vite dev-server middleware (devAdminApi in astro.config.mjs). The production
// build never includes it.
//
// Every call must come from the dev server's own pages: the host must be
// localhost and the request must carry the x-admin-dev header (a cross-site page
// cannot add a custom header without a CORS preflight, which this never answers).
import { execFile, spawn } from "node:child_process";
import { join } from "node:path";

const SLUG = /^[a-z0-9][a-z0-9-]{0,180}$/;

function run(root, cmd, args, timeoutMs = 600_000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd: root, timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      resolve({ code, output: `${stdout}${stderr}`.trim() });
    });
  });
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export async function handleDevAdmin(req, res, root) {
  const url = new URL(req.url, "http://localhost");
  const host = (req.headers.host || "").replace(/:\d+$/, "");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host) || req.headers["x-admin-dev"] !== "1") {
    return send(res, 403, { error: "dev admin only" });
  }
  const action = url.pathname.replace(/^\/admin\/dev-api\//, "").replace(/\/$/, "");
  const py = join(root, "workers", ".venv", "bin", "python");
  const posts = join(root, "workers", "posts");

  if (req.method === "GET" && action === "status") {
    const part = url.searchParams.get("part") || "";
    if (!["videos", "projects"].includes(part)) return send(res, 400, { error: "part must be videos or projects" });
    const { output } = await run(root, py, [join(root, "workers", "admin", "dev_status.py"), part], 180_000);
    try {
      return send(res, 200, JSON.parse(output.split("\n").filter((l) => l.startsWith("{")).at(-1) || "{}"));
    } catch {
      return send(res, 500, { error: output.slice(-500) });
    }
  }
  if (req.method !== "POST") return send(res, 405, { error: "POST only" });

  const body = await readJson(req);
  const slug = String(body.slug || "");
  switch (action) {
    case "approve":
    case "reject": {
      if (!SLUG.test(slug)) return send(res, 400, { error: "bad slug" });
      const r = await run(root, py, [join(posts, "approve.py"), ...(action === "reject" ? ["--reject"] : []), slug]);
      return send(res, r.code === 0 ? 200 : 500, { ok: r.code === 0, output: r.output });
    }
    case "review": {
      if (!SLUG.test(slug)) return send(res, 400, { error: "bad slug" });
      const r = await run(root, py, [join(posts, "review.py"), ...(body.rulesOnly ? ["--rules-only"] : []), slug]);
      return send(res, r.code === 0 ? 200 : 500, { ok: r.code === 0, output: r.output });
    }
    case "nightly-start": {
      // A detached systemd unit, as cron would start it; nightly.sh logs to
      // workers/logs/nightly/<date>.log and refuses to overlap a running night.
      const unit = `madewith-nightly-manual-${Date.now()}`;
      const child = spawn(
        "systemd-run",
        ["--user", `--unit=${unit}`, `--working-directory=${root}`, `--setenv=NIGHTLY_DEPLOY=${body.deploy ? 1 : 0}`,
          join(root, "workers", "nightly.sh")],
        { cwd: root, detached: true, stdio: "ignore" },
      );
      child.unref();
      return send(res, 200, { ok: true, output: `started ${unit} (deploy ${body.deploy ? "on" : "off"})` });
    }
    default:
      return send(res, 404, { error: "unknown action" });
  }
}
