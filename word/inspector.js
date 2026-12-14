// Claim Inspector pane: issues only, grouped into Antecedent, Structure and Wording.
// Go to selects the wording in Word; Fix edits the claim where the change is mechanical.
import {inspect,report,WORDING_CHECKS} from "./inspector-core.js?v=240";
import {readReview,jump,replaceInClaim} from "./navigation.js?v=240";
import {installFeedback} from "./feedback.js?v=240";
const el=id=>document.getElementById(id);
const optionsKey="kolslaw_inspector_checks";
let busy=false, reading=false, timer, signature="", group="all", last=null, set=[];
const hidden=new Set();
function status(text,error=false){el("status").className=error?"error":"";el("status").textContent=text;}
function make(tag,classname="",text=""){const n=document.createElement(tag);n.className=classname;n.textContent=text;return n;}
function loadOptions(){try{return JSON.parse(localStorage.getItem(optionsKey)||"{}");}catch(_){return {};}}
function saveOptions(o){try{localStorage.setItem(optionsKey,JSON.stringify(o));}catch(_){/* Private mode: keep for this session. */}}
let options=loadOptions();

function render() {
  const list=el("issues");list.replaceChildren();
  if(!last)return;
  const shown=last.findings.filter(f=>!hidden.has(f.id));
  const counts={all:shown.length,antecedent:0,structure:0,wording:0};
  for(const f of shown)counts[f.group]++;
  for(const key of Object.keys(counts))el("count-"+key).textContent=counts[key];
  for(const b of document.querySelectorAll("[data-group]"))b.setAttribute("aria-pressed",String(b.dataset.group===group));
  const items=shown.filter(f=>group==="all"||f.group===group);
  const muted=last.findings.length-shown.length;
  el("hiddenNote").hidden=!muted;
  el("hiddenCount").textContent=muted+(muted===1?" issue hidden.":" issues hidden.");
  if(!set.length){list.append(make("p","empty","No numbered claims found. Add a claims heading (for example, Claims or Amendments to the Claims) above numbered claims."));return;}
  if(!items.length){list.append(make("p","empty",group==="all"?"No issues flagged.":"No "+group+" issues flagged."));return;}
  let number, box;
  const seen=new Map();
  for(const f of items) {
    if(f.number!==number){
      number=f.number;box=make("div","group");
      const title=make("button","group-title","Claim "+number);
      title.onclick=()=>act(async()=>status(await jump(f.number)));
      box.append(title);list.append(box);
    }
    const card=make("div","issue "+f.kind);
    card.append(make("strong","",f.title));
    if(f.phrase)card.append(make("span","",f.phrase));
    if(f.note)card.append(make("small","",f.note));
    const actions=make("div","actions");
    if(f.fix){
      const fix=make("button","primary",f.action||"Fix");
      fix.onclick=()=>act(async()=>status(await replaceInClaim(f.fix)));
      actions.append(fix);
    }
    const key=f.number+"|"+(f.phrase||"").toLowerCase(), occurrence=f.occurrence??(seen.get(key)||0);
    seen.set(key,(seen.get(key)||0)+1);
    const go=make("button","","Go to");
    go.onclick=()=>act(async()=>status(await jump(f.number,f.phrase||"",occurrence)));
    const hide=make("button","link","Hide");
    hide.title="Hide this issue until the pane is reopened";
    hide.onclick=()=>{hidden.add(f.id);render();};
    actions.append(go,hide);card.append(actions);box.append(card);
  }
}
async function refresh() {
  if(reading||busy)return;
  reading=true;
  try {
    const {all}=await readReview();
    const key=JSON.stringify([all.map(c=>[c.number,c.status,c.text]),options]);
    el("controls").disabled=false;
    if(key===signature)return;
    signature=key;set=all;
    last=inspect(all,{wording:options});
    el("scope").textContent=all.length?all.length+(all.length===1?" claim":" claims")+" · "+(last.total?last.total+" flagged":"no issues flagged"):"No numbered claims found";
    render();
  } catch(e) {
    signature="";last=null;set=[];el("issues").replaceChildren();
    el("scope").textContent="Inspection unavailable";status(e.message||"Word could not read the claims.",true);
  } finally {reading=false;}
}
function queue(wait=500){clearTimeout(timer);timer=setTimeout(refresh,wait);}
async function act(action) {
  if(busy)return;
  busy=true;el("controls").disabled=true;status("");
  try{await action();}
  catch(e){status(e.message||"Word could not complete this operation.",true);}
  finally{busy=false;signature="";el("controls").disabled=false;queue(80);}
}
async function copy() {
  const text=report(last||{findings:[],counts:{},total:0},set);
  try{await navigator.clipboard.writeText(text);status("Copied the report to the clipboard.");}
  catch(_){
    const box=make("textarea");box.value=text;box.readOnly=true;box.setAttribute("aria-label","Claim Inspector report");
    el("issues").prepend(box);box.focus();box.select();status("Press Ctrl+C to copy the selected report.");
  }
}
function setupToggles() {
  const box=el("toggles");
  for(const c of WORDING_CHECKS){
    const label=make("label","opt"), input=document.createElement("input");
    input.type="checkbox";input.checked=options[c.key]!==false;
    input.onchange=()=>{options={...options,[c.key]:input.checked};saveOptions(options);signature="";queue(0);};
    label.append(input,make("span","",c.label));box.append(label);
  }
}
Office.onReady(info=>{
  installFeedback({tool:"Claim Inspector",version:"1.0"});
  if(info.host!==Office.HostType.Word){el("scope").textContent="Open the Claim Inspector from the Word ribbon.";return;}
  setupToggles();
  for(const b of document.querySelectorAll("[data-group]"))b.onclick=()=>{group=b.dataset.group;render();};
  el("showHidden").onclick=()=>{hidden.clear();render();};
  el("copy").onclick=copy;
  el("refresh").onclick=()=>{status("");signature="";queue(0);};
  queue(0);
  Office.context.document.addHandlerAsync(Office.EventType.DocumentSelectionChanged,()=>queue(),result=>{
    if(result.status!==Office.AsyncResultStatus.Succeeded)status("Use ↻ to inspect again after editing.");
  });
  window.addEventListener("focus",()=>queue());
});
