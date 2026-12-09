import {convertEpToUs} from "../engine/ep-to-us-converter.js";
import {parseClaims, checkAntecedentBasis, buildDependencyGraph} from "../engine/patent-parser.js";
const names = {
  "Original":["original claim","originally filed claim"],
  "Currently Amended":["presently amended","currently amended claim"],
  "Previously Presented":["previously amended","previously added","previously submitted","previously presented claim"],
  "Canceled":["cancel","canceled without prejudice","canceled herein","previously cancelled","previously canceled","canceled claim","deleted"],
  "Cancelled":[], "New":["newly added","new claim"],
  "Withdrawn":["withdrawn from consideration","withdrawn claim","withdrawn - new","withdrawn - currently amended","withdrawn - previously presented","withdrawn - original"],
  "Not Entered":["not entered claim"], "Allowed":[], "Allowable":[]
};
const normalize=s=>s.trim().replace(/\s*[-–—]\s*/g," - ").replace(/\s+/g," ").toLowerCase();
const labels=new Map(Object.entries(names).flatMap(([s,alts])=>[s,...alts].map(a=>[normalize(a),s])));
const statusPattern=/^\s*\(([^()\n]{1,90})\)\s*/;
const heading = /^(?:amendments?\s+to\s+(?:the\s+)?claims|(?:listing of|amended|pending|allowed) claims|claims|what is claimed is)\s*[:.]?$/i;
const end = /^(?:remarks(?:\s*[/&]\s*arguments?)?|arguments?|abstract|description|amendments?\s+to\s+(?:the\s+)?(?:specification|drawings))\s*[:.]?$/i;
const cleanText = parts => parts.filter(s=>s.type!=="del").map(s=>s.text).join("");
const claimLine = (c,status,text) => c.number + ". " + (status ? "("+status+") " : "") + text;
function cancelled(status) { return /^cancell?ed$/i.test(status); }
function inactive(status) { return cancelled(status) || /^(withdrawn|not entered)$/i.test(status); }
export function rows({model, labels},allowRich=false) {
  if(!allowRich && model.paragraphs.some(p=>p.rich)) throw Error("These paragraphs contain fields, equations, or embedded content. Select text-only claims for this export.");
  return model.paragraphs.map((p,i) => ({parts:window.KolslawCore.segments(p), label:(labels[i]||"").trim(), rich:!!p.rich}));
}
export function collect(all,{review=false}={}) {
  const start = all.findIndex(r=>heading.test(cleanText(r.parts).trim()));
  const claims=[];
  let current=null;
  for(let i=start+1;i<all.length;i++) {
    const r=all[i], accepted=cleanText(r.parts).trim(), raw=r.parts.map(s=>s.text).join("").trim();
    if (end.test(accepted)) break;
    const manual=accepted.match(/^(\d+)(?:\s*[-–—]\s*(\d+))?[.)](?:\s+|$)/), list=r.label.match(/^(\d+)[.)]?$/);
    if (!raw) continue;
    if (manual || list) {
      const n=Number((list || manual)[1]);
      if (!Number.isSafeInteger(n)) throw Error("Check the claim number.");
      if (!review && current && n<=current.number) throw Error("Claim "+n+" repeats or is out of order. Select just one claim set.");
      let body=list?accepted:accepted.slice(manual[0].length);
      const st=body.match(statusPattern), rawStatus=st?.[1]||"", status=labels.get(normalize(rawStatus))||"";
      if(status) body=body.slice(st[0].length);
      const last=(!list && manual?.[2])?Number(manual[2]):n;
      if(last!==n && (!Number.isSafeInteger(last) || last<n || last-n>1000 || (!cancelled(status) && status!=="Not Entered") || body))
        throw Error("Check the grouped claim numbers starting at "+n+". Only canceled or not-entered ranges without text can be grouped.");
      for(let number=n;number<=last;number++){
        current={number,status,rawStatus,text:body,edits:[],start:i,end:i};
        claims.push(current);
      }
    } else if (/^\d+[.)](?:\s+|$)/.test(raw)) {
      throw Error("A claim number is marked for deletion. Resolve the number before generating a claim set.");
    } else if (current) { current.text+=(accepted?"\n"+accepted:""); }
    if(current) {
      current.end=i;
      current.edits.push(...r.parts.filter(p=>p.type==="ins" || p.type==="del").map(p=>({...p,row:i})));
    }
  }
  if(!review) {
    if (!claims.length) throw Error("Select the numbered claims, including their numbers, and try again.");
    for(const c of claims) if(!c.text.trim() && !inactive(c.status)) throw Error("Claim "+c.number+" has no accepted text. Check its number and cancellation status.");
  }
  return claims;
}
export function markdownInput(input) {
  let all=rows(input,true);
  if (!input.selected) {
    const set=collect(all,{review:true});
    if(!set.length) throw Error("No numbered claims were found. Select the claim text to copy.");
    all=all.slice(set[0].start,set[set.length-1].end+1);
  }
  if(all.some(r=>r.rich)) throw Error("The claims include fields or embedded content. Select text-only claims to copy.");
  const text=markdown(all).trim();
  if(!text) throw Error("Select claim text to copy.");
  return text;
}
export function cleanSet(claims,allowed) {
  return claims.map(c => {
    if(cancelled(c.status)) return c.number+". (Cancelled)";
    const status=allowed && !inactive(c.status) ? "Allowed" : (c.status && c.rawStatus) || c.status || "Original";
    return claimLine(c,status,c.text);
  });
}
// Status a claim carries into the next claim listing once this amendment is entered.
const nextStatus={"Currently Amended":"Previously Presented","New":"Previously Presented"};
// Push to a new document. "updated": statuses advanced for the next listing.
// "clean": no statuses, except cancelled claims, which keep their number and status.
export function pushSet(claims,mode) {
  return claims.map(c=>{
    if(cancelled(c.status)) return c.number+". ("+(c.rawStatus||c.status)+")";
    if(mode==="clean") return claimLine(c,"",c.text);
    // "Withdrawn - Currently Amended" and "Withdrawn - New" become "Withdrawn - Previously Presented".
    const withdrawn=c.status==="Withdrawn" && c.rawStatus.replace(/\b(currently amended|new)\b/i,"Previously Presented");
    const status=nextStatus[c.status] || withdrawn || (c.status && c.rawStatus) || c.status || "Original";
    return claimLine(c,status,c.text);
  });
}
export function summary(claims) {
  return claims.filter(c=>c.edits.length).map(c=>"Claim "+c.number+"\n"+c.edits.map(e=>(e.type==="ins"?"Added":"Deleted")+"   "+e.text).join("\n")).join("\n\n") || "No marked changes found in these claims.";
}
export function markdown(all) {
  const escape=s=>s.replace(/([\\*_~])/g,"\\$1");
  return all.map(r=>(r.label?r.label+" ":"")+r.parts.map(p=>{
    const token=p.type==="ins"?"**":p.type==="del"?"~~":"";
    const text=escape(p.text);
    if(!token || !text.trim()) return text;
    return text.replace(/^(\s*)([\s\S]*?)(\s*)$/,(_,a,b,c)=>a+token+b+token+c);
  }).join("")).join("\n\n");
}
export function reviewInput(claims) {
  const lines=claims.map(c=>claimLine(c,"",inactive(c.status)?"(Cancelled)":c.text.replace(/\s+/g," ")));
  const parsed=parseClaims(lines.join("\n"));
  if(parsed.length!==claims.length) throw Error("The review parser could not read every claim number.");
  return parsed;
}
export function basis(claims) {
  return checkAntecedentBasis(reviewInput(claims)).map(f=>"Claim "+f.claimNumber+" · "+f.term+"\n"+f.context).join("\n\n") || "No possible antecedent-basis issues detected by the text check.";
}
export function dependencies(claims) {
  const parsed=reviewInput(claims), graph=buildDependencyGraph(parsed);
  const items=[], visited=new Set();
  function branch(number,depth) {
    const c=graph.claimMap.get(number);
    if(!c || c.isCancelled) return;
    const parent=c.isIndependent?"Independent":c.dependsOn.length?"Depends on "+c.dependsOn.join(", "):"Check the referenced parent";
    items.push("    ".repeat(Math.min(depth,12))+"Claim "+number+"   "+parent);
    if(visited.has(number)) return;
    visited.add(number);
    for(const n of graph.children.get(number)||[]) branch(n,depth+1);
  }
  for(const n of graph.independents) branch(n,0);
  for(const c of parsed) if(!visited.has(c.number)) branch(c.number,0);
  for(const c of parsed) for(const n of c.dependsOn) if(!graph.claimMap.has(n) || graph.claimMap.get(n).isCancelled) items.push("Check claim "+c.number+" — parent "+n+" is missing or inactive.");
  if(graph.circular.length) items.push("Circular references detected. Check "+graph.circular.map(x=>String(x)).join(", ")+".");
  return items.join("\n");
}
export function epDraft(claims) {
  const active=claims.filter(c=>!inactive(c.status));
  const result=convertEpToUs(active.map(c=>claimLine(c,"",c.text.replace(/\s+/g," "))));
  if(result.claims.length!==active.length) throw Error("Could not match every EP claim to a proposed US claim.");
  const byId=new Map(result.claims.map(c=>[c.number,c]));
  const lines=["Preliminary amendment — working draft","Proposed claims",""];
  const remarks=[], review=[];
  for(const c of claims) {
    const proposal=byId.get(c.number);
    if(!proposal) {lines.push(claimLine(c,c.status,cancelled(c.status)?"":c.text).trimEnd());continue;}
    lines.push(claimLine(c,"",proposal.text));
    if(proposal.changes.length) remarks.push("Claim "+c.number+" — "+proposal.changes.join(". "));
    if(/characteri[sz]ed in that/i.test(c.text)) review.push("Claim "+c.number+" — review the two-part claim wording.");
    const optional=c.text.match(/\b(?:preferably|optionally|in particular|for example|such as|especially)\b/gi);
    if(optional) review.push("Claim "+c.number+" — review optional wording: "+[...new Set(optional)].join(", ")+".");
  }
  if(result.stats.extraTotal || result.stats.extraIndependent) review.push("Review excess-claim fees against fees already paid. The proposed set has "+result.stats.extraTotal+" total claim(s) above 20 and "+result.stats.extraIndependent+" independent claim(s) above 3.");
  lines.push("","Draft remarks",...(remarks.length?remarks:["No wording changes proposed."]),
    "","Attorney review","Confirm claim numbering, status identifiers, amendment markings, dependencies, and written-description support against the filed application.",
    "Proposed set: "+result.stats.total+" active claim(s), including "+result.stats.independent+" independent. Confirm any applicable fees.",...review);
  return lines;
}
