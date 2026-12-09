// Run with node --test tests/word-core.test.cjs. @xmldom/xmldom gives Node a DOM.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const xmldom = require("@xmldom/xmldom");

function load() {
  const context = {window:{},DOMParser:xmldom.DOMParser,XMLSerializer:xmldom.XMLSerializer};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../word/converter-core.js"),"utf8"),context);
  return context.window.KolslawCore;
}
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const U = '<w:u w:val="single"/>', S = "<w:strike/>";
const run = (t,pr="",tag="t") => `<w:r>${pr?`<w:rPr>${pr}</w:rPr>`:""}<w:${tag} xml:space="preserve">${t}</w:${tag}></w:r>`;
const tracked = (type,x,id) => `<w:${type} w:id="${id}" w:author="a" w:date="2026-01-01T00:00:00Z">${x}</w:${type}>`;
const doc = body => `<w:document ${NS}><w:body><w:p>${body}</w:p></w:body></w:document>`;
// Flatten to [wrapper, mark, text] per run so tests read like the claim.
function runs(xml) {
  const d = new xmldom.DOMParser().parseFromString(xml,"application/xml"), out = [];
  (function walk(n,wrap) {
    if (n.nodeType!==1) return;
    if (n.localName==="ins" || n.localName==="del") wrap=n.localName;
    if (n.localName==="r") {
      const kids=Array.from(n.childNodes), pr=kids.find(c=>c.localName==="rPr");
      const mark=pr?Array.from(pr.childNodes).map(c=>c.localName).filter(m=>m==="u"||m==="strike").join(""):"";
      out.push([wrap||"",mark,kids.filter(c=>c.localName==="t"||c.localName==="delText").map(c=>c.textContent).join("")]);
      return;
    }
    for (let c=n.firstChild;c;c=c.nextSibling) walk(c,wrap);
  })(d.documentElement,"");
  return out;
}
const mixed = doc(run("a ")+run("new ",U)+tracked("del",run("removed ",U,"delText"),1)+run("text ",U)+
  tracked("del",run("old","","delText"),2)+tracked("ins",run(" fresh",U),3)+tracked("ins",run(" typed",S),4));

test("Tracked changes apply before USPTO markup when converting to USPTO",()=>{
  const core=load();
  assert.deepEqual(runs(core.convert(core.inspect(mixed),"strike")),[
    ["","","a "],["","u","new "],["","u","text "],["","strike","old"],["","u"," fresh"],["","u"," typed"]]);
});
test("Tracked changes apply before USPTO markup when converting to tracked changes",()=>{
  const core=load();
  assert.deepEqual(runs(core.convert(core.inspect(mixed),"reverse")),[
    ["","","a "],["ins","","new "],["ins","","text "],["del","","old"],["ins",""," fresh"],["ins",""," typed"]]);
});
test("Struck text that is also tracked as deleted stays deleted",()=>{
  const core=load(), xml=doc(run("claim ")+run("struck",S)+tracked("del",run("both",S,"delText"),1));
  assert.deepEqual(runs(core.convert(core.inspect(xml),"strike")),[["","","claim "],["","strike","struck"],["","strike","both"]]);
});
