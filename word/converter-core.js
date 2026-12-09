/* WordprocessingML conversions. Only index the main document body. */
(function () {
  "use strict";
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const PKG = "http://schemas.microsoft.com/office/2006/xmlPackage";
  const XML = "http://www.w3.org/XML/1998/namespace";
  const is = (el, name) => el && el.namespaceURI === W && el.localName === name;
  function child(el, name) {
    for (let n = el && el.firstChild; n; n = n.nextSibling) if (is(n,name)) return n;
    return null;
  }
  const val = el => el && el.getAttributeNS(W,"val");
  const attr = (el,name,value) => el.setAttributeNS(W,"w:" + name,String(value));
  const inactive = /^(0|off|false|none)$/i;
  function make(doc,name) { return doc.createElementNS(W,"w:" + name); }
  function textNode(doc,name,text) {
    const n=make(doc,name);
    if (/^\s|\s$/.test(text)) n.setAttributeNS(XML,"xml:space","preserve");
    n.textContent=text;
    return n;
  }
  function partElement(doc, path) {
    for (let part=doc.documentElement.firstChild;part;part=part.nextSibling) {
      if(part.namespaceURI!==PKG || part.localName!=="part" || part.getAttributeNS(PKG,"name")!==path) continue;
      for(let data=part.firstChild;data;data=data.nextSibling) {
        if(data.namespaceURI!==PKG || data.localName!=="xmlData") continue;
        for(let el=data.firstChild;el;el=el.nextSibling) if(el.nodeType===1) return el;
      }
    }
    return null;
  }
  function bodyOf(doc) {
    const root=doc.documentElement;
    if (is(root,"document")) return child(root,"body");
    if (is(root,"body")) return root;
    // Flat OPC may also contain comments, numbering, headers, and other stories.
    const main=partElement(doc,"/word/document.xml");
    if(main) return child(main,"body");
    throw Error("Word returned an unsupported document or selection.");
  }
  function properties(run) {
    const pr=child(run,"rPr");
    const enabled=name=>{ const n=child(pr,name); return !!n && !inactive.test(val(n)||""); };
    return enabled("strike") || enabled("dstrike") ? "del" : enabled("u") ? "ins" : "";
  }
  function readRun(run) {
    let text="", simple=true, rich=false;
    for(let n=run.firstChild;n;n=n.nextSibling) {
      if(n.nodeType!==1 || is(n,"rPr")) continue;
      if(is(n,"t") || is(n,"delText")) text+=n.textContent;
      else {
        simple=false;
        if(is(n,"tab")) text+="\t";
        else if(is(n,"br") || is(n,"cr")) text+="\n";
        else if(!is(n,"lastRenderedPageBreak")) rich=true;
      }
    }
    return {text,simple,rich};
  }
  function locateBrackets(group) {
    if(!group.some(r=>r.text.includes("["))) return;
    const joined=group.map(r=>r.text).join("");
    if(!joined.includes("[[")) return;
    const pieces=[];
    let cursor=0;
    for(const match of joined.matchAll(/\[\[([^\[\]]+?)\]\]/g)) {
      const start=match.index, end=start+match[0].length;
      pieces.push([cursor,start,""],[start,start+2,"delimiter"],[start+2,end-2,"del"],[end-2,end,"delimiter"]);
      cursor=end;
    }
    if(!cursor) return;
    pieces.push([cursor,joined.length,""]);
    let offset=0, i=0;
    for(const r of group) {
      const end=offset+r.text.length, segments=[];
      while(i<pieces.length && pieces[i][1]<=offset) i++;
      for(let j=i;j<pieces.length && pieces[j][0]<end;j++) {
        const [lo,hi,type]=pieces[j], left=Math.max(lo,offset),right=Math.min(hi,end);
        if(left<right) segments.push({type,text:r.text.slice(left-offset,right-offset)});
      }
      if(segments.some(s=>s.type)) r.segments=segments;
      offset=end;
    }
  }
  function inspect(xml) {
    const doc=new DOMParser().parseFromString(xml,"application/xml");
    const body=bodyOf(doc);
    if(!body) throw Error("Word returned no editable body.");
    const paragraphs=[], wrappers=[], issues=new Set();
    let maxId=0;
    function walk(node,para,wrapper,protectedText) {
      if(node.nodeType!==1) return;
      const name=node.localName;
      if(node.namespaceURI!==W) {
        if(para && (name==="oMath" || name==="oMathPara" || name==="AlternateContent")) para.rich=true;
        if(wrapper) issues.add("revisions containing embedded content");
        return;
      }
      if(name==="txbxContent" || name==="drawing" || name==="pict") return;
      if(name==="p") {
        const num=child(child(node,"pPr"),"numPr");
        const numId=val(child(num,"numId"));
        const listLevel=numId && numId!=="0" ? Number(val(child(num,"ilvl")) || 0) : null;
        para={node,runs:[],listLevel}; paragraphs.push(para);
      }
      if(name==="moveFrom" || name==="moveTo" || name.endsWith("PrChange") || name==="numberingChange")
        issues.add("moved text or structural/formatting revisions");
      if(name==="ins" || name==="del") {
        const id=Number(node.getAttributeNS(W,"id"));
        if(Number.isFinite(id)) maxId=Math.max(id,maxId);
        if(!para || wrapper || is(node.parentNode,"rPr") || is(node.parentNode,"trPr")) {
          issues.add("tracked paragraph or table boundaries");
          return;
        }
        wrapper={node,type:name,runs:[]};
        wrappers.push(wrapper);
        if(protectedText) issues.add("revisions inside a field or link");
      }
      protectedText=protectedText || name==="hyperlink" || name==="fldSimple";
      if(name==="r" && para) {
        const start=child(node,"fldChar");
        if(start && start.getAttributeNS(W,"fldCharType")==="begin") para.inField=true;
        const skip=protectedText || !!para.inField || !!start;
        const r={node, wrapper, ...readRun(node), markup:skip?"":properties(node),skip};
        if(r.rich) {
          para.rich=true;
          if(wrapper || r.markup) issues.add("revisions containing fields or embedded content");
        }
        para.runs.push(r);
        if(wrapper) wrapper.runs.push(r);
        if(child(child(node,"rPr"),"rPrChange")) issues.add("tracked formatting");
        if(start && start.getAttributeNS(W,"fldCharType")==="end") para.inField=false;
        return;
      }
      for(let n=node.firstChild;n;n=n.nextSibling) walk(n,para,wrapper,protectedText);
    }
    walk(body,null,null,false);
    let hasMarkup=false;
    for(const p of paragraphs) {
      let group=[];
      for(const r of p.runs) {
        const prev=group[group.length-1];
        const gap=prev && (prev.node.parentNode!==r.node.parentNode || nextElement(prev.node)!==r.node);
        if(gap || r.wrapper || r.markup || r.skip || !r.simple) { locateBrackets(group); group=[]; }
        if(!r.wrapper && !r.markup && !r.skip && r.simple) group.push(r);
      }
      locateBrackets(group);
      hasMarkup ||= p.runs.some(r=>!r.wrapper && (r.markup || r.segments));
    }
    return {doc,body,paragraphs,wrappers,issues,hasMarkup,maxId,hasTracked:wrappers.length>0};
  }
  function nextElement(el) {
    let n=el.nextSibling;
    while(n && n.nodeType!==1) n=n.nextSibling;
    return n;
  }
  function setMark(run,kind) {
    let pr=child(run,"rPr");
    if(pr) for(const key of ["u","strike","dstrike"]) {
      const n=child(pr,key); if(n) pr.removeChild(n);
    }
    if(!kind) return;
    if(!pr) { pr=make(run.ownerDocument,"rPr");run.insertBefore(pr,run.firstChild); }
    const n=make(run.ownerDocument,kind==="ins"?"u":"strike");
    if(kind==="ins") attr(n,"val","single");
    pr.appendChild(n);
  }
  function renameText(run,from,to) {
    for(let n=run.firstChild;n;) {
      const next=n.nextSibling;
      if(is(n,from)) run.replaceChild(textNode(run.ownerDocument,to,n.textContent),n);
      n=next;
    }
  }
  function forward(model,mode) {
    for(const {node,type,runs} of model.wrappers) {
      const text=runs.map(r=>r.text).join("");
      const brackets=type==="del" && mode==="mixed" && text.length>0 && text.length<=4 && runs.every(r=>r.simple);
      for(const r of runs) {
        if(type==="del") renameText(r.node,"delText","t");
        setMark(r.node,brackets?"":type);
      }
      if(brackets) {
        const first=runs[0].node,last=runs[runs.length-1].node;
        first.insertBefore(textNode(model.doc,"t","[["),child(first,"t"));
        last.appendChild(textNode(model.doc,"t","]]"));
      }
      while(node.firstChild) node.parentNode.insertBefore(node.firstChild,node);
      node.parentNode.removeChild(node);
    }
  }
  function reverse(model) {
    const date=new Date().toISOString();
    function wrap(run,type) {
      const w=make(model.doc,type);
      attr(w,"id",++model.maxId); attr(w,"author","Kolslaw"); attr(w,"date",date);
      run.parentNode.insertBefore(w,run);w.appendChild(run);
      if(type==="del") renameText(run,"t","delText");
    }
    for(const p of model.paragraphs) for(const r of p.runs) {
      if(r.wrapper || r.skip) continue;
      if(r.segments) {
        for(const s of r.segments) {
          if(s.type==="delimiter") continue;
          const part=r.node.cloneNode(false), pr=child(r.node,"rPr");
          if(pr) part.appendChild(pr.cloneNode(true));
          part.appendChild(textNode(model.doc,"t",s.text));
          r.node.parentNode.insertBefore(part,r.node);
          if(s.type==="del") wrap(part,"del");
        }
        r.node.parentNode.removeChild(r.node);
      } else if(r.markup) {setMark(r.node,"");wrap(r.node,r.markup);}
    }
  }
  // Tracked changes are edits to the marked-up text, so they apply first.
  // Deleting underlined (added) text removes it outright. Inserted text takes
  // its meaning from the revision, not from underline or strike it inherited.
  // Struck (deleted) text that is also tracked as deleted stays deleted.
  function resolveTracked(model) {
    for(const w of model.wrappers) for(const r of w.runs) {
      if(!r.markup) continue;
      if(w.type==="del" && r.markup==="ins") r.node.parentNode.removeChild(r.node);
      else setMark(r.node,"");
    }
    for(const w of model.wrappers) {
      let n=w.node.firstChild;
      while(n && n.nodeType!==1) n=n.nextSibling;
      if(!n) w.node.parentNode.removeChild(w.node);
    }
    return inspect(new XMLSerializer().serializeToString(model.doc));
  }
  function convert(model,mode) {
    if(model.issues.size) throw Error("Select the text of the claim without " + [...model.issues].join(" or ") + ", then try again.");
    if(model.hasTracked && model.wrappers.some(w=>w.runs.some(r=>r.markup))) {
      model=resolveTracked(model);
      if(model.issues.size) throw Error("Word could not safely combine these revisions.");
      if(!model.hasTracked && !model.hasMarkup) return serialize(model);
    }
    if(mode==="reverse") reverse(model);
    else {
      // Normalize existing markup as well as native edits in mixed selections.
      // Intermediate revision wrappers live only in memory, never in Word.
      if(model.hasMarkup && model.hasTracked) {
        reverse(model);
        model=inspect(new XMLSerializer().serializeToString(model.doc));
        if(model.issues.size) throw Error("Word could not safely combine these revisions.");
      }
      forward(model,mode);
    }
    return serialize(model);
  }
  function segments(para) {
    const result=[];
    for(const r of para.runs) {
      const pieces=r.segments || [{type:r.wrapper?.type || r.markup || "",text:r.text}];
      for(const s of pieces) {
        if(s.type==="delimiter" || !s.text) continue;
        const last=result[result.length-1];
        if(last && last.type===s.type) last.text+=s.text;
        else result.push({...s});
      }
    }
    return result;
  }
  // Split only the plain runs touched by a reviewed preamble. An old tracked
  // revision, field or hyperlink in that text must never be flattened.
  function patchText(p,edits) {
    const ordered=edits.slice().sort((a,b)=>a.start-b.start);
    let at=0;
    for(const run of p.runs) {
      const plain=!(run.wrapper || run.markup || run.segments || run.skip || !run.simple);
      const accepted=segments({runs:[run]}).filter(s=>s.type!=="del").map(s=>s.text).join("");
      const end=at+accepted.length;
      const overlaps=ordered.filter(e=>e.start<end && (e.end>at || (e.start===e.end && e.start>=at)));
      if(!overlaps.length) {
        if(!plain && ordered.some(e=>e.start<at && at<e.end)) throw Error("A proposed amendment crosses existing markup.");
        at=end;continue;
      }
      if(!plain) throw Error("The dependency or status already has edits or protected formatting. Review it manually.");
      const base=run.node, doc=base.ownerDocument;
      function emit(text,kind) {
        if(!text)return;
        const copy=base.cloneNode(false), pr=child(base,"rPr");
        if(pr)copy.appendChild(pr.cloneNode(true));
        copy.appendChild(textNode(doc,"t",text));
        if(kind)setMark(copy,kind);
        base.parentNode.insertBefore(copy,base);
      }
      let cursor=at;
      for(const edit of overlaps) {
        if(edit.start>=at) {
          emit(accepted.slice(cursor-at,edit.start-at));
          if(edit.marked)emit(edit.before,"del");
          emit(edit.after,edit.marked?"ins":"");
        }
        cursor=Math.min(edit.end,end);
      }
      emit(accepted.slice(cursor-at));
      base.parentNode.removeChild(base);at=end;
    }
  }
  function serialize(model) {
    const settings=partElement(model.doc,"/word/settings.xml"),tracking=child(settings,"trackRevisions");
    if(tracking)settings.removeChild(tracking);
    return new XMLSerializer().serializeToString(model.doc);
  }
  window.KolslawCore={inspect,convert,segments,patchText,serialize};
})();
