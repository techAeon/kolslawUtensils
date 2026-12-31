// Reads checklists from a firm's own file, and writes one. No chrome.* calls and no DOM, so Node can test it.
// The firm keeps an ordinary Word document. A heading, or an outline entry with entries under it, is a checklist;
// what is under it are its items; anything deeper becomes the item's note. Four labels say more, if wanted:
//   under a checklist:  "Pick when: restriction, election"   words that select it
//   under an item:      "Files named: ads, aia 14"           words that tick it
//                       "Or: Entered as a Web ADS"           another way to cover it
//                       "Note: ..."                          the same as any other text there
import {cleanLists, DEFAULT_LISTS, findWord, importLists, plain, readLevel, splitWords} from "./core.js";
import {W} from "./lists.js";

// ---- Which filing a heading means ----
const KIND_WORDS = [
  ["rce", "request for continued examination, rce"], ["missing", "missing parts"], ["restriction", "restriction, election"],
  ["issue", "issue fee"], ["national", "national stage, national phase, 371"], ["pct", "pct"], ["provisional", "provisional"],
  ["design", "design"], ["continuation", "continuation, divisional, continuation in part, cip"], ["utility", "utility, nonprovisional, new application"],
  ["oa", "nonfinal, office action response, response to office action, response to an office action"], ["final", "final, after final"],
  ["ids", "information disclosure statement, information disclosure statements, ids"],
];
const count = text => plain(text).split(" ").length;
const kindOf = text => count(text) <= 9 ? KIND_WORDS.find(([, words]) => findWord(text, words))?.[0] || "" : "";

// ---- Outline -> checklists ----
const LABEL = /^(pick when|files named|or|note)\s*:\s*(.*)$/i;
const SECTION = /^(must[ -]haves?|required|optional|if it applies|if applicable|if needed)$/i;
const REFERENCE = /^(?:see )?(?:(?:MPEP|37 CFR|35 U\.?S\.?C\.?)[\s§\d.()a-zA-Z-]{1,24}|§\s*[\d.()a-z]+)$/i;
const tidy = s => s.replace(/[\s,;]+$/, "");
const flat = n => !n.kids.length ? tidy(n.text) : tidy(n.text) + (n.kids.length === 1 || /[:?]$/.test(n.text) ? " " : ": ") + n.kids.map(flat).join("; ");
const outside = text => text.replace(/\([^)]*\)/g, " "); // without what is in brackets

// "Spec, claims, abstract" is three items, so that one file does not tick them all.
function split(text) {
  const parts = text.split(/,(?![^(]*\))|\s+and\s+(?![^(]*\))|\s+&\s+(?![^(]*\))/i).map(s => s.trim()).filter(Boolean);
  const topics = {...W, assignment: "assignment, assignments"}, found = parts.map(p => count(outside(p)) <= 4 && Object.keys(topics).find(k => findWord(outside(p), topics[k])));
  return parts.length > 1 && found.every(Boolean) && new Set(found).size === found.length ? parts.map(p => p[0].toUpperCase() + p.slice(1)) : [text];
}
// Words and alternatives for an item the firm gave none, taken from the built-in list for the same filing.
function lookUp(text, kind) {
  const bare = outside(text), base = DEFAULT_LISTS.find(d => d.id === kind);
  const exact = base?.items.find(i => plain(i.text) === plain(text));
  if (exact) return exact;
  if (!base || count(bare) > 7 || /^\s*(if|no|not|without|never|consider|ask|check|confirm)\b|:$/i.test(text)) return null;
  return base.items.find(i => findWord(bare, i.words)) || (words => words && {words})(Object.values(W).find(w => findWord(bare, w)));
}

