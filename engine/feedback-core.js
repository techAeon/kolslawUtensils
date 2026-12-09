// Shared by the Word panes, the feedback page and the Netlify function.
// Reports carry diagnostics only: tool, version, host, platform and a scrubbed error.
// Document or claim text is never collected here. The user may paste a snippet
// themselves, on the feedback page, after a warning.

export const FEEDBACK_PATH = "/feedback/";
export const KINDS = ["bug", "idea", "other"];
export const LIMITS = {message: 4000, snippet: 2000, email: 200, field: 120, error: 300, stack: 600};

// The only diagnostic keys a report may carry, in display order.
export const DIAGNOSTIC_KEYS = ["tool", "version", "host", "hostVersion", "platform", "error", "stack"];
export const DIAGNOSTIC_LABELS = {
  tool: "Tool", version: "Tool version", host: "Host app", hostVersion: "Host version",
  platform: "Platform", error: "Error", stack: "Where in the code"
};

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim().slice(0, max);

// Keeps "file.js:line:col" for each frame and drops URLs, query strings and anything else.
export function scrubStack(stack) {
  const frames = [];
  for (const m of String(stack || "").matchAll(/([\w.-]+\.(?:m?js|html))(?:\?[^\s:)]*)?:(\d+)(?::(\d+))?/g)) {
    const frame = m[1] + ":" + m[2] + (m[3] ? ":" + m[3] : "");
    if (frames[frames.length - 1] !== frame) frames.push(frame);
    if (frames.length === 8) break;
  }
  return frames.join(" < ").slice(0, LIMITS.stack);
}

// An error becomes its type, a short message and code locations. Quoted text in a message
// is replaced, in case a message ever echoes document content.
export function scrubError(error) {
  if (!error) return {};
  const name = clip(error.name || "Error", 40);
  const message = clip(error.message ?? error, LIMITS.error)
    .replace(/(["“”'‘’])[^"“”'‘’]{1,}\1/g, "\"…\"");
  return {error: name + ": " + message, stack: scrubStack(error.stack)};
}

export function cleanDiagnostics(input = {}) {
  const out = {};
  for (const key of DIAGNOSTIC_KEYS) {
    const max = key === "error" ? LIMITS.error + 50 : key === "stack" ? LIMITS.stack : LIMITS.field;
    const value = clip(input[key], max);
    if (value) out[key] = value;
  }
  return out;
}

export function diagnosticsFromQuery(search) {
  const params = new URLSearchParams(search);
  return cleanDiagnostics(Object.fromEntries(DIAGNOSTIC_KEYS.map(k => [k, params.get(k)])));
}

export function feedbackUrl(origin, diagnostics) {
  const url = new URL(FEEDBACK_PATH, origin);
  if (KINDS.includes(diagnostics?.kind)) url.searchParams.set("kind", diagnostics.kind);
  for (const [k, v] of Object.entries(cleanDiagnostics(diagnostics))) url.searchParams.set(k, v);
  return url.href;
}

export function diagnosticsText(diagnostics) {
  return Object.entries(cleanDiagnostics(diagnostics))
    .map(([k, v]) => DIAGNOSTIC_LABELS[k] + ": " + v).join("\n");
}

// Checks a submitted report. Returns {report} or {error}.
export function validateReport(body) {
  if (!body || typeof body !== "object") return {error: "Malformed report."};
  const kind = KINDS.includes(body.kind) ? body.kind : "other";
  const message = clip(body.message, LIMITS.message + 1);
  if (message.length < 5) return {error: "Please describe the problem or idea."};
  if (message.length > LIMITS.message) return {error: "The description is too long."};
  const snippet = String(body.snippet ?? "").trim();
  if (snippet.length > LIMITS.snippet) return {error: "The snippet is too long."};
  const email = clip(body.email, LIMITS.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return {error: "That email address does not look right."};
  return {report: {kind, message, snippet, email, diagnostics: cleanDiagnostics(body.diagnostics)}};
}

// Stops "@name" pinging GitHub users and "#12" linking issues from untrusted text.
const defuse = text => text.replace(/@(?=\w)/g, "@​").replace(/#(?=\d)/g, "#​");
const fence = text => {
  const ticks = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(m => m[0].length + 1)));
  return ticks + "text\n" + text + "\n" + ticks;
};

export function issueTitle(report) {
  const tool = report.diagnostics.tool || "Utensils";
  const first = report.message.split(/\r?\n/)[0].replace(/\s+/g, " ").slice(0, 70);
  return defuse("[" + report.kind + "] " + tool + ": " + first);
}

export function issueBody(report) {
  const parts = ["### Report", fence(report.message)];
  if (report.snippet) parts.push("### Snippet the user chose to include", fence(report.snippet));
  const diag = diagnosticsText(report.diagnostics);
  parts.push("### Diagnostics", diag ? fence(diag) : "_None included._");
  parts.push("### Contact", report.email ? "Reply to: " + defuse(report.email) : "_No reply address given._");
  parts.push("", "_Sent from the in-tool feedback form._");
  return parts.join("\n\n");
}

export function issueLabels(report) {
  const labels = ["feedback", report.kind];
  if (report.diagnostics.tool) labels.push("tool: " + report.diagnostics.tool.toLowerCase().replace(/[^a-z0-9 -]/g, "").slice(0, 40));
  return labels;
}

// Used when the server is unavailable. Snippets are left out of email on purpose.
export function mailtoUrl(address, report) {
  const lines = [report.message, "", "---", diagnosticsText(report.diagnostics)];
  const subject = "Utensils " + report.kind + ": " + (report.diagnostics.tool || "feedback");
  return "mailto:" + address + "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(lines.join("\n").slice(0, 1800));
}
