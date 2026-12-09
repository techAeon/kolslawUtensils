const test=require("node:test");
const assert=require("node:assert/strict");
const dir="../word/";
const modules=Promise.all(["claims","review","navigation"].map(f=>import(dir+f+".js?v=240")));
const row=(text,...edits)=>({parts:[{text,type:""},...edits],label:""});
const added=text=>({type:"ins",text}), deleted=text=>({type:"del",text});
test("Status review finds omissions, unrecognized labels and markup mismatches",async()=>{
  const [claims,review]=await modules;
  const set=claims.collect([row("1. (Original) A ",added("toy.")),row("2. A book."),
    row("3. (Currently amended) A car."),row("4. (Allowed) A switch."),row("5. (Cancelled)"),
    row("6. (New) A gate."),row("7. (Previously presented) An arm."),row("8. (Not entered)"),
    row("9. (Withdrawn – currently amended) An ",added("arm.")),row("10. (Canceled) A lamp."),
    row("11. (Presently amended) A ",deleted("car"),added("bus")),row("12. (Newly added) A pane.")],{review:true});
  assert.deepEqual(review.statuses(set).map(f=>f.number),[1,2,3,4,10]);
});
test("Grouped cancellations, missing numbers, invalid chains and cumulative parents",async()=>{
  const [claims,review]=await modules;
  const set=claims.collect(["1. (Original) A box.","2–3. (Canceled)","4. The box of claim 3.",
    "5. The box of claim 1.","6. The box of either of claims 1 or 5.","7. The box of claim 6.",
    "9. The box of claim 1 or claim 7.","10. The box of claims 1 and 5.",
    "11. The box of claim 8.","12. The box of claim 13.","13. The box of any one of claims 1, 4, and 5.",
    "14. The box of any of claims 5–7."].map(t=>row(t)),{review:true});
  const f=review.dependencies(set);
  assert.deepEqual(f.map(x=>[x.number,x.title]),[[4,"Inactive parent"],[9,"Numbering gap"],[9,"Multiple-dependent chain"],
    [10,"Check alternative wording"],[11,"Parent not found"],[12,"Forward or self-reference"],[14,"Multiple-dependent chain"]]);
  const all=[];function visit(c){all.push(c.number);c.children.forEach(visit);}
  review.tree(set).forEach(visit);
  assert.deepEqual(all.sort((a,b)=>a-b),set.map(c=>c.number));
  assert.equal(review.tree(set).find(c=>c.number===2).status,"Canceled");
});
test("Repeated and out-of-order numbers are reviewable but stop document generation",async()=>{
  const [claims,review]=await modules;
  const lines=["1. A box.","2. A box.","2. A box.","1. A box."].map(t=>row(t));
  assert.throws(()=>claims.collect(lines),/repeats/);
  assert.equal(review.dependencies(claims.collect(lines,{review:true})).length,2);
});
test("Find the actual phrase, inherit terms from parents and respect introduction order",async()=>{
  const [claims,review]=await modules;
  const set=claims.collect(["1. A device comprising a controller configured to close a gate.",
    "2. The device of claim 1, wherein the controller is coupled to the sensor.",
    "3. A system comprising the cable and a cable."].map(t=>row(t)));
  assert.deepEqual(review.basis(set).map(f=>[f.number,f.phrase]),[[2,"the sensor"],[3,"the cable"]]);
});
test("Copy Markdown preserves numbering and all edits, excludes nonclaim text, and honors selection",async()=>{
  const [claims]=await modules;
  global.window={KolslawCore:{segments:p=>p.parts}};
  const paragraphs=[row("Amendments to the Claims"),row("Introduction"),row("(Currently Amended) A ",deleted("sensor"),added("detector.")),
    row("(Cancelled)"),row("Remarks"),row("Confidential instructions")];
  const input={model:{paragraphs},labels:["","","1.","2.","",""],selected:false};
  assert.equal(claims.markdownInput(input),"1. (Currently Amended) A ~~sensor~~**detector.**\n\n2. (Cancelled)");
  assert.equal(claims.markdownInput({model:{paragraphs:[row("of claim ",deleted("4"),added("1"))]},labels:[""],selected:true}),"of claim ~~4~~**1**");
});
test("Live count, continuation preview and jumps stay inside the intended claim",async()=>{
  const [,,nav]=await modules;
  const hits=[], bounds=[];
  const data=["Claims","A system comprising the sensor.","The system of claim 1,","wherein the sensor is remote.","(Cancelled)"];
  const list=["","1.","2.","","3."];
  function range(i){
    const r={i,end:i,expandTo(other){this.end=other.i;return this;},
      search(q){bounds.push([i,this.end,q]);return {load(){},items:[{select(){hits.push("phrase");}}]};},
      getOoxml(){return {value:data.slice(i,this.end+1)};},select(){hits.push(i);},
      compareLocationWith(){return {value:"Before"};}};
    return r;
  }
  const items=data.map((text,i)=>({text,uniqueLocalId:String(i),isListItem:!!list[i],
    listItem:{load(){},level:0,listString:list[i]},getRange:()=>range(i)}));
  const sel={load(){},isEmpty:true,paragraphs:{items:[items[3]],load(){}},getRange:()=>range(3)};
  global.Office={context:{requirements:{isSetSupported:()=>true}}};
  global.Word={run:fn=>fn({sync:async()=>{},document:{getSelection:()=>sel,body:{paragraphs:{items,load(){}}}}})};
  global.window={KolslawCore:{inspect:lines=>({paragraphs:lines.map(t=>row(t,deleted(" XXX"))),issues:new Set()}),segments:p=>p.parts}};
  const info=await nav.readScope(true);
  assert.equal(info.number,2);
  assert.deepEqual(info.numbers,[1,2,3]);
  assert.equal(info.preview,"The system of claim 1,\nwherein the sensor is remote.");
  sel.isEmpty=false;sel.paragraphs.items=items.slice(1,4);
  assert.deepEqual((await nav.readScope()).numbers,[1,2]);
  sel.paragraphs.items=[items[1],items[4]];
  assert.deepEqual((await nav.readScope()).numbers,[1,3]);
  await nav.jump(2,"the sensor");
  assert.deepEqual(bounds,[[2,3,"the sensor"]]);assert.deepEqual(hits,["phrase"]);
  await nav.jump(3);assert.deepEqual(hits,["phrase",4]);
});
test("Amender previews alternatives, excludes canceled parents, respects scope, and validates before apply",async()=>{
  const a=await import(dir+"amendments.js?v=240");
  global.window={KolslawCore:{segments:p=>p.runs}};
  function source(change="valve") {
    const data=["1. (Original) A "+change+".","2. (Cancelled)","3. (Original) The valve of claim 1.",
      "4. (Original) The valve of claims 1 or 3, wherein a stem rotates.",
      "5. (Previously Presented) The valve of any one of the preceding claims, wherein a spring biases a stem.",
      "6. (New) The valve of claims 1 or 3."];
    return {labels:[],model:{paragraphs:data.map(text=>({runs:[{text,simple:true,type:""}]}))}};
  }
  const plan=a.plan(source());
  assert.deepEqual(plan.proposals.map(p=>p.number),[4,5]);
  assert.deepEqual(plan.proposals[1].parents,[1,3,4]);
  assert.equal(plan.skipped.length,1);
  plan.proposals[0].parent=3;plan.proposals[1].enabled=false;
  assert.match(a.summary(plan.proposals),/~~claims 1 or 3~~\*\*claim 3\*\*/);
  assert.equal(a.validate(plan,source()).length,1);
  assert.throws(()=>a.validate(plan,source("gate")),/changed/);
  assert.deepEqual(a.plan(source(),new Set([5])).proposals.map(p=>p.number),[5]);
  plan.proposals[0].parent=2;
  assert.throws(()=>a.validate(plan,source()),/changed/);
});
test("References to the claims are excluded without suppressing real antecedent checks",async()=>{
  const [claims,review]=await modules;
  const set=claims.collect(["1. A device comprising a controller.",
    "2. The device of any one of the preceding claims, wherein the sensor is remote.",
    "3. The device of the claims, wherein the connector is sealed."].map(t=>row(t)));
  assert.deepEqual(review.basis(set).map(f=>f.phrase),["the sensor","the connector"]);
});
test("A single inactive parent needs an explicit choice earlier than that parent",async()=>{
  const a=await import(dir+"amendments.js?v=240");
  global.window={KolslawCore:{segments:p=>p.runs}};
  const data=["1. (Original) A valve.","2. (Original) The valve of claim 1.",
    "3. (Cancelled)","4. (Original) The valve of claim 1.","5. (Original) The valve of claim 3, wherein a stem rotates.",
    "6. (Not entered)","7. (Original) The valve of claim 6, wherein a stem rotates."];
  const input={labels:[],model:{paragraphs:data.map(text=>({runs:[{text,simple:true,type:""}]}))}};
  const plan=a.plan(input,new Set([5]));
  const [p]=plan.proposals;
  assert.equal(p.number,5);
  assert.deepEqual(p.parents,[1,2]);
  assert.equal(p.parent,null);
  assert.equal(a.ready(p),false);
  assert.throws(()=>a.validate(plan,input));
  p.parent=4;assert.throws(()=>a.validate(plan,input));
  p.parent=2;assert.equal(a.validate(plan,input)[0].parent,2);
  assert.match(a.summary(plan.proposals),/~~claim 3~~\*\*claim 2\*\*/);
  assert.deepEqual(a.plan(input,new Set([7])).proposals[0].parents,[1,2,4,5]);
});
test("Grammar flags medium preambles, leaves qualified terms and incidental mentions alone",async()=>{
  const [claims,review]=await modules;
  const a=await import(dir+"amendments.js?v=240");
  global.window={KolslawCore:{segments:p=>p.runs}};
  const data=["1. (Original) A computer-readable storage medium storing instructions.",
    "2. (Original) A non-transitory machine readable medium storing instructions.",
    "3. (Original) A system comprising a storage medium.",
    "4. (Original) A computer program product implementing a method.",
    "5. (Original) A method of using the the sensor with a optical fiber",
    "6. (Original) A non‑transitory computer-readable medium."];
  const input={labels:[],model:{paragraphs:data.map(text=>({runs:[{text,simple:true,type:""}]}))}};
  const set=claims.collect(claims.rows(input));
  const results=review.grammar(set);
  assert.deepEqual(results.filter(x=>x.amendable).map(x=>x.number),[1,4]);
  assert.deepEqual(results.filter(x=>x.number===5).map(x=>x.title),["Repeated word","Check the article","Check ending"]);
  const plan=a.plan(input,new Set([1]),"grammar");
  assert.equal(a.validate(plan,input)[0].number,1);
  assert.match(a.summary(plan.proposals),/A \*\*non-transitory\*\* computer-readable storage medium/);
  assert.equal(a.plan(input).proposals.length,0);
});
test("Review and preview use identical nonadjacent selections, including a pinned override",async()=>{
  const [,,nav]=await modules;
  const all=[4,5,6,7,8].map(number=>({number,text:"Claim "+number}));
  const snap={selected:true,numbers:[7],number:5,all};
  const single=nav.reviewScope(snap);
  assert.deepEqual(single.preview,single.set);
  assert.deepEqual(single.preview.map(c=>c.number),[7]);
  const picked=nav.reviewScope(snap,new Set([5,7]));
  assert.equal(picked.label,"Claims 5, 7");
  assert.deepEqual(picked.preview,picked.set);
  assert.deepEqual(picked.set.map(c=>c.number),[5,7]);
  const clear=nav.reviewScope({...snap,selected:false});
  assert.equal(clear.set.length,5);assert.equal(clear.preview[0].number,5);
});
