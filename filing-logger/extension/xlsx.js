// Reads sheets from an .xlsx file: enough for the Excel ledger USPTO Automator v0.4 kept.
// An .xlsx is a zip of XML files. Values come back as text, numbers or booleans; styles and formulas are ignored.

async function unzip(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw Error("That file is not an Excel workbook.");
  const files = new Map();
  for (let i = 0, at = view.getUint32(end + 16, true); i < view.getUint16(end + 10, true); i++) {
    const nameLength = view.getUint16(at + 28, true);
    files.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      {method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), at: view.getUint32(at + 42, true)});
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return async name => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.at + 30 + view.getUint16(f.at + 26, true) + view.getUint16(f.at + 28, true);
    const data = bytes.subarray(start, start + f.size);
    return f.method === 0 ? new TextDecoder().decode(data)
      : new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
  };
}

const all = (node, tag) => Array.from(node.getElementsByTagNameNS("*", tag));
// Text of a shared or inline string, without the phonetic hints Excel can store beside it.
const textOf = node => all(node, "t").filter(t => t.parentNode.localName !== "rPh").map(t => t.textContent).join("")
  .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const column = ref => [...ref.replace(/\d+/g, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// Returns the named sheet as objects keyed by its first row, or null when there is no such sheet.
export async function readSheet(buffer, sheetName, parse = xml => new DOMParser().parseFromString(xml, "application/xml")) {
  const read = await unzip(buffer), xml = async name => { const s = await read(name); return s === null ? null : parse(s); };
  const book = await xml("xl/workbook.xml"), rels = await xml("xl/_rels/workbook.xml.rels");
  if (!book || !rels) throw Error("That file is not an Excel workbook.");
  const sheet = all(book, "sheet").find(s => s.getAttribute("name") === sheetName);
  if (!sheet) return null;
  const relId = Array.from(sheet.attributes).find(a => a.localName === "id" && a.name !== "id")?.value;
  const path = all(rels, "Relationship").find(r => r.getAttribute("Id") === relId)?.getAttribute("Target") || "";
  const grid = await xml(path.startsWith("/") ? path.slice(1) : "xl/" + path);
  if (!grid) throw Error("That workbook is damaged: its sheet is missing.");
  const strings = await xml("xl/sharedStrings.xml"), shared = strings ? all(strings, "si").map(textOf) : [];
  const rows = all(grid, "row").map(row => {
    const out = [];
    all(row, "c").forEach((c, i) => {
      const type = c.getAttribute("t"), v = all(c, "v")[0]?.textContent ?? "", ref = c.getAttribute("r");
      out[ref ? column(ref) : i] = type === "s" ? shared[+v] ?? "" : type === "inlineStr" ? textOf(c)
        : type === "b" ? v === "1" : type === "str" || type === "e" || type === "d" ? v : v === "" ? "" : Number(v);
    });
    return out;
  });
  const [head = [], ...body] = rows;
  return body.map(r => Object.fromEntries(Array.from(head, (h, i) => [String(h ?? "").trim(), r[i] ?? ""])))
    .filter(r => Object.values(r).some(v => String(v).trim() !== ""));
}