export function outlineToLists(nodes) {
  const lists = [], ids = new Set();
  const fresh = (name, used) => { let id = plain(name).replace(/ /g, "-").slice(0, 80) || "item"; while (used.has(id)) id += "+"; used.add(id); return id; };
  function addList(node, name) {
    const kind = kindOf(node.text), base = DEFAULT_LISTS.find(d => d.id === kind), used = new Set(), items = [], notes = [];
    let words = base?.words || "";
    const addItem = (n, forced) => {
      const label = n.text.match(LABEL);
      if (label && !n.kids.length) { if (/^pick/i.test(label[1])) words = label[2]; else notes.push(label[2]); return; }
      if (SECTION.test(n.text) && n.kids.length) { n.kids.forEach(k => addItem(k, /must|required/i.test(n.text) ? "must" : "if")); return; }
      if (REFERENCE.test(n.text) && !n.kids.length) { notes.push("See " + n.text.replace(/^see /i, "") + "."); return; }
      const set = {}, note = [];
      for (const k of n.kids) {
        const l = k.text.match(LABEL);
        if (l && /^files/i.test(l[1])) set.words = l[2]; else if (l && /^or$/i.test(l[1])) set.or = l[2];
        else note.push(l ? l[2] : flat(k));
      }
      const read = readLevel(n.text), parts = set.words === undefined ? split(read.text) : [read.text];
      for (const text of parts) {
        const known = lookUp(text, kind);
        items.push({id: fresh(text, used), level: forced || read.level, text, words: set.words ?? known?.words ?? "", or: set.or ?? known?.or ?? "",
          note: note.join("; "), ...(known?.docx ? {docx: true} : {}), ...(known?.id ? {like: known.id} : {})});
      }
    };
    node.kids.forEach(k => addItem(k));
    if (items.length) lists.push({id: "firm:" + fresh(name, ids), kind, name, words, note: notes.join(" "), items});
  }
  // A section such as "Filings" or "Office Actions" only groups checklists: some entry in it is a filing by name.
  function walk(node, group) {
    const heads = node.kids.filter(k => k.heading), named = kindOf(node.text);
    const holds = !named && !node.heading && node.kids.some(k => k.kids.length && kindOf(k.text));
    const grouped = !named && node.heading && !heads.length && node.kids.some(k => k.kids.length && kindOf(k.text));
    const name = node.text.replace(/\s*:$/, "");
    if (holds || grouped) return node.kids.forEach(k => walk(k, name));
    if (heads.length) { addList({...node, kids: node.kids.filter(k => !k.heading)}, name); return heads.forEach(k => walk(k, name)); }
    // "Final" says little on its own, so the section's name goes with it.
    addList(node, group && count(name) < 2 ? `${group}: ${name}` : name);
  }
  nodes.forEach(n => walk(n, ""));
  return lists;
}

// ---- Word document -> outline ----
const decoder = new TextDecoder();
export async function unzip(bytes, want) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = new Map();
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This Word file is damaged.");
  for (let i = view.getUint16(end + 10, true), at = view.getUint32(end + 16, true); i > 0; i--) {
    const n = view.getUint16(at + 28, true), name = decoder.decode(bytes.subarray(at + 46, at + 46 + n)), from = view.getUint32(at + 42, true);
    if (want.includes(name)) {
      const start = from + 30 + view.getUint16(from + 26, true) + view.getUint16(from + 28, true), data = bytes.subarray(start, start + view.getUint32(at + 20, true));
      out.set(name, view.getUint16(at + 10, true) === 0 ? decoder.decode(data)
        : await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text());
    }
    at += 46 + n + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return out;
}
const unescape = s => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => e[0] !== "#" ? {amp: "&", lt: "<", gt: ">", quot: '"', apos: "'"}[e.toLowerCase()]
  : String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)));
const attr = (xml, tag) => xml.match(new RegExp(`<w:${tag}\\s[^>]*?w:val="([^"]*)"`))?.[1];

