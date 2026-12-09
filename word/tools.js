import * as claims from "./claims.js?v=240";
import * as review from "./review.js?v=240";
import {readReview,reviewScope,collapseSelection,jump} from "./navigation.js?v=240";
import {draftDocument} from "./docx.js?v=240";
import * as amendments from "./amendments.js?v=240";
import {installFeedback} from "./feedback.js?v=240";
const word=window.KolslawWord, el=id=>document.getElementById(id);
const tabs=[...document.querySelectorAll("[data-tab]")];
const titles={summary:"Change summary",basis:"Antecedent basis",dependencies:"Dependencies & numbering",statuses:"Status identifiers",grammar:"Grammar & wording",tree:"Claim tree"};
let snapshot,checks,scope,picked=null,tab="summary",filter="all",plan,proposal,marked=new Set();
let revision=0,reading=false,busy=false,timer,signature="",scopeKey="";
function status(text,error=false) { el("status").className=error?"error":"";el("status").textContent=text; }
function make(tag,classname="",text="") {
  const node=document.createElement(tag);node.className=classname;node.textContent=text;return node;
}
function toggleButton(n,on,change,label) {
  const b=make("button","bubble",String(n));
  b.setAttribute("aria-label",label+" "+n);b.setAttribute("aria-pressed",String(on));
  b.onclick=()=>change(n,b);return b;
}
function showPicker(open) {
  el("picker").hidden=!open;el("choose").setAttribute("aria-expanded",String(open));
  if(!open)return;
  const buttons=el("numbers");buttons.replaceChildren();
  const ids=new Set(snapshot.all.map(c=>c.number));
  const selected=new Set(scope.limited?scope.set.map(c=>c.number):[]);
  for(const n of ids)buttons.append(toggleButton(n,selected.has(n),(value,b)=>{
    if(!picked)picked=new Set(selected);
    if(picked.has(value))picked.delete(value);else picked.add(value);
    b.setAttribute("aria-pressed",String(picked.has(value)));
    updateScope(true);
  },"Review claim"));
}
function updateScope(force=false) {
  scope=reviewScope(snapshot,picked);
  const next=JSON.stringify([scope.label,!!picked]);
  el("scope").textContent=(picked?"Pinned · ":"")+scope.label;
  const preview=scope.preview;
  el("previewNumber").textContent=preview.length===1?" · Claim "+preview[0].number:preview.length?" · "+preview.length+" claims":"";
  const text=preview.map(c=>(preview.length>1?c.number+". ":"")+
    (c.rich?"This claim contains fields or embedded content. Check it in Word.":c.text||c.status||"No remaining text.")).join("\n\n") ||
    (!snapshot.all.length?"No numbered claims found.":scope.limited?"Select claims to preview.":"Place the cursor in a claim.");
  if(text!==el("previewText").textContent){el("previewText").textContent=text;el("previewText").scrollTop=0;}
  if(force || scopeKey!==next) {
    scopeKey=next;render();
  }
}
function queueScope(wait=270) {
  revision++;clearTimeout(timer);timer=setTimeout(refresh,wait);
}
async function refresh(){
  if(reading||busy)return;
  const stamp=revision;
  reading=true;
  try {
    const next=await readReview();
    if(stamp!==revision)return;
    const key=JSON.stringify(next.all);
    const changed=!snapshot || key!==signature;
    const previousScope=scopeKey;
    if(next.all.length===0){picked=null;showPicker(false);}
    if(changed) {
      const all=next.all;
      checks={summary:review.changes(all),dependencies:review.dependencies(all),basis:review.basis(all),
        statuses:review.statuses(all),grammar:review.grammar(all),tree:all};
      signature=key;
      for(const b of tabs){
        const id=b.dataset.tab, n=checks[id].length;
        b.querySelector("span").textContent=n;
        b.classList.toggle("flag",!!n && !["tree","summary"].includes(id));
        b.title=titles[id]+" · "+n+" across all claims";
      }
      if(picked)picked=new Set(next.all.filter(c=>picked.has(c.number)).map(c=>c.number));
      if(proposal)status("The claim set changed. Review the updated amendments before applying.",true);
    }
    snapshot=next;
    el("choose").disabled=!next.all.length;
    el("controls").disabled=false;
    updateScope(changed);
    if(!el("picker").hidden && (changed||previousScope!==scopeKey))showPicker(true);
  } catch(e) {
    if(stamp===revision){
      snapshot=null;scopeKey="";proposal=null;el("controls").disabled=true;
      el("choose").disabled=true;showPicker(false);
      el("scope").textContent="Review unavailable";
      el("previewNumber").textContent="";el("previewText").textContent=e.message;
      el("list").replaceChildren();el("toolbar").hidden=el("amender").hidden=el("copyResult").hidden=el("output").hidden=true;
      el("subtitle").textContent="Use ↻ to try again.";
      el("outputTitle").textContent=titles[tab];
      el("filters").hidden=true;
      for(const b of tabs)b.querySelector("span").textContent="–";
    }
  } finally {reading=false;if(stamp!==revision)queueScope(80);}
}
async function run(action) {
  if(busy)return;
  busy=true;revision++;clearTimeout(timer);
  el("controls").disabled=el("choose").disabled=el("refresh").disabled=true;
  el("picker").inert=true;
  status("");
  try {await action();}
  catch(e){status(e.message||"Word could not complete this operation.",true);}
  finally{
    busy=false;el("controls").disabled=!snapshot;el("choose").disabled=!snapshot?.all.length;
    el("refresh").disabled=false;el("picker").inert=false;queueScope(40);
  }
}
function clearScope(){
  run(async()=>{
    await collapseSelection();
    picked=null;showPicker(false);snapshot.selected=false;snapshot.numbers=[];filter="all";updateScope(true);
  });
}
function go(number,phrase="",occurrence=0) {
  run(async()=>{await jump(number,phrase,occurrence);});
}
function copyText(text) {
  el("output").hidden=true;el("output").value=text;el("copyResult").hidden=!text;
}
async function copyResult() {
  const box=proposal?el("proposals"):el("output");
  try {await navigator.clipboard.writeText(box.value);status("Copied to the clipboard.");}
  catch (_) {box.hidden=false;box.focus();box.select();status("Press Ctrl+C to copy the selected text.");}
}
function renderFindings(items) {
  const list=el("list"),seen=new Map(),lines=[];
  let group,number;
  if(!items.length)list.append(make("p","empty",!scope.set.length?"Select numbered claims or choose Clear.":tab==="summary"?
    (filter==="all"?"No marked edits in this scope.":filter==="ins"?"No additions in this scope.":"No deletions in this scope."):
    tab==="dependencies"&&plan?.proposals.length?"No numbering or dependency warnings. You can still amend multiple dependencies.":"No issues flagged in this scope."));
  for(const f of items) {
    const summary=tab==="summary";
    if(summary && number!==f.number){
      number=f.number;group=make("div","group");
      const heading=make("button","group-title","Claim "+number);
      heading.onclick=()=>go(f.number);group.append(heading);list.append(group);
      lines.push("\nClaim "+number);
    }
    const btn=make("button","issue "+f.kind);
    const label=(summary?"":"Claim "+f.number+" · ")+f.title;
    lines.push([label,f.phrase,f.note].filter(Boolean).join("  "));
    btn.append(make("strong","",label));
    if(f.phrase)btn.append(make("span","",f.phrase));
    if(f.note)btn.append(make("small","",f.note));
    const key=f.number+"|"+f.phrase.toLowerCase(), occurrence=seen.get(key)||0;
    seen.set(key,occurrence+1);
    btn.onclick=()=>go(f.number,f.phrase,f.occurrence??occurrence);
    btn.title="Go to claim "+f.number;(summary?group:list).append(btn);
  }
  copyText(lines.join("\n").trim());
}
function renderTree(set) {
  const lines=[];
  function render(c,parent,depth) {
    const row=make("div","branch"), link=make("button","jump"), sub=make("div",depth<7?"subtree":"");
    if(c.children.length) {
      const toggle=make("button","toggle","▾");
      toggle.setAttribute("aria-label","Toggle dependents of claim "+c.number);
      toggle.setAttribute("aria-expanded","true");
      toggle.onclick=()=>{sub.hidden=!sub.hidden;toggle.textContent=sub.hidden?"▸":"▾";toggle.setAttribute("aria-expanded",String(!sub.hidden));};
      row.append(toggle);
    } else row.append(make("span","spacer"));
    const label=make("span","","Claim "+c.number);
    if(c.parents.length)label.append(make("small","","From "+c.parents.join(", ")));
    link.append(label);
    const badge=({"Currently Amended":"Amended",Canceled:"Cancelled","Previously Presented":"Presented"})[c.status]||c.status||"Unmarked";
    link.append(make("span","badge "+badge.toLowerCase().replace(/ /g,"-"),badge));
    link.onclick=()=>go(c.number,"");link.title=c.text.slice(0,200);
    row.append(link);parent.append(row);
    lines.push("  ".repeat(depth)+"Claim "+c.number+" · "+badge+(c.parents.length?" · From "+c.parents.join(", "):""));
    if(c.children.length){parent.append(sub);for(const child of c.children)render(child,sub,depth+1);}
  }
  for(const root of review.tree(set))render(root,el("list"),0);
  copyText(lines.join("\n"));
}
function render() {
  if(!snapshot)return;
  proposal=plan=null;marked=new Set();
  for(const b of tabs){
    const active=b.dataset.tab===tab;
    b.setAttribute("aria-selected",String(active));b.tabIndex=active?0:-1;
  }
  const numbers=new Set(scope.set.map(c=>c.number));
  const findings=checks[tab].filter(f=>numbers.has(f.number) && (tab!=="summary" || filter==="all" || f.kind===filter));
  el("results").setAttribute("aria-labelledby","tab-"+tab);
  el("outputTitle").textContent=titles[tab]+" ("+findings.length+")";
  el("subtitle").textContent=scope.label+(picked?" · Pinned":"");
  el("filters").hidden=tab!=="summary";el("amender").hidden=el("toolbar").hidden=true;
  el("cards").replaceChildren();el("proposals").value="";
  el("list").hidden=false;el("list").replaceChildren();el("list").scrollTop=0;
  for(const b of document.querySelectorAll("[data-filter]"))b.setAttribute("aria-pressed",String(b.dataset.filter===filter));
  if((tab==="dependencies" || tab==="grammar") && numbers.size)setupToolbar(numbers);
  if(tab==="tree")renderTree(scope.set);else renderFindings(findings);
}
function setupToolbar(numbers){
  const toolbar=el("toolbar"), bubbles=el("bubbles"), notes=el("skipNotes");
  bubbles.replaceChildren();notes.replaceChildren();
  const grammar=tab==="grammar";
  el("actionTitle").title=grammar?"Review medium wording":"Multiple to Single Dependency Amender and inactive parents";
  el("actionTitle").textContent=grammar?"Add “non-transitory”":"Amend dependencies";
  try {plan=amendments.plan(snapshot.input,numbers,tab);}
  catch(e) {
    notes.append(make("p","hint",e.message));toolbar.hidden=false;
    el("selectAll").hidden=el("propose").hidden=true;return;
  }
  const items=plan.proposals;
  toolbar.hidden=!items.length && !plan.skipped.length;
  el("selectAll").hidden=!items.length;
  for(const note of plan.skipped)notes.append(make("p","hint",note));
  for(const p of items) {
    const b=toggleButton(p.number,false,n=>{
      if(marked.has(n))marked.delete(n);else marked.add(n);
      setMarked();
    },"Amend claim");
    b.title="Claim "+p.number+" · "+(p.suffix||p.before);bubbles.append(b);
  }
  el("selectAll").onclick=()=>{
    marked=marked.size===items.length?new Set():new Set(items.map(p=>p.number));setMarked();
  };
  setMarked();
}
function setMarked(){
  for(const b of el("bubbles").children)b.setAttribute("aria-pressed",String(marked.has(Number(b.textContent))));
  el("selectAll").textContent=marked.size===plan.proposals.length?"Deselect all":"Select all";
  el("propose").hidden=!marked.size;
  el("propose").textContent="Propose amendments ("+marked.size+")";
}
function showProposals() {
  if(!plan || !marked.size)return;
  proposal={...plan,proposals:plan.proposals.filter(p=>marked.has(p.number)).map(p=>({...p,enabled:true}))};
  const items=proposal.proposals;
  el("toolbar").hidden=el("list").hidden=el("output").hidden=true;
  el("amender").hidden=false;el("cards").replaceChildren();
  el("advice").textContent=tab==="grammar"?"Review the proposed wording and status. Only checked edits will be applied.":
    "Review each parent. Keeping one parent drops the other alternatives. Only checked edits will be applied.";
  const previews=[];
  for(const p of items) {
    const card=make("div","proposal"), line=make("label"), check=make("input");
    check.type="checkbox";check.checked=p.enabled;check.setAttribute("aria-label","Include claim "+p.number);
    line.append(check,make("span","","Claim "+p.number));
    const header=make("header");header.append(line);
    const sample=make("div","sample"), replacement=make("ins");
    sample.append(make("span","",p.prefix+" "));
    if(p.mode==="grammar")sample.append(make("ins","","non-transitory"),make("span",""," "+p.suffix+" …"));
    else {
      const select=make("select");select.setAttribute("aria-label","Parent for claim "+p.number);
      if(p.replaceInactive)select.add(new Option("Choose parent",""));
      for(const n of p.parents)select.add(new Option("Claim "+n,String(n)));
      select.value=p.parent==null?"":String(p.parent);
      select.onchange=()=>{p.parent=select.value?Number(select.value):null;update();};
      header.append(select);
      sample.append(make("del","",p.before),replacement,make("span",""," …"));
      previews.push(()=>{replacement.textContent=p.parent?"claim "+p.parent:" [choose parent]";select.disabled=!p.enabled;});
    }
    card.append(header,sample);
    if(p.warning)card.append(make("small","",p.warning));
    if(!/^currently amended$/i.test(p.status))card.append(make("small","","Status "+(p.status?"("+p.status+") → ":"")+"(Currently Amended)"));
    check.onchange=()=>{p.enabled=check.checked;update();};
    el("cards").append(card);
  }
  function update(){
    previews.forEach(fn=>fn());
    const text=amendments.summary(items);
    el("proposals").value=text;
    el("newAmendment").disabled=el("applyAmendment").disabled=!text||items.some(p=>p.enabled&&!amendments.ready(p));
    el("copyResult").hidden=!text;
  }
  update();el("back").focus({preventScroll:true});el("amender").scrollIntoView({block:"start"});
}
function commit(inPlace) {
  const reviewed=proposal;
  if(!reviewed)return;
  run(async()=>{
    if(inPlace){
      await amendments.apply(reviewed);
      render();status("Applied the reviewed amendments to the original claims.");
    } else {
      const bytes=amendments.newDocument(reviewed,await word.claimInput(true),word.style());
      await word.openBytes(bytes);status("Opened the marked claim listing in a new document. The original is unchanged.");
    }
  });
}
async function draft(op) {
  if(op==="copy") {
    await word.openBytes(await word.documentBytes());
    status("Opened a duplicate of the full document. Use Save As to keep it.");return;
  }
  const set=claims.collect(claims.rows(await word.claimInput()));
  const lines=op==="ep"?claims.epDraft(set):claims.cleanSet(set,op==="allowed");
  await word.openBytes(draftDocument(lines));status("Opened the draft in a new Word document.");
}
Office.onReady(info=>{
  installFeedback({tool:"Claim Tools",version:"2.3"});
  if(info.host!==Office.HostType.Word){el("scope").textContent="Open Claim Tools from the Word ribbon.";return;}
  for(const [i,b] of tabs.entries()){
    b.onclick=()=>{tab=b.dataset.tab;status("");render();};
    b.onkeydown=e=>{
      const idx={ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:tabs.length-1}[e.key];
      if(idx==null)return;
      e.preventDefault();const next=tabs[(idx+tabs.length)%tabs.length];next.click();next.focus();
    };
  }
  for(const b of document.querySelectorAll("[data-filter]"))b.onclick=()=>{filter=b.dataset.filter;render();};
  for(const b of document.querySelectorAll("[data-op]"))b.onclick=()=>run(()=>draft(b.dataset.op));
  el("copyResult").onclick=copyResult;
  el("clear").onclick=clearScope;
  el("choose").onclick=()=>showPicker(el("picker").hidden);
  el("refresh").onclick=()=>{status("");queueScope(0);};
  el("propose").onclick=showProposals;
  el("back").onclick=()=>{
    const keep=marked;render();marked=keep;if(plan)setMarked();el("propose").focus();
  };
  el("newAmendment").onclick=()=>commit(false);
  el("applyAmendment").onclick=()=>commit(true);
  queueScope(0);
  Office.context.document.addHandlerAsync(Office.EventType.DocumentSelectionChanged,()=>queueScope(),result=>{
    if(result.status!==Office.AsyncResultStatus.Succeeded)status("Use ↻ to refresh the scope after changing your selection.");
  });
  window.addEventListener("focus",()=>queueScope());
});
