// Claim status paragraph for remarks: "Claims 1–5 and 7 are amended." Pure logic.
// A template is Markdown with {variables}. A line that uses a variable with no
// claims is dropped, so "{New} {new_is} new." vanishes when nothing is new.

export const DEFAULT_TEMPLATE = [
  "Upon entry of this amendment, {pending} {pending_is} pending.",
  "{Amended} {amended_is} amended.",
  "{Cancelled} {cancelled_is} cancelled without prejudice or disclaimer.",
  "{New} {new_is} new.",
  "{Withdrawn} {withdrawn_is} withdrawn.",
  "No new matter has been added."
].join("\n\n");

export const GROUPS = {
  pending: "every claim that is not cancelled or not entered",
  amended: "Currently Amended, including Withdrawn - Currently Amended",
  cancelled: "Cancelled or Canceled",
  new: "New, including Withdrawn - New",
  withdrawn: "Withdrawn, in any form",
  original: "Original",
  presented: "Previously Presented, including Withdrawn - Previously Presented",
  notentered: "Not Entered"
};

const cancelled = c => /^cancell?ed$/i.test(c.status);
export function groups(all) {
  const raw = c => (c.rawStatus || c.status || "").toLowerCase();
  const pick = test => [...new Set(all.filter(test).map(c => c.number))].sort((a, b) => a - b);
  return {
    pending: pick(c => !cancelled(c) && c.status !== "Not Entered"),
    amended: pick(c => c.status === "Currently Amended" || /currently amended/.test(raw(c))),
    cancelled: pick(cancelled),
    new: pick(c => c.status === "New" || (c.status === "Withdrawn" && /\bnew\b/.test(raw(c)))),
    withdrawn: pick(c => c.status === "Withdrawn"),
    original: pick(c => c.status === "Original" || (c.status === "Withdrawn" && /original/.test(raw(c)))),
    presented: pick(c => c.status === "Previously Presented" || /previously presented/.test(raw(c))),
    notentered: pick(c => c.status === "Not Entered")
  };
}

// [1,2,3,4,5,7,9] -> "1–5, 7, and 9". Two in a row stay separate: "1 and 2".
export function compress(numbers) {
  const parts = [];
  for (let i = 0; i < numbers.length; i++) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j++;
    if (j - i >= 2) { parts.push(numbers[i] + "–" + numbers[j]); i = j; }
    else parts.push(String(numbers[i]));
  }
  if (parts.length < 3) return parts.join(" and ");
  return parts.slice(0, -1).join(", ") + ", and " + parts[parts.length - 1];
}

function values(all) {
  const out = {};
  for (const [name, numbers] of Object.entries(groups(all))) {
    const plural = numbers.length !== 1 || /–/.test(compress(numbers));
    const list = numbers.length ? (plural ? "claims " : "claim ") + compress(numbers) : "";
    out[name] = list;
    out[name[0].toUpperCase() + name.slice(1)] = list && list[0].toUpperCase() + list.slice(1);
    out[name + "_numbers"] = compress(numbers);
    out[name + "_count"] = String(numbers.length);
    out[name + "_is"] = plural ? "are" : "is";
    out[name + "_has"] = plural ? "have" : "has";
  }
  return out;
}
export function variableNames() { return Object.keys(values([])); }

export function render(template, all) {
  const v = values(all), g = groups(all);
  const names = line => [...line.matchAll(/\{([A-Za-z_]+)\}/g)].map(m => m[1]);
  const unknown = names(template).filter(n => !(n in v));
  if (unknown.length) throw Error("Unknown variable in the claim status template: {" + unknown[0] + "}.");
  // A line survives only if each group it names has claims. Counts may be zero.
  const filled = n => /_count$/.test(n) || g[n.toLowerCase().replace(/_(is|has|numbers)$/, "")].length > 0;
  return template.split("\n").filter(line => names(line).every(filled))
    .map(line => line.replace(/\{([A-Za-z_]+)\}/g, (_, n) => v[n]))
    .join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// Plain text and simple HTML from the Markdown subset the template allows.
export function toPlain(markdown) {
  return markdown.replace(/\*\*(.+?)\*\*/g, "$1").replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1$2").replace(/(^|\W)_(.+?)_(?=\W|$)/g, "$1$2");
}
const escape = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function toHtml(markdown) {
  return markdown.split(/\n{2,}/).map(p => "<p>" + escape(p).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<i>$2</i>").replace(/(^|\W)_(.+?)_(?=\W|$)/g, "$1<i>$2</i>")
    .replace(/\n/g, "<br>") + "</p>").join("");
}
