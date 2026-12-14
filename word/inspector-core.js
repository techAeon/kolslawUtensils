// Claim Inspector: an issues-only review of a claim set, in three groups.
//   Antecedent  "the X" without an earlier "a X" in the claim or its parents.
//   Structure   numbering, dependencies, preambles that do not match the parent,
//               multiple dependent claims and claim counts over the fee thresholds.
//   Wording     35 U.S.C. 112(f) and 112(b) triggers, patent profanity, undefined
//               acronyms, "and/or", repeated words and other grammar.
// Pure logic, no Word calls, so it runs in the pane, in node tests and in a browser.
// Every finding is a prompt for the drafter's judgment, not a ruling.
import * as review from "./review.js?v=240";

export const GROUPS = Object.freeze([
  {key: "antecedent", label: "Antecedent"},
  {key: "structure", label: "Structure"},
  {key: "wording", label: "Wording"},
]);

// Wording checks the user can switch off in the pane. All on by default.
export const WORDING_CHECKS = Object.freeze([
  {key: "f112", label: "§ 112(f) terms"},
  {key: "b112", label: "§ 112(b) terms"},
  {key: "profanity", label: "Patent profanity"},
  {key: "acronyms", label: "Undefined acronyms"},
  {key: "andor", label: "“and/or”"},
  {key: "grammar", label: "Grammar"},
]);

const inactive = c => /^(cancell?ed|withdrawn|not entered)$/i.test(c.status);
const flat = s => s.replace(/\s+/g, " ");
const finding = (c, group, title, note, phrase = "", kind = "warn", extra = {}) =>
  ({number: c.number, group, title, note, phrase, kind, ...extra});

// ── Structure ──────────────────────────────────────────────────────────────

// The subject of an independent claim, e.g. "computer-implemented method" from
// "A computer-implemented method of routing packets, comprising:".
const subjectStop = /^(?:comprising|comprises|including|includes|consisting|consists|having|has|for|of|to|in|on|that|which|wherein|configured|operable|adapted|storing|being|according|with|where|whereby|by|at)$/i;
export function subject(c) {
  const m = flat(c.text).match(/^\s*(?:an?|one or more)\s+([^,:;.]+)/i);
  if (!m) return "";
  const words = [];
  for (const w of m[1].split(" ")) {
    if (!w || subjectStop.test(w)) break;
    words.push(w);
    if (words.length === 6) break;
  }
  return words.join(" ");
}
const head = phrase => phrase.split(/\s+/).pop()?.toLowerCase().replace(/s$/, "") || "";

// The noun a dependent claim opens with: "The method of claim 1" -> "method".
const dependentOpening = /^\s*(the|an?)\s+((?:[\w-]+\s+){0,5}?[\w-]+)\s+(?:of|according to|as (?:recited|claimed|defined|set forth) in|as in|in accordance with)\s+(?:any(?: one)? of |one of |either of )?(?:the )?(?:preceding |previous )?claims?\b/i;

function rootOf(c, nodes) {
  const seen = new Set();
  let at = c;
  while (at && at.parents.length && !seen.has(at.number)) {
    seen.add(at.number);
    const next = nodes.get(at.parents[0]);
    if (!next || next.number >= at.number) return null;
    at = next;
  }
  return at === c ? null : at;
}

export function preambles(set) {
  const out = [], nodes = new Map(set.map(c => [c.number, {...c, ...review.references(c)}]));
  for (const c of nodes.values()) {
    if (inactive(c) || !c.parents.length) continue;
    const m = flat(c.text).match(dependentOpening);
    const root = rootOf(c, nodes);
    if (!m || !root || inactive(root)) continue;
    const wanted = subject(root);
    if (!wanted) continue;
    const said = m[2];
    const rootWords = flat(root.text).split(/[\s,;:]+/).slice(0, 14).map(w => w.toLowerCase().replace(/s$/, ""));
    if (rootWords.includes(head(said))) continue;
    const phrase = m[1] + " " + said;
    const to = (/^the$/i.test(m[1]) ? m[1] : "The") + " " + wanted;
    out.push(finding(c, "structure", "Preamble does not match claim " + root.number,
      "Claim " + root.number + " claims “" + wanted + "”. A dependent claim should refer back to the same category (37 CFR 1.75(c)).",
      phrase, "error", {fix: {number: c.number, find: phrase, replace: to}, action: "Change to “" + to + "”"}));
  }
  return out;
}

