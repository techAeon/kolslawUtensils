// Run with node --test tests/word-conversion.test.cjs. No Word installation needed.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const base = path.join(__dirname, "../word");
const next = () => new Promise(resolve=>setImmediate(resolve));

function host({tracked=true,markup=true,empty=false}={}) {
  const commands={}, dialogs=[], writes=[], timers=new Map(), profile=new Map(), docSettings=new Map();
  let selectedText="initial", relation="Equal", completions=0, reads=0;
  let revision="del", split=false, metadata="first";
  const convertedFrom=[];
  const range = {
    load(){}, isEmpty:empty, compareLocationWith(){return {value:relation};},
    getOoxml(){reads++;return {value:{text:selectedText,metadata,revision,split}};},
    insertOoxml(xml,method){writes.push([xml,method,doc.changeTrackingMode]);}
  };
  const doc = {load(){},changeTrackingMode:"TrackMineOnly",body:range,getSelection:()=>range};
  const context = {
    window:{KolslawCore:{
      inspect:input=>({
        body:input.metadata+"|"+input.text+"|"+input.revision,
        issues:new Set(),hasTracked:tracked,hasMarkup:markup,
        paragraphs:[{runs:[
          ...(input.split?[{text:input.text.slice(0,3)},{text:input.text.slice(3)}]:[{text:input.text}]),
          {text:"word",wrapper:{type:input.revision}},{text:"change",markup:"ins"}
        ]}]
      }),
      convert:(model,mode)=>{convertedFrom.push(model.body);return mode;}
    }},
    document:{baseURI:"https://word.test/assets/word-addin/v2/"},
    URL, URLSearchParams, console, XMLSerializer:class{serializeToString(s){return s;}},
    localStorage:{getItem:k=>profile.get(k),setItem:(k,v)=>profile.set(k,v)},
    setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);},
    Word:{run:fn=>fn({document:doc,sync:async()=>{}})},
    Office:{
      onReady(){},actions:{associate:(name,fn)=>commands[name]=fn},
      EventType:{DialogEventReceived:"closed",DialogMessageReceived:"message"},
      AsyncResultStatus:{Succeeded:"ok"},
      context:{document:{settings:{get:k=>docSettings.get(k),set:(k,v)=>docSettings.set(k,v),
        saveAsync:cb=>cb({status:"ok"})}},ui:{
          displayDialogAsync(url,options,callback){
            const d={url,closedCount:0,close(){this.closedCount++;},
              addEventHandler(type,fn){this[type]=fn;},
              answer(message,origin="https://word.test"){this.message({message,origin});}};
            dialogs.push(d);callback({status:"ok",value:d});
          }
        }}
    }
  };
  vm.createContext(context);
  for(const file of ["word-runtime.js","commands.js"])
    vm.runInContext(fs.readFileSync(path.join(base,file),"utf8"),context);
  return {context,doc,range,dialogs,writes,timers,convertedFrom,reads:()=>reads,
    changeMetadata(){metadata="fresh";split=true;},changeRevision(){revision="ins";},word:context.window.KolslawWord,
    run:(name="smartToggle")=>commands[name]({completed(){completions++;}}),
    changeText(){selectedText="edited";},moveSelection(){relation="After";},
    done(){assert.equal(completions,1);assert.equal(timers.size,0);assert.equal(doc.changeTrackingMode,"TrackMineOnly");}};
}
for(const [answer,mode] of [["uspto","mixed"],["reverse","reverse"],["cancel",null],["close",null],["timeout",null]]) {
  test("Mixed selection — "+answer,async()=>{
    const h=host(), job=h.run(); await next();
    const d=h.dialogs[0];assert.match(d.url,/#scope=selection$/);
    d.answer("reverse","https://unrelated.test");
    assert.equal(d.closedCount,0);
    if(answer==="timeout") {
      const [[fire,ms]]=[...h.timers];assert.ok(ms>0 && ms<=180000);fire();
    } else if(answer==="close") d.closed();
    else d.answer(answer);
    d.answer("uspto");d.closed();
    await job;h.done();
    assert.equal(d.closedCount,1);
    assert.deepEqual(h.writes,mode?[[mode,"Replace","Off"]]:[]);
  });
}
test("Single format stays automatic and manual choices skip the dialog",async()=>{
  for(const [options,name,mode] of [[{markup:false},"smartToggle","mixed"],
    [{tracked:false},"smartToggle","reverse"],[{},"toTrackedChanges","reverse"],[{},"toUspto","mixed"]]){
    const h=host(options);await h.run(name);h.done();
    assert.equal(h.dialogs.length,0);assert.equal(h.writes[0][0],mode);
  }
});
test("Settings apply to automatic, manual and mixed conversion, including managed profiles",async()=>{
  for(const [options,name] of [[{markup:false},"smartToggle"],[{},"smartToggle"],[{},"toUspto"]]){
    for (const blocked of [true,false]) {
      const h=host(options);
      if (blocked) delete h.context.localStorage;
      await h.word.saveStyle("strike");assert.equal(h.word.style(),"strike");
      const job=h.run(name);await next();h.dialogs[0]?.answer("uspto");await job;h.done();
      assert.equal(h.writes[0][0],"strike");
    }
  }
});
test("Stale text or a new selection cancels the write",async()=>{
  for(const action of ["moveSelection","changeText","changeRevision"]){
    const h=host(),job=h.run();await next();h[action]();h.dialogs[0].answer("uspto");await next();
    assert.match(h.dialogs[1].url,/notice=/);h.dialogs[1].closed();await job;h.done();
    assert.equal(h.writes.length,0);
  }
});
test("An unanswered error notice or unresponsive dialog API cannot hold the command",async()=>{
  for(const stalled of [true,false]){
    const h=host({tracked:false,markup:false});
    let callback;
    if(stalled) h.context.Office.context.ui.displayDialogAsync=(url,options,cb)=>{callback=cb;};
    const job=h.run();await next();const [[fire,delay]]=[...h.timers];assert.ok(delay<=180000);
    fire();await job;h.done();assert.equal(h.writes.length,0);
    let lateClosed=false;
    if(stalled){ callback({status:"ok",value:{close(){lateClosed=true;}}});assert.ok(lateClosed); }
  }
});
test("Align actual labels across blank paragraphs, indents, duplicate cancellations and partial lists",async()=>{
  const h=host({empty:true});
  const p=(s,n)=>({isListItem:!!n,text:s,listItem:{level:0,listString:n+".",load(){}}});
  const items=[p("Heading"),p("First",5),p("continuation"),p("(Cancelled)",6),p("(Cancelled)",7),p("Last",8)];
  h.range.paragraphs={items,load(){}};
  const paragraphs=["Heading","First","","continuation","(Cancelled)","(Cancelled)","Last",""].map((text,i)=>({
    listLevel:[1,4,5,6].includes(i)?0:null,runs:[{text}]}));
  h.context.window.KolslawCore.inspect=()=>({issues:new Set(),paragraphs});
  assert.deepEqual(Array.from((await h.word.claimInput()).labels),["","5.","","","6.","7.","8.",""]);
  for(const p of paragraphs)p.listLevel=null;
  assert.deepEqual(Array.from((await h.word.claimInput()).labels),["","5.","","","6.","7.","8.",""]);
  items.splice(3,1);
  await assert.rejects(h.word.claimInput(),/unique paragraph/);
});
test("A selection ending at the next claim skips the adjacent list item",async()=>{
  const h=host();
  const item=(text,n,location)=>({isListItem:true,text,listItem:{level:0,listString:n+".",load(){}},
    getRange(){return {compareLocationWith:()=>({value:location})};}});
  h.range.paragraphs={items:[item("First",5,"Inside"),item("Next",6,"AdjacentAfter")],load(){}};
  h.context.window.KolslawCore.inspect=()=>({issues:new Set(),paragraphs:[
    {listLevel:0,runs:[{text:"First"}]},{listLevel:null,runs:[]}]});
  assert.deepEqual(Array.from((await h.word.claimInput()).labels),["5.",""]);
});

for (const empty of [true,false]) for (const [choice,mode] of [["uspto","mixed"],["reverse","reverse"]]) {
  test("Ignore regenerated Word metadata and run splits for "+(empty?"body":"selection")+" to "+choice,async()=>{
    const h=host({empty}), job=h.run();await next();
    h.changeMetadata();
    h.dialogs[0].answer(choice);await next();
    h.dialogs[1]?.closed();await job;h.done();
    assert.equal(h.dialogs.length,1,"The same edits must not produce a stale-range notice");
    assert.equal(h.reads(),2);
    assert.deepEqual(h.convertedFrom,["fresh|initial|del"]);
    assert.deepEqual(h.writes,[[mode,"Replace","Off"]]);
  });
}
test("The ribbon has two directions, a Markdown command and no obsolete controls",()=>{
  const manifest=fs.readFileSync(path.join(base,"../site/manifest.template.xml"),"utf8");
  const items=manifest.match(/<Items>([\s\S]*?)<\/Items>/)[1];
  const labels=new Map([...manifest.matchAll(/<bt:String id="([^"]+)"\s+DefaultValue="([^"]+)"/g)].map(m=>[m[1],m[2]]));
  assert.deepEqual([...items.matchAll(/<Label resid="([^"]+)"/g)].map(m=>labels.get(m[1])),["→ Tracked Changes","→ USPTO"]);
  assert.deepEqual([...items.matchAll(/<FunctionName>([^<]+)/g)].map(m=>m[1]),["toTrackedChanges","toUspto"]);
  const tools=fs.readFileSync(path.join(base,"tools.html"),"utf8");
  assert.doesNotMatch(manifest,/SettingsV2/);
  assert.match(manifest,/<FunctionName>copyMarkdown<\/FunctionName>/);
  assert.doesNotMatch(tools,/data-op="markdown"|>Copy Markdown</);
  assert.match(tools,/id="tab-summary" role="tab" aria-selected="true"/);
  assert.match(tools,/id="tab-grammar"/);
  assert.doesNotMatch(tools,/convert-copy|response shell|Shells|Office Action/i);
  assert.match(tools,/Multiple to Single Dependency Amender/);
});
