import {collect,rows} from "./claims.js?v=240";
import {references,mediumOpening} from "./review.js?v=240";
import {outline} from "./navigation.js?v=240";
import {markedDocument} from "./docx.js?v=240";

const norm=s=>s.replace(/\s+/g," ").trim();
const eligible=c=>c && !/^(?:cancell?ed|withdrawn|not entered)$/i.test(c.status) && !!c.text;
const accepted=parts=>parts.filter(s=>s.type!=="del").map(s=>s.text).join("");
const core=()=>window.KolslawCore;
const stale=()=>new Error("The claim text or numbering changed. Run the amender again to review fresh proposals.");
function checkSpan(paragraph,item) {
  let offset=0;
  const edits=replacements(item);
  for(const r of paragraph.runs) {
    const size=accepted(core().segments({runs:[r]})).length;
    if((r.wrapper||r.markup||r.segments||r.skip||!r.simple) && edits.some(e=>e.start<offset+size && (e.end>offset || (e.start===e.end && e.start>=offset))))
      throw Error("The wording or status overlaps markup or protected formatting. Review it manually.");
    offset+=size;
  }
}
function dependency(c,set,byNumber,source) {
  const ref=references(c), {parents:original,relative,phrase}=ref;
  const inactiveParents=original.filter(n=>byNumber.has(n) && /^(?:cancell?ed|withdrawn|not entered)$/i.test(byNumber.get(n).status));
  if(!relative && original.length<2 && !inactiveParents.length && !ref.unclear)return null;
  const existing=original.filter(n=>n<c.number && eligible(byNumber.get(n)));
  const replaceInactive=inactiveParents.length>0 && !existing.length;
  const limit=replaceInactive?Math.min(c.number,...inactiveParents):c.number;
  const parents=(relative || replaceInactive?set.filter(p=>p.number<limit && eligible(p)).map(p=>p.number):existing).sort((a,b)=>a-b);
  if(!parents.length)throw Error("No eligible earlier parent was found. Review the dependency manually.");
  const exact=phrase && new RegExp(phrase.replace(/\s+/g,"\\s+"),"i").exec(source);
  const lead=norm(c.text.split("\n")[0]).split(norm(phrase))[0];
  const after=exact?source.slice(exact.index+exact[0].length):"";
  if(!exact || (!relative && ref.unclear) || !/\b(of|to|in|from|under|per)\s*$/i.test(lead)
    || /\b(comprising|including|wherein|storing|performing)\b/i.test(lead)
    || /^\s*(?:\d|(?:,\s*)?(?:and|or|through|to)\s+(?:the\s+)?(?:claims?\s+)?\d|[-–—]\s*\d)/i.test(after))
    throw Error("The dependency wording needs manual review.");
  return {parents,parent:parents[0],before:exact[0],start:exact.index,prefix:norm(lead),inactiveParents,replaceInactive,
    warning:replaceInactive?"Choose an active claim preceding claim "+limit+". Check the inherited limitations and antecedent basis.":
      (!relative && !ref.alternative)?"Check whether the listed parents are cumulative.":""};
}
function qualifier(c,source) {
  const medium=mediumOpening(c);
  if(!medium)return null;
  const start=source.indexOf(c.text.split("\n")[0]);
  if(start<0)throw Error("Review the medium wording manually.");
  return {start:start+medium.prefix.length,prefix:medium.prefix.trim(),suffix:medium.phrase,before:"",
    warning:"Confirm that the qualifier is supported and intended."};
}
export function plan(input,numbers=null,mode="dependencies") {
  const all=rows(input,true), set=collect(all), byNumber=new Map(set.map(c=>[c.number,c]));
  const proposals=[],skipped=[];
  for(const c of set) {
    if((numbers && !numbers.has(c.number)) || !eligible(c))continue;
    const source=accepted(all[c.start].parts);
    try {
      const proposed=mode==="grammar"?qualifier(c,source):dependency(c,set,byNumber,source);
      if(!proposed)continue;
      if(c.status==="New" || /^(Allowed|Allowable)$/.test(c.status) || (c.rawStatus && !c.status))
        throw Error("Review the status before marking an amendment.");
      const item={mode,number:c.number,source,status:c.rawStatus,enabled:true,...proposed};
      checkSpan(input.model.paragraphs[c.start],item);
      if(item.replaceInactive)item.parent=null;
      proposals.push(item);
    } catch(e) {skipped.push("Claim "+c.number+" — "+e.message);}
  }
  const signature=JSON.stringify(set.map(c=>[c.number,c.rawStatus,c.text,c.edits.map(e=>[e.type,e.text])]));
  return {proposals,skipped,signature,mode};
}
export const ready=p=>p.mode==="grammar" || p.parents.includes(p.parent);
export function summary(items) {
  return items.filter(p=>p.enabled).map(p=>p.number+". (Currently Amended) "+(p.prefix?p.prefix+" ":"")+
    (p.mode==="grammar"?"**non-transitory** "+p.suffix:
      "~~"+p.before+"~~"+(ready(p)?"**claim "+p.parent+"**":"[choose parent]"))+" …").join("\n\n");
}
function replacements(item) {
  if(!ready(item)) throw Error("Choose an eligible parent for claim "+item.number+".");
  const text=item.source, status=text.match(/^(\s*(?:\d+[.)]\s+)?)(\([^()]+\))?/);
  const changes=[];
  if(!/^currently amended$/i.test(item.status)) {
    const start=status[1].length, old=status[2]||"";
    changes.push({start,end:start+old.length,before:old,after:"(Currently Amended)"+(old?"":" "),marked:false});
  }
  const after=item.mode==="grammar"?"non-transitory ":"claim "+item.parent;
  changes.push({start:item.start,end:item.start+item.before.length,before:item.before,after,marked:true});
  return changes;
}
function patch(model,changes) {
  if(model.issues.size)throw Error("Resolve structural revisions before amending.");
  const expected=[];
  for(const [index,p] of changes) {
    const paragraph=model.paragraphs[index];
    if(!paragraph || accepted(core().segments(paragraph))!==p.source)throw stale();
    const edits=replacements(p);
    let next=p.source;
    for(const e of edits.slice().reverse())next=next.slice(0,e.start)+e.after+next.slice(e.end);
    expected.push([index,next]);
    core().patchText(paragraph,edits);
  }
  const xml=core().serialize(model), check=core().inspect(xml);
  for(const [index,next] of expected) {
    if(accepted(core().segments(check.paragraphs[index]))!==next)throw Error("The proposed amendment could not be verified. No changes were applied.");
  }
  return {xml,check};
}
export function validate(planBefore,input) {
  const chosen=planBefore.proposals.filter(p=>p.enabled);
  if(!chosen.length)throw Error("Select at least one proposal.");
  const latest=plan(input,new Set(chosen.map(p=>p.number)),planBefore.mode);
  if(planBefore.signature!==latest.signature)throw stale();
  return chosen.map(p=>{
    const fresh=latest.proposals.find(f=>f.number===p.number);
    if(!fresh || fresh.before!==p.before || fresh.mode!==p.mode || !ready({...fresh,parent:p.parent}))throw stale();
    return {...fresh,parent:p.parent};
  });
}
export function newDocument(planBefore,input,style) {
  const chosen=validate(planBefore,input);
  const set=collect(rows(input,true));
  const changes=chosen.map(p=>[set.find(c=>c.number===p.number).start,p]);
  const {check}=patch(input.model,changes);
  const lines=rows({...input,model:check},true).slice(set[0].start,set[set.length-1].end+1);
  if(lines.some(r=>r.rich))throw Error("A claim contains fields or embedded content. A text-only draft could lose information.");
  return markedDocument([[{text:"Amendments to the Claims"}],...lines.map(r=>[
    ...(r.label?[{text:r.label+" "}]:[]),...r.parts
  ])],style);
}
export async function apply(planBefore) {
  const word=window.KolslawWord;
  await word.applyProposal(async ctx=>{
    const chosen=validate(planBefore,await word.readInput(ctx,true));
    const {items,all}=await outline(ctx,false);
    const mapped=chosen.map(p=>{
      const match=all.filter(c=>c.number===p.number);
      if(match.length!==1)throw stale();
      return [match[0].start,p];
    });
    const first=mapped[0][0],last=mapped[mapped.length-1][0];
    const start=items[first].getRange("Content");
    const target=first===last?start:start.expandTo(items[last].getRange("Content"));
    const xml=target.getOoxml();
    await ctx.sync();
    const model=core().inspect(xml.value);
    const {xml:updated}=patch(model,mapped.map(([i,p])=>[i-first,p]));
    return {target,xml:updated};
  });
}
