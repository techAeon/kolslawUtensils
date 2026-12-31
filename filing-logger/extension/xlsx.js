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

// Gives the sheet names and read(name), which returns a sheet as objects keyed by its first row.
export async function openWorkbook(buffer, parse = xml => new DOMParser().parseFromString(xml, "application/xml")) {
  const read = await unzip(buffer), xml = async name => { const s = await read(name); return s === null ? null : parse(s); };
  const book = await xml("xl/workbook.xml"), rels = await xml("xl/_rels/workbook.xml.rels");
  if (!book || !rels) throw Error("That file is not an Excel workbook.");
  const sheets = all(book, "sheet"), strings = await xml("xl/sharedStrings.xml"), shared = strings ? all(strings, "si").map(textOf) : [];
  return {names: sheets.map(s => s.getAttribute("name")), read: async name => {
  const sheet = sheets.find(s => s.getAttribute("name") === name);
  const relId = Array.from(sheet.attributes).find(a => a.localName === "id" && a.name !== "id")?.value;
  const path = all(rels, "Relationship").find(r => r.getAttribute("Id") === relId)?.getAttribute("Target") || "";
  const grid = await xml(path.startsWith("/") ? path.slice(1) : "xl/" + path);
  if (!grid) throw Error("That workbook is damaged: its sheet is missing.");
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
  }};
}

// ---- Writing ----
const crcTable = Uint32Array.from({length: 256}, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; });
const crc32 = bytes => { let c = -1; for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ c >>> 8; return (c ^ -1) >>> 0; };

async function zip(files) {
  const parts = [], directory = [];
  let offset = 0;
  const le = (...pairs) => { // [value, bytes] pairs, little-endian
    const out = [];
    for (const [v, n] of pairs) for (let i = 0; i < n; i++) out.push(v / 2 ** (8 * i) & 255);
    return Uint8Array.from(out);
  };
  for (const [name, content] of Object.entries(files)) {
    const path = new TextEncoder().encode(name), data = new TextEncoder().encode(content);
    const packed = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    const common = le([20, 2], [0x800, 2], [8, 2], [0, 2], [0x21, 2], [crc32(data), 4], [packed.length, 4], [data.length, 4], [path.length, 2], [0, 2]);
    parts.push(le([0x04034b50, 4]), common, path, packed);
    directory.push(le([0x02014b50, 4], [20, 2]), common, le([0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]), path);
    offset += 30 + path.length + packed.length;
  }
  const size = directory.reduce((n, p) => n + p.length, 0), count = Object.keys(files).length;
  return new Blob([...parts, ...directory, le([0x06054b50, 4], [0, 4], [count, 2], [count, 2], [size, 4], [offset, 4], [0, 2])]);
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const esc = s => String(s).slice(0, 32767).replace(/_x(?=[0-9A-Fa-f]{4}_)/g, "_x005F_x")
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/\r\n?/g, "\n")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const letters = i => (i >= 26 ? letters(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + i % 26);

// sheets: [{name, widths, rows}]. The first row is the header. A cell is text, a number or {date: day count}.
// Text is always written as text, so nothing in a title or note can run as a formula.
export function writeWorkbook(sheets) {
  const cell = (v, r, c) => {
    const at = letters(c) + (r + 1);
    if (v === "" || v === null || v === undefined) return "";
    if (typeof v === "number") return `<c r="${at}"><v>${v}</v></c>`;
    if (typeof v === "object") return `<c r="${at}" s="2"><v>${v.date}</v></c>`;
    return `<c r="${at}"${r ? "" : ' s="1"'} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  };
  const files = {
    "[Content_Types].xml": HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") + "</Types>",
    "_rels/.rels": HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": HEAD + `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>` + sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + "</sheets></workbook>",
    "xl/_rels/workbook.xml.rels": HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") + `<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": HEAD + `<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  sheets.forEach((s, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = HEAD + `<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>` +
      s.widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("") + "</cols><sheetData>" +
      s.rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join("")}</row>`).join("") +
      `</sheetData><autoFilter ref="A1:${letters(s.widths.length - 1)}${s.rows.length}"/></worksheet>`;
  });
  files["xl/workbook.xml"] = files["xl/workbook.xml"].replace("<sheets>", '<bookViews><workbookView activeTab="0"/></bookViews><sheets>');
  return zip(files);
}