// Multiple dependent claims and counts over the included 3 independent / 20 total.
export function counts(set) {
  const out = [], active = set.filter(c => !inactive(c));
  let independent = 0;
  active.forEach((c, i) => {
    const {parents} = review.references(c);
    if (!parents.length) {
      independent++;
      if (independent === 4) out.push(finding(c, "structure", "Fourth independent claim",
        "Each independent claim over 3 adds a USPTO fee (37 CFR 1.16(h)).", "", "suggest"));
    }
    if (parents.length > 1) out.push(finding(c, "structure", "Multiple dependent claim",
      "Adds the USPTO multiple dependent claim fee (37 CFR 1.16(j)) and counts as one claim per parent.", "", "suggest"));
    if (i === 20) out.push(finding(c, "structure", "Claim 21 of the set",
      "Each claim over 20 adds a USPTO fee (37 CFR 1.16(i)).", "", "suggest"));
  });
  return out;
}

export function structure(set) {
  const deps = review.dependencies(set).map(f => ({...f, group: "structure"}));
  return [...deps, ...preambles(set), ...counts(set)];
}

// ── Wording ────────────────────────────────────────────────────────────────

// MPEP 2181: "means" or a generic placeholder ("nonce word") with functional
// language and no structure can invoke 112(f). The claim opening is left alone,
// since "A device for X, comprising" names the claimed article.
const nonce = "means|mechanism|module|unit|element|component|device|member|logic|circuitry";
const f112 = new RegExp("\\b(?:(?:[\\w-]+\\s+)?(?:" + nonce + "))\\s+(?:for|to|configured to|operable to|adapted to|arranged to|that (?:is )?configured to)\\s+[a-z]+", "gi");
const leadIn = /^(?:and|or|a|an|the|said|of|with|by|wherein|comprising|including|having|further)\s+/i;
const stepFor = /\bstep\s+for\s+[a-z]+/gi;

// MPEP 2173.05(b) terms of degree, (d) exemplary language, (h) optional language.
const B112 = [
  {re: /\b(?:substantially|approximately|about(?=\s+[\d.]+)|generally|relatively|essentially|sufficient(?:ly)?|significant(?:ly)?|similar(?:ly)?|suitable|adequate(?:ly)?|close to|nearly)\b/gi,
   title: "Term of degree", note: "Check the specification gives a standard for measuring it (MPEP 2173.05(b))."},
  {re: /\b(?:such as|for example|for instance|e\.g\.|i\.e\.|or the like|and the like|or similar|and so on|etc\.|[\w]+-type)(?=\W|$)/gi,
   title: "Exemplary language", note: "Can make the claim boundary unclear (MPEP 2173.05(d)). Consider a dependent claim instead."},
  {re: /\b(?:preferably|optionally|if desired|if necessary|where appropriate|may|can|possibly)\b/gi,
   title: "Optional language", note: "Optional or permissive wording may not limit the claim (MPEP 2173.05(h)). Consider a dependent claim."},
];

// Characterizing words that narrow scope or read as admissions.
const profanity = /\b(?:essential(?:ly)?|critical(?:ly)?|crucial|necessar(?:y|ily)|must|required|requirement|always|never|mandatory|vital|key|important|invention|inventive|ideal(?:ly)?|perfect(?:ly)?|best|optimal|optimum|maximum|minimum|all|every|only)\b/gi;
const profanityNote = {
  must: "Reads as a requirement of the invention. Consider “is” or a plain limitation.",
  invention: "Avoid referring to “the invention” in a claim.",
  inventive: "Avoid characterizing the claim as inventive.",
};

// "Patent profanity" is noisy for these words in a claim, so they only count
// when they characterize something ("all embodiments", "only possible").
const quiet = /^(?:all|every|only|maximum|minimum|key)$/i;
const quietContext = /^(?:all|every|only)\s+(?:embodiments?|implementations?|aspects?|versions?|cases?|instances?|possible|way|means)\b|^key\s+(?:feature|aspect|element|component|step)s?\b|^(?:maximum|minimum)\s+(?:possible|extent)\b/i;

const romans = /^(?:I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)$/;
const knownAcronyms = new Set(["US", "USA", "PCT", "EP"]);

function ancestors(c, nodes) {
  const out = [], seen = new Set(), pending = [...c.parents];
  while (pending.length) {
    const n = pending.shift(), p = nodes.get(n);
    if (!p || seen.has(n) || n >= c.number) continue;
    seen.add(n); out.push(p); pending.push(...p.parents);
  }
  return out;
}

export function acronyms(set) {
  const out = [], nodes = new Map(set.map(c => [c.number, {...c, ...review.references(c)}]));
  for (const c of nodes.values()) {
    if (inactive(c)) continue;
    const text = flat(c.text), before = ancestors(c, nodes).map(p => flat(p.text)).join(" ");
    const reported = new Set();
    for (const m of text.matchAll(/\b([A-Z][A-Z0-9]*[A-Z][A-Z0-9]*)(s?)\b/g)) {
      const acr = m[1];
      if (reported.has(acr) || romans.test(acr) || knownAcronyms.has(acr)) continue;
      const defined = new RegExp("\\(" + acr + "s?\\)");
      if (defined.test(before) || defined.test(text.slice(0, m.index))) continue;
      // The acronym itself in parentheses is its definition.
      if (text[m.index - 1] === "(") continue;
      reported.add(acr);
      out.push(finding(c, "wording", "Undefined acronym",
        "Spell out “" + acr + "” at its first use in this claim or a parent, e.g. “… (" + acr + ")”.", acr, "suggest"));
    }
  }
  return out;
}

