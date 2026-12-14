import {collect,rows} from "./claims.js?v=240";
const hasIds=()=>Office.context.requirements.isSetSupported("WordApi","1.6");
const unavailable="Place the cursor in a claim in the main document.";

// Earlier Word clients lack uniqueLocalId. Find an endpoint by comparing
// ranges without selecting anything or inserting bookmarks into the document.
async function locate(ctx,items,point) {
  let lo=0, hi=items.length;
  while(lo<hi) {
    const mid=(lo+hi)>>1;
    const pos=items[mid].getRange("Start").compareLocationWith(point);
    await ctx.sync();
    if(["After","AdjacentAfter"].includes(pos.value)) hi=mid; else lo=mid+1;
  }
  return lo-1;
}
function claimRange(items,c) {
  const first=items[c.start].getRange("Content");
  return c.start===c.end ? first : first.expandTo(items[c.end].getRange("Content"));
}
export async function outline(ctx,withSelection,includeBody=false) {
  const body=includeBody?ctx.document.body.getOoxml():null;
  const paras=ctx.document.body.paragraphs;
  const ids=withSelection && hasIds();
  paras.load("items/text,items/isListItem"+(ids?",items/uniqueLocalId":""));
  const sel=withSelection?ctx.document.getSelection():null;
  if(sel) sel.load("isEmpty");
  const selected=ids?sel.paragraphs:null;
  if(selected) selected.load("items/uniqueLocalId");
  await ctx.sync();
  const items=paras.items, numbered=items.map(p=>p.isListItem?p.listItem:null);
  for(const item of numbered) if(item) item.load("level,listString");
  // Exclude the next paragraph when the selection ends precisely at its start.
  let edge=null;
  if(ids && !sel.isEmpty && selected.items.length>1)
    edge=selected.items[selected.items.length-1].getRange("Start").compareLocationWith(sel.getRange("End"));
  if(numbered.some(Boolean) || edge)await ctx.sync();
  const all=collect(items.map((p,i)=>({
    parts:[{type:"",text:p.text}],label:numbered[i]?.level===0?numbered[i].listString.trim():""
  })),{review:true});
  if(!sel) return {items,all};
  let from,to,selectedRows;
  if(ids) {
    const indices=new Map(items.map((p,i)=>[p.uniqueLocalId,i]));
    const hits=selected.items.map(p=>indices.get(p.uniqueLocalId)).filter(i=>i!==undefined);
    if(edge?.value==="Equal" && hits.length>1) hits.pop();
    selectedRows=new Set(hits);
    from=hits[0];to=hits[hits.length-1];
  } else {
    from=await locate(ctx,items,sel.getRange("Start"));
    to=sel.isEmpty?from:await locate(ctx,items,sel.getRange("End"));
    if(to>from) {
      const atStart=items[to].getRange("Start").compareLocationWith(sel.getRange("End"));
      await ctx.sync();
      if(atStart.value==="Equal")to--;
    }
  }
  if(from==null || from<0) throw Error(unavailable);
  const hits=all.filter(c=>{
    if(!selectedRows)return c.start<=to && c.end>=from;
    for(let i=c.start;i<=c.end;i++)if(selectedRows.has(i))return true;
    return false;
  });
  const result={items,all,scope:sel.isEmpty?all:hits,current:hits[0],selected:!sel.isEmpty};
  if(body) {
    const model=window.KolslawCore.inspect(body.value);
    if(model.issues.size)throw Error("Review unavailable for "+[...model.issues].join(" or ")+".");
    const labels=window.KolslawWord.listLabels(model,numbered.flatMap((item,i)=>item?[{item,paragraph:items[i]}]:[]));
    result.input={model,labels,selected:false};
  }
  return result;
}
// Obtain the accepted texts, numbering and selection from the same Word request.
export function readReview() {
  return Word.run(async ctx=>{
    const {input,scope,current,selected}=await outline(ctx,true,true);
    const lines=rows(input,true), all=collect(lines,{review:true});
    for(const c of all)c.rich=lines.slice(c.start,c.end+1).some(l=>l.rich);
    return {input,all,selected,numbers:scope.map(c=>c.number),number:current?.number};
  });
}
export function collapseSelection() {
  return Word.run(async ctx=>{
    ctx.document.getSelection().getRange("Start").select("Select");
    await ctx.sync();
  });
}
export function reviewScope(snapshot,picked=null) {
  const {all,selected,numbers,number}=snapshot;
  const keys=picked ?? (selected?new Set(numbers):null);
  const set=keys?all.filter(c=>keys.has(c.number)):all;
  const preview=keys?set:all.filter(c=>c.number===number);
  const ids=[...new Set(set.map(c=>c.number))];
  const label=keys?(ids.length?(ids.length===1?"Claim ":"Claims ")+ids.join(", "):"No claims selected"):"All claims ("+all.length+")";
  return {set,preview,label,limited:!!keys};
}
export function readScope(preview=false) {
  return Word.run(async ctx=>{
    const {items,scope,current,selected}=await outline(ctx,true);
    const result={selected,numbers:scope.map(c=>c.number),number:current?.number};
    if(preview && current) {
      const xml=claimRange(items,current).getOoxml();
      await ctx.sync();
      const model=window.KolslawCore.inspect(xml.value);
      if(model.issues.size || model.paragraphs.some(p=>p.rich)) {
        result.preview="The claim contains unsupported fields or structural edits.";return result;
      }
      const lines=model.paragraphs.map(p=>window.KolslawCore.segments(p)
        .filter(s=>s.type!=="del").map(s=>s.text).join("").trim());
      const text=lines.join("\n").trim().replace(/^\d+(?:\s*[-–—]\s*\d+)?[.)]\s+/,"");
      result.preview=(current.status?text.replace(/^\([^)]+\)\s*/,""):text).trim() || current.status || "No remaining text.";
    }
    return result;
  });
}
export function jump(number,phrase="",occurrence=0) {
  return Word.run(async ctx=>{
    const {items,all}=await outline(ctx,false);
    const matches=all.filter(c=>c.number===number);
    if(matches.length!==1)throw Error("Claim "+number+" is missing or duplicated. Run the check again.");
    const c=matches[0], target=claimRange(items,c);
    const query=phrase.trim().replace(/\s+/g," ").replace(/\^/g,"^^").slice(0,240);
    if(query) {
      const hits=target.search(query,{matchCase:false,matchWholeWord:false,matchWildcards:false});
      hits.load("items");
      await ctx.sync();
      if(hits.items.length) {
        hits.items[Math.min(occurrence,hits.items.length-1)].select("Select");
        await ctx.sync();
        return "Selected the phrase in claim "+number+".";
      }
    }
    items[c.start].getRange("Start").select("Select");
    await ctx.sync();
    return query?"Phrase unavailable in this revision view. Moved to claim "+number+".":"Moved to claim "+number+".";
  });
}
// Rewrite one claim's status label, e.g. "(Original)" to "(Currently Amended)".
// Track Changes is paused for the edit so the label never becomes a revision
// that a later conversion would turn into markup.
export function setStatus({number,from,to}) {
  return Word.run(async ctx=>{
    const {items,all}=await outline(ctx,false);
    const matches=all.filter(c=>c.number===number);
    if(matches.length!==1)throw Error("Claim "+number+" is missing or duplicated. Check the numbering first.");
    const hits=items[matches[0].start].search("("+from+")",{matchCase:false,matchWholeWord:false,matchWildcards:false});
    const doc=ctx.document;
    hits.load("items");doc.load("changeTrackingMode");
    await ctx.sync();
    if(!hits.items.length)throw Error("The status of claim "+number+" changed. Check it again.");
    const previous=doc.changeTrackingMode;
    if(previous!=="Off")doc.changeTrackingMode="Off";
    hits.items[0].insertText("("+to+")","Replace");
    if(previous!=="Off")doc.changeTrackingMode=previous;
    await ctx.sync();
    return "Claim "+number+" is now ("+to+").";
  });
}
// Replace one phrase inside one claim, e.g. "The apparatus" with "The system".
// The edit follows the document's Track Changes setting, so in an amendment it
// shows up as a tracked revision that the TC Converter turns into markup.
export function replaceInClaim({number,find,replace}) {
  return Word.run(async ctx=>{
    const {items,all}=await outline(ctx,false);
    const matches=all.filter(c=>c.number===number);
    if(matches.length!==1)throw Error("Claim "+number+" is missing or duplicated. Check the numbering first.");
    const query=find.trim().replace(/\s+/g," ").replace(/\^/g,"^^").slice(0,240);
    const hits=claimRange(items,matches[0]).search(query,{matchCase:false,matchWholeWord:false,matchWildcards:false});
    hits.load("items/text");
    await ctx.sync();
    if(!hits.items.length)throw Error("“"+find+"” is no longer in claim "+number+". Refresh and check again.");
    hits.items[0].insertText(replace,"Replace").select("Select");
    await ctx.sync();
    return "Claim "+number+": “"+find+"” is now “"+replace+"”.";
  });
}
