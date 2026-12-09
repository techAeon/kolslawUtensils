// Check statuses (TC Converter): every claim listed once, in order, with a status
// label that matches its markup under 37 CFR 1.121(c). Pure logic, no Word calls.
import * as review from "./review.js?v=240";

const numbering=new Set(["Numbering gap","Repeated or out-of-order number"]);
const plainEdits=/^Edits in \((Original|Previously Presented)\)$/;

// A fix rewrites the status label only. Anything else needs the drafter's judgment.
// Withdrawn claims keep "Withdrawn" and swap only the part after it, keeping the dash style.
const amendedPart=/currently amended/i;
function withdrawnLabel(raw,to) {
  if(amendedPart.test(raw) || /previously presented|original|\bnew\b/i.test(raw))
    return raw.replace(/currently amended|previously presented|original|\bnew\b/i,to);
  return raw+" - "+to;
}
function fixFor(c,f) {
  if(!c || !c.rawStatus) return null;
  const withdrawn=c.status==="Withdrawn";
  if(plainEdits.test(f.title) || f.title==="Edits in withdrawn claim")
    return {number:c.number,from:c.rawStatus,to:withdrawn?withdrawnLabel(c.rawStatus,"Currently Amended"):"Currently Amended"};
  if(f.title==="No marked edits")
    return {number:c.number,from:c.rawStatus,to:withdrawn?withdrawnLabel(c.rawStatus,"Previously Presented"):"Previously Presented"};
  return null;
}
// review.statuses() leaves withdrawn claims with edits alone unless they say Currently Amended.
function withdrawnEdits(all) {
  return all.filter(c=>c.status==="Withdrawn" && !amendedPart.test(c.rawStatus) && c.edits.some(e=>e.text.trim()))
    .map(c=>({number:c.number,title:"Edits in withdrawn claim",note:"A withdrawn claim with markup should say (Withdrawn - Currently Amended).",
      phrase:c.edits[0].text.trim(),kind:"warn"}));
}
export function checkStatuses(all) {
  const byNumber=new Map(all.map(c=>[c.number,c]));
  const found=[...review.dependencies(all).filter(f=>numbering.has(f.title)),...review.statuses(all),...withdrawnEdits(all)];
  return found.sort((a,b)=>a.number-b.number).map(f=>{
    const fix=fixFor(byNumber.get(f.number),f);
    return fix?{...f,fix,action:"Set to "+fix.to}:f;
  });
}
export function statusReport(all) {
  if(!all.length) return "No numbered claims were found under a claims heading.";
  const issues=checkStatuses(all);
  if(!issues.length) return "All "+all.length+" claims are listed once, in order, and each status matches its markup.";
  const shown=issues.slice(0,6).map(f=>"Claim "+f.number+": "+f.title+(f.fix?" (fixable)":""));
  const more=issues.length>shown.length?" and "+(issues.length-shown.length)+" more":"";
  const fixable=issues.some(f=>f.fix)?" Open the Converter pane to fix the status labels.":"";
  return issues.length+(issues.length===1?" status issue: ":" status issues: ")+shown.join("; ")+more+"."+fixable;
}
const plural=(n,word)=>n+" "+word+(n===1?"":"s");
export function summarize(all) {
  const edited=all.filter(c=>c.edits.length);
  const edits=edited.reduce((n,c)=>n+c.edits.filter(e=>e.text.trim()).length,0);
  return plural(all.length,"claim")+(edits?" · "+plural(edits,"edit")+" in "+plural(edited.length,"claim"):" · no marked edits");
}