function readStyles(xml = "") {
  const raw = new Map([...xml.matchAll(/<w:style\s[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g)].map(m => [m[1], m[2]]));
  return id => {
    const got = {};
    for (let s = raw.get(id), i = 0; s && i < 12; s = raw.get(attr(s, "basedOn")), i++) {
      const name = attr(s, "name") || "", h = name.match(/^heading (\d)$/i);
      got.outline ??= h ? h[1] - 1 : attr(s, "outlineLvl"); got.num ??= attr(s, "numId"); got.level ??= attr(s, "ilvl");
      if (/^(sub)?title$|^toc /i.test(name)) got.skip = true;
    }
    return got;
  };
}
// Paragraphs as {text, heading: 0-8 or -1, level: list level or -1}. Deleted and moved-away tracked text is left out.
function paragraphs(xml, styleOf) {
  const body = xml.replace(/<w:moveFrom\b[\s\S]*?<\/w:moveFrom>|<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, "");
  return [...body.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].map(([p]) => {
    const style = styleOf(attr(p, "pStyle")), props = p.match(/<w:pPr>[\s\S]*?<\/w:pPr>/)?.[0] || "";
    let text = [...p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr|noBreakHyphen)\b[^>]*\/>/g)].map(m => m[2] ? (m[2] === "noBreakHyphen" ? "-" : " ") : unescape(m[1])).join("").replace(/\s+/g, " ").trim();
    const num = attr(props, "numId") ?? style.num, outline = attr(props, "outlineLvl") ?? style.outline, mark = text.match(/^(?:[\u2022\u2610\u2611\u25a1\u25aa]|\[ ?\]|-)\s*/);
    const heading = outline !== undefined && +outline < 9 ? +outline : -1;
    let level = heading < 0 && num && num !== "0" ? +(attr(props, "ilvl") ?? style.level ?? 0) : -1;
    if (mark) { text = text.slice(mark[0].length); if (level < 0 && heading < 0) level = 0; }
    return {text, heading, level, skip: style.skip};
  }).filter(p => p.text && !p.skip);
}
function toOutline(list) {
  const root = {text: "", depth: -1, kids: []}, stack = [root];
  let base = 0; // depth where list level 0 goes: under the latest heading
  const put = (depth, node) => {
    while (stack.length > 1 && stack.at(-1).depth >= depth) stack.pop();
    const n = {...node, depth, kids: []}; stack.at(-1).kids.push(n); stack.push(n);
  };
  list.forEach((p, i) => {
    if (p.heading >= 0) { put(p.heading, {text: p.text, heading: true}); base = p.heading + 1; }
    else if (p.level >= 0) put(base + p.level, {text: p.text});
    else if (list[i + 1]?.level >= 0 && !list.some(q => q.heading >= 0)) { put(0, {text: p.text, heading: true}); base = 1; } // a plain line over a list, in a file with no headings
    else if (list.some(q => q.heading >= 0) && stack.length > 1) put(base, {text: p.text}); // a plain line under a heading
  });
  return root.kids;
}

// Reads a Word document or a file exported from this extension.
export async function readMaster(bytes) {
  if (bytes.length > 10e6) throw new Error("This file is over 10 MB, which is too large for a checklist file.");
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const parts = await unzip(bytes, ["word/document.xml", "word/styles.xml"]);
    if (!parts.has("word/document.xml")) throw new Error("This is not a Word document. Save it as .docx and try again.");
    const lists = outlineToLists(toOutline(paragraphs(parts.get("word/document.xml"), readStyles(parts.get("word/styles.xml")))));
    if (!lists.length) throw new Error("No checklists were found. Give each checklist a heading and put its items under it as a list.");
    return cleanMaster(lists);
  }
  const text = decoder.decode(bytes);
  if (/^\s*(<|%PDF)/.test(text)) throw new Error("That is a web page or a PDF, not the Word file itself.");
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error("This is an older .doc file, or it has a password. Save it as .docx without one.");
  return cleanMaster(importLists(text).map(l => ({...l, id: "firm:" + l.id})));
}
const cleanMaster = lists => cleanLists(lists).map((l, n) => ({...l, items: l.items.map((i, k) => lists[n].items[k].like ? {...i, like: lists[n].items[k].like} : i)}));

