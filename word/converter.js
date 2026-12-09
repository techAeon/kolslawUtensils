import * as claims from "./claims.js?v=240";
import {checkStatuses,summarize} from "./statuses.js?v=240";
import {readReview,setStatus,jump} from "./navigation.js?v=240";
import {draftDocument} from "./docx.js?v=240";
import {installFeedback} from "./feedback.js?v=240";
const word=window.KolslawWord, el=id=>document.getElementById(id);
let busy=false, reading=false, timer, signature="";
function status(text,error=false){el("status").className=error?"error":"";el("status").textContent=text;}
function make(tag,classname="",text=""){const n=document.createElement(tag);n.className=classname;n.textContent=text;return n;}
function renderIssues(issues) {
  const list=el("issues");list.replaceChildren();
  el("checks").hidden=!issues.length;
  for(const f of issues) {
    const card=make("div","issue "+(f.kind==="error"?"error":""));
    card.append(make("strong","","Claim "+f.number+" · "+f.title));
    if(f.note)card.append(make("small","",f.note));
    const actions=make("div","actions");
    if(f.fix){
      const fix=make("button","primary",f.action);
      fix.onclick=()=>act(async()=>{status(await setStatus(f.fix));});
      actions.append(fix);
    }
    const go=make("button","","Go to");
    go.onclick=()=>act(async()=>{status(await jump(f.number,f.phrase||""));});
    actions.append(go);card.append(actions);list.append(card);
  }
}
async function refresh() {
  if(reading||busy)return;
  reading=true;
  try {
    const {all}=await readReview();
    const key=JSON.stringify(all);
    el("controls").disabled=!all.length;
    if(key===signature)return;
    signature=key;
    if(!all.length){
      el("scope").textContent="No numbered claims found";
      el("clean").textContent="Add a claims heading (for example, Amendments to the Claims) above numbered claims.";
      renderIssues([]);return;
    }
    el("scope").textContent=summarize(all);
    renderIssues(checkStatuses(all));
    const text=claims.cleanSet(all,false).join("\n\n");
    if(el("clean").textContent!==text){el("clean").textContent=text;}
  } catch(e) {
    signature="";el("controls").disabled=true;renderIssues([]);
    el("scope").textContent="Preview unavailable";el("clean").textContent=e.message;
  } finally {reading=false;}
}
function queue(wait=400){clearTimeout(timer);timer=setTimeout(refresh,wait);}
async function act(action) {
  if(busy)return;
  busy=true;el("controls").disabled=true;status("");
  try{await action();}
  catch(e){status(e.message||"Word could not complete this operation.",true);}
  finally{busy=false;signature="";el("controls").disabled=false;queue(60);}
}
const pushMode=()=>document.querySelector('input[name="pushMode"]:checked').value;
async function push() {
  const mode=pushMode(), heading=el("heading").value.trim();
  const set=claims.collect(claims.rows(await word.claimInput()));
  const lines=claims.pushSet(set,mode);
  await word.openBytes(draftDocument(heading?[heading,...lines]:lines));
  status("Opened the claims "+(mode==="clean"?"without statuses":"with updated statuses")+" in a new Word document.");
}
Office.onReady(info=>{
  installFeedback({tool:"TC Converter",version:"2.4"});
  if(info.host!==Office.HostType.Word){el("scope").textContent="Open the TC Converter from the Word ribbon.";return;}
  el("push").onclick=()=>act(push);
  el("heading").value=word.heading(pushMode());
  for(const r of document.querySelectorAll('input[name="pushMode"]'))r.onchange=()=>{el("heading").value=word.heading(pushMode());};
  el("refresh").onclick=()=>{status("");signature="";queue(0);};
  queue(0);
  Office.context.document.addHandlerAsync(Office.EventType.DocumentSelectionChanged,()=>queue(),result=>{
    if(result.status!==Office.AsyncResultStatus.Succeeded)status("Use ↻ to refresh after editing.");
  });
  window.addEventListener("focus",()=>queue());
});
