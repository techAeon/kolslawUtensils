// POST /api/feedback: files an in-tool report as a GitHub issue with a server-side token.
// Settings (Netlify > Site configuration > Environment variables):
//   FEEDBACK_GITHUB_TOKEN  fine-grained token with Issues: read and write on FEEDBACK_REPO only
//   FEEDBACK_REPO          owner/name, e.g. techAeon/kolslawUtensils-feedback
// Without them the function answers 503 and the page offers email instead.
import {getStore} from "@netlify/blobs";
import {createHash} from "node:crypto";
import {validateReport, issueTitle, issueBody, issueLabels} from "../../engine/feedback-core.js";

export const RATE = {perHour: 5, perDay: 20};
const MAX_BYTES = 16 * 1024;
const MIN_FILL_MS = 3000;
const ALLOWED_ORIGIN = /^https:\/\/(utensils\.kolslaw\.com|[\w-]+--[\w-]+\.netlify\.app|[\w-]+\.netlify\.app)$/;

const reply = (status, body) => new Response(JSON.stringify(body), {
  status, headers: {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"}
});

// Counts reports per hashed IP. The raw IP is never stored.
export function rateLimiter(store, now = () => Date.now()) {
  return async ip => {
    const t = now();
    const key = "ip-" + createHash("sha256").update(String(ip || "unknown")).digest("hex").slice(0, 32);
    const seen = ((await store.get(key, {type: "json"})) || []).filter(x => t - x < 86400000);
    if (seen.filter(x => t - x < 3600000).length >= RATE.perHour || seen.length >= RATE.perDay) return false;
    seen.push(t);
    await store.setJSON(key, seen);
    return true;
  };
}

export function createHandler({env, fetch: send = fetch, allow}) {
  return async (req, context = {}) => {
    if (req.method !== "POST") return reply(405, {error: "Use POST."});
    const origin = req.headers.get("origin");
    if (origin && !ALLOWED_ORIGIN.test(origin)) return reply(403, {error: "Unknown origin."});
    if (!(req.headers.get("content-type") || "").includes("application/json")) return reply(415, {error: "Send JSON."});
    const raw = await req.text();
    if (raw.length > MAX_BYTES) return reply(413, {error: "The report is too large."});
    let body;
    try { body = JSON.parse(raw); } catch (_) { return reply(400, {error: "Malformed report."}); }

    // Bots fill the hidden field or submit instantly. Pretend success so they learn nothing.
    if (body.website || !(Number(body.elapsed) >= MIN_FILL_MS)) return reply(200, {ok: true});

    const {report, error} = validateReport(body);
    if (error) return reply(400, {error});
    if (!env.FEEDBACK_GITHUB_TOKEN || !/^[\w.-]+\/[\w.-]+$/.test(env.FEEDBACK_REPO || ""))
      return reply(503, {error: "Reports are not set up yet.", fallback: "email"});
    if (!(await allow(context.ip || req.headers.get("x-nf-client-connection-ip"))))
      return reply(429, {error: "Too many reports from this connection. Please try again later.", fallback: "email"});

    const res = await send("https://api.github.com/repos/" + env.FEEDBACK_REPO + "/issues", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + env.FEEDBACK_GITHUB_TOKEN,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "kolslaw-utensils-feedback",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({title: issueTitle(report), body: issueBody(report), labels: issueLabels(report)})
    });
    if (!res.ok) {
      console.error("GitHub issue creation failed with status " + res.status);
      return reply(502, {error: "The report could not be filed.", fallback: "email"});
    }
    return reply(200, {ok: true});
  };
}

export default (req, context) => createHandler({
  env: process.env,
  allow: rateLimiter(getStore({name: "feedback-rate", consistency: "strong"}))
})(req, context);

export const config = {path: "/api/feedback"};
