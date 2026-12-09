import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../engine/feedback-core.js";
import {createHandler, rateLimiter, RATE} from "../netlify/functions/feedback.mjs";

test("Stacks keep file names and line numbers only", () => {
  const stack = "TypeError: x\n    at push (https://utensils.kolslaw.com/word/converter.js?v=240:52:9)\n    at https://utensils.kolslaw.com/word/converter.js?v=240:52:9\n    at Word.run (blob:abc/word-runtime.js:10:2)";
  assert.equal(core.scrubStack(stack), "converter.js:52:9 < word-runtime.js:10:2");
});

test("Quoted text in error messages is removed", () => {
  const {error} = core.scrubError(Object.assign(Error('Could not find "a fastening member configured to" in claim 3'), {name: "Error"}));
  assert.equal(error, 'Error: Could not find "…" in claim 3');
});

test("Diagnostics from the address keep only known keys and short values", () => {
  const d = core.diagnosticsFromQuery("?tool=TC%20Converter&version=2.4&claims=secret&host=" + "W".repeat(500));
  assert.deepEqual(Object.keys(d), ["tool", "version", "host"]);
  assert.equal(d.host.length, core.LIMITS.field);
});

test("A pane link carries the kind and diagnostics", () => {
  const url = new URL(core.feedbackUrl("https://utensils.kolslaw.com", {tool: "Claim Tools", kind: "bug", text: "x"}));
  assert.equal(url.pathname, "/feedback/");
  assert.equal(url.searchParams.get("kind"), "bug");
  assert.equal(url.searchParams.get("text"), null);
});

test("Issues defuse mentions and cannot break out of the fence", () => {
  const {report} = core.validateReport({kind: "bug", message: "@octocat see #1\n```\n# heading", diagnostics: {tool: "TC Converter"}});
  const body = core.issueBody(report);
  // Inside a fence GitHub neither pings mentions nor links issues. The title is defused.
  assert.match(body, /````text\n@octocat see #1\n```\n# heading\n````/);
  assert.doesNotMatch(core.issueTitle(report), /@octocat|#1\b/);
  assert.match(core.issueTitle(report), /^\[bug\] TC Converter: /);
  assert.deepEqual(core.issueLabels(report), ["feedback", "bug", "tool: tc converter"]);
});

test("Email fallback leaves the snippet out", () => {
  const {report} = core.validateReport({kind: "bug", message: "It broke", snippet: "CONFIDENTIAL", diagnostics: {tool: "X"}});
  assert.doesNotMatch(decodeURIComponent(core.mailtoUrl("a@b.com", report)), /CONFIDENTIAL/);
});

test("Validation rejects short messages and bad email", () => {
  assert.ok(core.validateReport({message: "hi"}).error);
  assert.ok(core.validateReport({message: "a real report", email: "nope"}).error);
  assert.ok(core.validateReport({message: "a real report", snippet: "x".repeat(2001)}).error);
});

const env = {FEEDBACK_GITHUB_TOKEN: "t", FEEDBACK_REPO: "techAeon/feedback"};
const post = (body, headers = {}) => new Request("https://utensils.kolslaw.com/api/feedback", {
  method: "POST", headers: {"content-type": "application/json", origin: "https://utensils.kolslaw.com", ...headers},
  body: typeof body === "string" ? body : JSON.stringify(body)
});
const good = {kind: "bug", message: "Push did nothing", elapsed: 9000, diagnostics: {tool: "TC Converter"}};
function harness(over = {}) {
  const calls = [];
  const handler = createHandler({env, allow: async () => true, fetch: async (url, init) => { calls.push({url, init}); return new Response("{}", {status: 201}); }, ...over});
  return {handler, calls};
}

test("A valid report becomes one GitHub issue in the configured repo", async () => {
  const {handler, calls} = harness();
  const res = await handler(post(good), {ip: "1.2.3.4"});
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.github.com/repos/techAeon/feedback/issues");
  assert.equal(calls[0].init.headers.Authorization, "Bearer t");
});

test("Honeypot and instant submissions are dropped silently", async () => {
  const {handler, calls} = harness();
  assert.equal((await handler(post({...good, website: "x"}))).status, 200);
  assert.equal((await handler(post({...good, elapsed: 100}))).status, 200);
  assert.equal(calls.length, 0);
});

test("Foreign origins, oversized bodies, missing setup and rate limits are refused", async () => {
  const {handler} = harness();
  assert.equal((await handler(post(good, {origin: "https://evil.example"}))).status, 403);
  assert.equal((await handler(post("x".repeat(20000)))).status, 413);
  assert.equal((await harness({env: {}}).handler(post(good))).status, 503);
  assert.equal((await harness({allow: async () => false}).handler(post(good))).status, 429);
});

test("The rate limiter allows a few reports an hour per connection", async () => {
  const data = new Map(), store = {get: async k => data.get(k) ?? null, setJSON: async (k, v) => data.set(k, v)};
  const allow = rateLimiter(store, () => 1e12);
  const results = [];
  for (let i = 0; i <= RATE.perHour; i++) results.push(await allow("1.2.3.4"));
  assert.deepEqual(results, [...Array(RATE.perHour).fill(true), false]);
  assert.equal(await allow("5.6.7.8"), true);
  assert.ok([...data.keys()].every(k => !k.includes("1.2.3.4")));
});
