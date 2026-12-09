// A Word draft contains three UTF-8 OPC parts in an uncompressed ZIP.
const utf8 = new TextEncoder();
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const rel = "http://schemas.openxmlformats.org/package/2006/relationships";
const crcTable = Uint32Array.from({length:256}, (_, n) => {
  for (let bit=0;bit<8;bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(data) {
  let n=0xffffffff;
  for(const byte of data) n=crcTable[(n ^ byte)&255] ^ (n>>>8);
  return (n ^ 0xffffffff)>>>0;
}
function header(size) {
  const b = new Uint8Array(size), view = new DataView(b.buffer);
  return {b, u16:(offset,n)=>view.setUint16(offset,n,true), u32:(offset,n)=>view.setUint32(offset,n,true)};
}
function concat(parts) {
  const out = new Uint8Array(parts.reduce((n,p)=>n+p.length,0));
  let pos=0;
  for(const p of parts) {out.set(p,pos); pos+=p.length;}
  return out;
}
function zip(parts) {
  const locals=[], directory=[];
  let offset=0;
  for(const [path,xml] of parts) {
    const name=utf8.encode(path), data=utf8.encode(xml), crc=crc32(data);
    const l=header(30);
    l.u32(0,0x04034b50); l.u16(4,20); l.u16(12,33); l.u32(14,crc); l.u32(18,data.length); l.u32(22,data.length); l.u16(26,name.length);
    locals.push(l.b,name,data);
    const c=header(46);
    c.u32(0,0x02014b50); c.u16(4,20); c.u16(6,20); c.u16(14,33); c.u32(16,crc); c.u32(20,data.length); c.u32(24,data.length); c.u16(28,name.length); c.u32(42,offset);
    directory.push(c.b,name); offset+=l.b.length+name.length+data.length;
  }
  const central=concat(directory), end=header(22);
  end.u32(0,0x06054b50); end.u16(8,parts.length); end.u16(10,parts.length); end.u32(12,central.length); end.u32(16,offset);
  return concat([...locals,central,end.b]);
}
function escapeXml(s) {
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
}
export function draftDocument(lines) {
  return markedDocument(lines.flatMap(line=>line.split("\n")).map(text=>[{text}]));
}
export function markedDocument(rows,style="mixed") {
  function run({type,text}) {
    let mark="";
    if(type==="ins")mark='<w:u w:val="single"/>';
    if(type==="del"){
      if(style==="mixed" && text.length<=4)text="[["+text+"]]";
      else mark="<w:strike/>";
    }
    const parts=escapeXml(text).replace(/\n/g,'</w:t><w:br/><w:t xml:space="preserve">').replace(/\t/g,'</w:t><w:tab/><w:t xml:space="preserve">');
    return '<w:r><w:rPr>'+mark+'</w:rPr><w:t xml:space="preserve">'+parts+'</w:t></w:r>';
  }
  const paras=rows.map(row=>"<w:p>"+row.map(run).join("")+"</w:p>").join("");
  return zip([
    ["[Content_Types].xml",'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="'+mime+'"/></Types>'],
    ["_rels/.rels",'<Relationships xmlns="'+rel+'"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ["word/document.xml",'<w:document xmlns:w="'+W+'"><w:body>'+paras+'<w:sectPr/></w:body></w:document>']
  ]);
}