// ---- Checklists -> Word document, as a starting point for the firm's own ----
const crcTable = Uint32Array.from({length: 256}, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; });
function zip(files) {
  const enc = new TextEncoder(), parts = [], dir = [];
  let at = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name), d = enc.encode(text), head = new DataView(new ArrayBuffer(30)), tail = new DataView(new ArrayBuffer(46));
    let crc = -1; for (const b of d) crc = crcTable[(crc ^ b) & 255] ^ crc >>> 8;
    head.setUint32(0, 0x04034b50, true); tail.setUint32(0, 0x02014b50, true); tail.setUint16(4, 20, true);
    for (const [v, o] of [[head, 4], [tail, 6]]) {
      v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 8, 0x21, true); v.setUint32(o + 10, (crc ^ -1) >>> 0, true);
      v.setUint32(o + 14, d.length, true); v.setUint32(o + 18, d.length, true); v.setUint16(o + 22, n.length, true);
    }
    tail.setUint32(42, at, true);
    parts.push(new Uint8Array(head.buffer), n, d); dir.push(new Uint8Array(tail.buffer), n);
    at += 30 + n.length + d.length;
  }
  const end = new DataView(new ArrayBuffer(22)), size = dir.reduce((s, x) => s + x.length, 0);
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  const all = [...parts, ...dir, new Uint8Array(end.buffer)], out = new Uint8Array(at + size + 22);
  let o = 0; for (const x of all) { out.set(x, o); o += x.length; }
  return out;
}
const esc = s => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const para = (style, text) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
export function writeMaster(lists) {
  const body = [para("Title", "Filing checklists"), para("Subtitle", "Each heading is a checklist and each bullet an item. Under an item, \u201cFiles named\u201d ticks it when a file name or description has one of the words, \u201cOr\u201d is another way to cover it, and any other text is a note. Under a heading, \u201cPick when\u201d selects the checklist.")];
  for (const l of lists) {
    body.push(para("Heading1", l.name));
    if (l.words) body.push(para("Item", "Pick when: " + splitWords(l.words).join(", ")));
    if (l.note) body.push(para("Item", "Note: " + l.note));
    for (const [level, title] of [["must", "Must have"], ["if", "If it applies"]]) {
      const items = l.items.filter(i => level === "must" ? i.level === "must" : i.level !== "must");
      if (items.length) body.push(para("Item", title));
      for (const i of items) {
        body.push(para("Item2", i.text), para("Item3", "Files named: " + splitWords(i.words).join(", ")));
        if (i.or) body.push(para("Item3", "Or: " + i.or));
        if (i.note) body.push(para("Item3", "Note: " + i.note));
      }
    }
  }
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const style = (id, name, p, r, based = "Normal") => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="${based}"/><w:qFormat/><w:pPr>${p}</w:pPr><w:rPr>${r}</w:rPr></w:style>`;
  const list = (n, r) => style(n ? "Item" + (n + 1) : "Item", "Checklist item" + (n ? " " + (n + 1) : ""), `<w:numPr><w:ilvl w:val="${n}"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="40"/>`, r);
  return zip([
    ["[Content_Types].xml", `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${["document.main", "styles", "numbering"].map(t => `<Override PartName="/word/${t.split(".")[0]}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${t}+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ["word/_rels/document.xml.rels", `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rel}/styles" Target="styles.xml"/><Relationship Id="r2" Type="${rel}/numbering" Target="numbering.xml"/></Relationships>`],
    ["word/styles.xml", `${xml}<w:styles ${ns}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>` +
      style("Title", "Title", '<w:spacing w:after="120"/>', '<w:color w:val="2D5A1B"/><w:sz w:val="44"/>') + style("Subtitle", "Subtitle", '<w:spacing w:after="240"/>', '<w:color w:val="595959"/>') +
      style("Heading1", "heading 1", '<w:keepNext/><w:spacing w:before="360" w:after="80"/><w:outlineLvl w:val="0"/>', '<w:b/><w:color w:val="2D5A1B"/><w:sz w:val="30"/>') +
      list(0, "<w:b/>") + list(1, "") + list(2, '<w:color w:val="595959"/><w:sz w:val="20"/>') + "</w:styles>"],
    ["word/numbering.xml", `${xml}<w:numbering ${ns}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${["\u2022", "\u2610", "\u2013"].map((c, n) => `<w:lvl w:ilvl="${n}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${c}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 * (n + 1)}" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol" w:hint="default"/></w:rPr></w:lvl>`).join("")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`],
    ["word/document.xml", `${xml}<w:document ${ns}><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ]);
}