export function wording(set, enabled = {}) {
  const on = key => enabled[key] !== false;
  const out = [];
  for (const c of set) {
    if (inactive(c) || !c.text.trim()) continue;
    const text = flat(c.text);
    const body = text.replace(/^[^,:]*[,:]/, m => " ".repeat(m.length)); // skip the opening
    const seen = new Set();
    const add = (title, note, phrase, kind = "warn", extra = {}) => {
      const key = title + "|" + phrase.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(finding(c, "wording", title, note, phrase, kind, extra));
    };
    if (on("f112")) {
      for (const m of body.matchAll(f112)) {
        const means = /\bmeans\b/i.test(m[0]);
        add(means ? "Means-plus-function (§ 112(f))" : "Possible § 112(f) term", means ?
          "Limited to the structure in the specification and its equivalents. Check the specification discloses it." :
          "A generic word with functional language and no structure can invoke § 112(f) (MPEP 2181). Consider reciting structure.",
          m[0].replace(/\s+[a-z]+$/i, "").replace(leadIn, ""), means ? "warn" : "suggest");
      }
      for (const m of text.matchAll(stepFor))
        add("Step-plus-function (§ 112(f))", "“Step for” invokes § 112(f). Consider “… comprising: [act]”.", m[0].replace(/\s+[a-z]+$/i, ""));
    }
    if (on("b112")) for (const {re, title, note} of B112)
      for (const m of text.matchAll(re)) add(title, note, m[0], title === "Term of degree" ? "suggest" : "warn");
    if (on("profanity")) for (const m of text.matchAll(profanity)) {
      if (quiet.test(m[0]) && !quietContext.test(text.slice(m.index))) continue;
      const word = m[0].toLowerCase();
      add("Patent profanity", profanityNote[word] || "Characterizing words can narrow the claim or be used against you later. Consider removing.", m[0]);
    }
    if (on("andor")) for (const m of text.matchAll(/\band\s*\/\s*or\b/gi))
      add("“and/or”", "Some examiners reject this as indefinite. Consider “at least one of A or B”.", m[0], "suggest");
  }
  if (on("acronyms")) out.push(...acronyms(set));
  if (on("grammar")) for (const f of review.grammar(set)) {
    const extra = {};
    const c = set.find(x => x.number === f.number);
    if (f.title === "Repeated word") {
      const single = f.phrase.split(/\s+/)[0];
      extra.fix = {number: f.number, find: f.phrase, replace: single};
      extra.action = "Change to “" + single + "”";
    } else if (f.amendable && c) {
      const m = review.mediumOpening(c);
      if (m) {
        extra.fix = {number: f.number, find: m.prefix + m.phrase, replace: m.prefix.replace(/\s+$/, " ") + "non-transitory " + m.phrase};
        extra.action = "Add “non-transitory”";
      }
    }
    out.push({...f, group: "wording", ...extra});
  }
  return out;
}

// ── Everything ─────────────────────────────────────────────────────────────

const order = {error: 0, warn: 1, suggest: 2};
export function inspect(set, {wording: enabled = {}} = {}) {
  const antecedent = review.basis(set).map(f => ({...f, group: "antecedent"}));
  const all = [...antecedent, ...structure(set), ...wording(set, enabled)];
  const group = Object.fromEntries(GROUPS.map(g => [g.key, 0]));
  all.forEach((f, i) => { f.id = f.group + ":" + f.number + ":" + f.title + ":" + (f.phrase || "").toLowerCase(); f.seq = i; group[f.group]++; });
  all.sort((a, b) => a.number - b.number || order[a.kind] - order[b.kind] || a.seq - b.seq);
  return {findings: all, counts: group, total: all.length};
}

// A plain-text report for the clipboard or an email to a colleague.
export function report(result, set) {
  if (!set.length) return "No numbered claims were found under a claims heading.";
  if (!result.findings.length) return "Claim Inspector: no issues flagged in " + set.length + " claims.";
  const lines = ["Claim Inspector: " + result.total + " flagged in " + set.length + " claims (" +
    GROUPS.map(g => g.label + " " + result.counts[g.key]).join(", ") + ")", ""];
  let number;
  for (const f of result.findings) {
    if (f.number !== number) { number = f.number; lines.push("Claim " + number); }
    lines.push("  - " + f.title + (f.phrase ? ": “" + f.phrase + "”" : "") + (f.note ? ". " + f.note.replace(/\.$/, "") + "." : ""));
  }
  return lines.join("\n").replace(/\.\./g, ".");
}
