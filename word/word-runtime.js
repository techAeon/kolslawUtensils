(function () {
  "use strict";
  const core = window.KolslawCore;
  const settings = () => Office.context.document.settings;
  const styleKey = () => (Office.context.partitionKey || "word") + ":kolslaw:v2:deletionStyle";
  function style() {
    try {
      const saved = localStorage.getItem(styleKey());
      if (saved === "mixed" || saved === "strike") return saved;
    } catch (_) { /* Private or managed profile. */ }
    return settings().get("kolslaw_delStyle") === "strike" ? "strike" : "mixed";
  }
  function officeCall(call) {
    return new Promise((ok, fail) => call(r => {
      if (r.status === Office.AsyncResultStatus.Succeeded) ok(r.value);
      else fail(Error(r.error?.message || "Word could not complete this operation."));
    }));
  }
  async function saveStyle(value) {
    const next = value === "strike" ? "strike" : "mixed";
    try {
      localStorage.setItem(styleKey(),next);
      if (localStorage.getItem(styleKey())===next) return "Saved for this Word profile.";
    } catch (_) { /* Fall back to the original document setting below. */ }
    const bag = settings(), old = bag.get("kolslaw_delStyle");
    bag.set("kolslaw_delStyle",next);
    try {
      await officeCall(cb => bag.saveAsync(cb));
      if (style()!==next) throw Error("Word blocked the change to your saved preference.");
      return "Profile storage is unavailable. Saved for this document only.";
    } catch (e) {
      if (old == null) bag.remove("kolslaw_delStyle");
      else bag.set("kolslaw_delStyle",old);
      throw e;
    }
  }

  // Default headings for Push to new document, kept per Word profile.
  const headingDefaults = {updated:"Listing of the Claims", clean:"Allowed Claims"};
  const headingKey = mode => (Office.context.partitionKey || "word") + ":kolslaw:v2:heading:" + mode;
  function heading(mode) {
    try {
      const saved = localStorage.getItem(headingKey(mode));
      if (saved != null) return saved;
    } catch (_) { /* Private or managed profile. */ }
    return headingDefaults[mode] ?? "";
  }
  function saveHeading(mode, value) {
    if (!(mode in headingDefaults)) throw Error("Unknown heading.");
    try {
      localStorage.setItem(headingKey(mode), String(value).trim());
      return "Saved for this Word profile.";
    } catch (_) { throw Error("Word blocked saving this preference. Your profile storage is unavailable."); }
  }

  // The Office command runtime has a five-minute limit. Close and resolve before it,
  // even when displayDialogAsync never calls back or the window is left unattended.
  function promptWord(params, deadline, clipboardText) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return Promise.resolve(null);
    const url = new URL("dialog.html?v=240",document.baseURI);
    url.hash = new URLSearchParams(params).toString();
    return new Promise((resolve,reject) => {
      let dialog, settled = false;
      const timer = setTimeout(()=>finish(null), remaining);
      function close(handle) { try { handle?.close(); } catch (_) { /* Already closed. */ } }
      function finish(choice, error) {
        if (settled) return;
        settled=true;
        clearTimeout(timer);
        close(dialog);
        if (error) reject(error);
        else resolve(choice);
      }
      try {
        const width=Math.min(96,Math.ceil(51000/(globalThis.screen?.width || 1600)));
        const height=Math.min(96,Math.ceil((clipboardText ? 38000 : 25000)/(globalThis.screen?.height || 1080)));
        Office.context.ui.displayDialogAsync(url.href, {height,width,displayInIframe:true}, result=>{
          if (settled) { close(result.value); return; }
          if (result.status !== Office.AsyncResultStatus.Succeeded) {
            finish(null,Error("Word could not open the conversion dialog. Close any other add-in dialog and try again."));
            return;
          }
          dialog=result.value;
          try {
            dialog.addEventHandler(Office.EventType.DialogEventReceived,()=>finish(null));
            dialog.addEventHandler(Office.EventType.DialogMessageReceived,({origin,message})=>{
              if (settled || (origin && origin !== url.origin)) return;
              if (clipboardText && message==="ready" && Date.now()<deadline) {
                try { dialog.messageChild(clipboardText,{targetOrigin:url.origin}); }
                catch (_) { finish(null,Error("Word blocked clipboard access. Enable clipboard access or try Copy Markdown in Word for the web.")); }
                return;
              }
              const valid = params.scope && (message==="reverse" || message==="uspto");
              finish(valid && Date.now()<deadline ? message : null);
            });
          } catch (e) { finish(null,e); }
        });
      } catch (e) { finish(null,e); }
    });
  }
  async function copyMarkdown(deadline) {
    const {markdownInput}=await import("./claims.js?v=240");
    await copyText(markdownInput(await claimInput()),deadline);
  }
  async function copyText(text,deadline,title="") {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (_) { /* A hidden command window may lack clipboard permission. */ }
    if (!Office.context.requirements.isSetSupported("DialogApi","1.2"))
      throw Error("Word blocked clipboard access. Enable clipboard access or try Copy Markdown in Word for the web.");
    // Send claim text only to our own waiting window. Never put it in a URL.
    await promptWord(title?{copy:"1",title}:{copy:"1"},deadline,text);
  }

  // Claim status paragraph. The template is kept per Word profile.
  const templateKey = () => (Office.context.partitionKey || "word") + ":kolslaw:v2:statusTemplate";
  const STATUS_TAG = "kolslaw-claim-status", STATUS_PLACEHOLDER = "{{ClaimStatus}}";
  function statusTemplate(fallback) {
    try {
      const saved = localStorage.getItem(templateKey());
      if (saved != null && saved.trim()) return saved;
    } catch (_) { /* Private or managed profile. */ }
    return fallback;
  }
  function saveStatusTemplate(value) {
    try {
      if (value == null) localStorage.removeItem(templateKey());
      else localStorage.setItem(templateKey(), String(value));
      return value == null ? "Restored the default template." : "Saved for this Word profile.";
    } catch (_) { throw Error("Word blocked saving this preference. Your profile storage is unavailable."); }
  }
  // Fill every tagged content control and turn each {{ClaimStatus}} into one, so
  // running the command again updates the same paragraph. Tracking is paused.
  function fillClaimStatus(html) {
    return Word.run(async ctx => {
      const doc = ctx.document, controls = doc.body.contentControls.getByTag(STATUS_TAG);
      const hits = doc.body.search(STATUS_PLACEHOLDER, {matchCase:false,matchWildcards:false});
      controls.load("items"); hits.load("items"); doc.load("changeTrackingMode");
      await ctx.sync();
      const count = controls.items.length + hits.items.length;
      if (!count) return 0;
      const previous = doc.changeTrackingMode;
      if (previous !== "Off") doc.changeTrackingMode = "Off";
      for (const hit of hits.items) {
        const cc = hit.insertContentControl();
        cc.tag = STATUS_TAG; cc.title = "Claim status";
        controls.items.push(cc);
      }
      for (const cc of controls.items) cc.insertHtml(html, "Replace");
      if (previous !== "Off") doc.changeTrackingMode = previous;
      await ctx.sync();
      return count;
    });
  }
  async function claimStatus(deadline) {
    const [{rows,collect},cs,{checkStatuses}] = await Promise.all([
      import("./claims.js?v=240"),import("./claim-status.js?v=240"),import("./statuses.js?v=240")]);
    const all = collect(rows(await claimInput(true),true),{review:true});
    if (!all.length) throw Error("No numbered claims were found under a claims heading.");
    const markdown = cs.render(statusTemplate(cs.DEFAULT_TEMPLATE), all);
    if (!markdown) throw Error("The claim status template produced no text. Check it in Settings.");
    const issues = checkStatuses(all).length;
    const warn = issues ? " Check Statuses found "+issues+(issues===1?" issue":" issues")+", so check the paragraph." : "";
    const filled = await fillClaimStatus(cs.toHtml(markdown));
    if (filled) return notice("Filled the claim status paragraph in "+(filled===1?"1 place.":filled+" places.")+warn, deadline, "Claim Status");
    await copyText(cs.toPlain(markdown), deadline, "Claim Status");
    if (warn) await notice("Copied the claim status paragraph."+warn, deadline, "Claim Status");
  }
  async function statusReport() {
    const [{rows,collect},{statusReport:report}]=await Promise.all([import("./claims.js?v=240"),import("./statuses.js?v=240")]);
    return report(collect(rows(await claimInput(true),true),{review:true}));
  }
  function notice(message,deadline,title="") { return promptWord(title?{notice:message,title}:{notice:message},deadline); }
  function direction(model, requested) {
    if (model.issues.size) throw Error("The target includes " + [...model.issues].join(" and ") + ". Select a claim without those revisions.");
    if (requested === "auto" && model.hasTracked && model.hasMarkup) return "ask";
    if (!model.hasTracked && !model.hasMarkup) throw Error("No tracked changes or USPTO markup were found.");
    if (requested === "auto") requested = model.hasTracked ? "uspto" : "reverse";
    const mode = requested === "uspto" ? style() : requested;
    if (!["mixed","strike","reverse"].includes(mode)) throw Error("Unknown conversion direction.");
    if (mode === "reverse" && !model.hasMarkup) throw Error("These changes are already tracked.");
    if (mode !== "reverse" && !model.hasTracked) throw Error("These changes already use USPTO markup.");
    return mode;
  }
  async function chooseDirection(model,requested,scope,deadline=Date.now()+180000) {
    const mode=direction(model,requested);
    if (mode!=="ask") return mode;
    const choice=await promptWord({scope},deadline);
    return choice ? direction(model,choice) : null;
  }
  async function replace(context, target, xml, previous) {
    const doc = context.document;
    if (previous === "Off") {
      target.insertOoxml(xml, "Replace");
      await context.sync();
      return;
    }
    try {
      doc.changeTrackingMode = "Off";
      doc.load("changeTrackingMode");
      await context.sync();
      if (doc.changeTrackingMode !== "Off") throw Error("Word kept Track Changes on. Conversion stopped.");
      target.insertOoxml(xml, "Replace");
      doc.changeTrackingMode = previous;
      doc.load("changeTrackingMode");
      await context.sync();
      if (doc.changeTrackingMode !== previous) throw Error("Word could not confirm the original tracking mode.");
    } catch (error) {
      try {
        doc.load("changeTrackingMode");
        await context.sync();
        if (doc.changeTrackingMode !== previous) {
          doc.changeTrackingMode = previous;
          doc.load("changeTrackingMode");
          await context.sync();
          if (doc.changeTrackingMode !== previous) throw Error();
        }
      } catch (_) { throw Error("Check Review > Track Changes. Word could not restore your previous tracking mode."); }
      throw error;
    }
  }
  // Word regenerates IDs, proofing marks and run boundaries between reads.
  // Compare paragraph text and the source/type of each change. Keep the latest
  // XML for conversion so comments and formatting added in the meantime survive.
  function editSpans(paragraph) {
    const spans=[];
    for (const r of paragraph.runs) {
      if (!r.text) continue;
      const kind=r.wrapper ? "tc:"+r.wrapper.type : r.markup ? "mark:"+r.markup : "text";
      const prev=spans[spans.length-1];
      if (prev && prev[0]===kind) prev[1]+=r.text;
      else spans.push([kind,r.text]);
    }
    return JSON.stringify(spans);
  }
  function sameContent(a,b) {
    return a.hasTracked===b.hasTracked && a.hasMarkup===b.hasMarkup &&
      a.paragraphs.length===b.paragraphs.length &&
      a.paragraphs.every((p,i)=>editSpans(p)===editSpans(b.paragraphs[i]));
  }
  async function convert(requested, deadline=Date.now()+180000) {
    const perform = () => Word.run(async context => {
      const doc = context.document, selected = doc.getSelection();
      selected.load("isEmpty");
      doc.load("changeTrackingMode");
      await context.sync();
      const whole = selected.isEmpty;
      const target = whole ? doc.body : selected;
      const result = target.getOoxml();
      await context.sync();
      let model = core.inspect(result.value);
      const asks = requested==="auto" && model.hasTracked && model.hasMarkup;
      const mode = await chooseDirection(model, requested, whole?"body":"selection", deadline);
      if (!mode) return;
      if (asks) {
        // Office dialogs are modeless. Re-read the same range before any write.
        const current = doc.getSelection();
        current.load("isEmpty");
        const relation = whole ? null : current.compareLocationWith(selected);
        const fresh = target.getOoxml();
        doc.load("changeTrackingMode");
        await context.sync();
        const latest = core.inspect(fresh.value);
        if (current.isEmpty!==whole || (relation && relation.value!=="Equal"))
          throw Error("The selection moved. Select the original passage and try again.");
        if (!sameContent(model,latest))
          throw Error("The text or revisions changed while the prompt was open. Check the latest edits and try again.");
        model=latest;
      }
      await replace(context,target,core.convert(model,mode),doc.changeTrackingMode);
    });
    return withWriteLock(perform);
  }
  async function applyProposal(prepare) {
    return withWriteLock(()=>Word.run(async ctx=>{
      ctx.document.load("changeTrackingMode");
      const {target,xml}=await prepare(ctx);
      await replace(ctx,target,xml,ctx.document.changeTrackingMode);
    }));
  }
  function withWriteLock(perform) {
    if (!globalThis.navigator?.locks) return perform();
    return navigator.locks.request("kolslaw-v2-write", {ifAvailable:true}, lock => {
      if (!lock) throw Error("Another Kolslaw conversion is running. Wait for it to finish.");
      return perform();
    });
  }
  // Word can add blank boundary paragraphs to range OOXML or omit them from
  // ParagraphCollection. Anchor list labels to content, never to a shifted index.
  function listLabels(model, paragraphs) {
    const rows=model.paragraphs, result=rows.map(()=>"");
    const normalize=s=>s.replace(/[\u200b\u00ad]/g,"").replace(/\s+/g," ").trim();
    const items=[];
    for (const {paragraph,item,relation} of paragraphs) {
      // A selection ending at the start of the next claim can include that
      // paragraph in Word's collection without including its text in OOXML.
      if (relation && ["Before","After","AdjacentBefore","AdjacentAfter"].includes(relation.value)) continue;
      if (item.level!==0) continue;
      const label=item.listString.trim();
      let text=normalize(paragraph.text);
      if (label && text.startsWith(label+" ")) text=normalize(text.slice(label.length));
      if (text) items.push({label,text});
    }
    const candidates=rows.map((p,i)=>{
      const texts=new Set();
      // Word's visible text depends on the revision view. Form these variants
      // from runs, so literal USPTO brackets stay part of the text.
      for (const skip of ["del","ins",null]) {
        const value=normalize(p.runs.filter(r=>!skip || r.wrapper?.type!==skip).map(r=>r.text).join(""));
        if (value) texts.add(value);
      }
      if (p.runs.some(r=>r.markup || r.segments)) {
        const cleaned=normalize(core.segments(p).filter(s=>s.type!=="del").map(s=>s.text).join(""));
        if(cleaned)texts.add(cleaned);
      }
      return {i,texts,top:p.listLevel===0};
    });
    const indexes=candidates.filter(c=>c.top && c.texts.size);
    // Prefer explicit list properties. Style-based numbering may omit numPr.
    if (indexes.length===items.length && items.every((item,i)=>indexes[i].texts.has(item.text))) {
      items.forEach((item,i)=>result[indexes[i].i]=item.label);
      return result;
    }
    // Require a unique ordered match. A partially selected first or last line
    // can contain less text than the corresponding full Word paragraph.
    const filled=candidates.filter(c=>c.texts.size);
    const matches=(c,item)=>c.texts.has(item.text) || (c.top &&
      [...c.texts].some(t=>(c===filled[0] && item.text.endsWith(t)) ||
        (c===filled[filled.length-1] && item.text.startsWith(t))));
    function align(step) {
      let at=step===1?0:filled.length-1;
      const mapped=[];
      for(let j=step===1?0:items.length-1;j>=0 && j<items.length;j+=step) {
        while(filled[at] && !matches(filled[at],items[j])) at+=step;
        if(!filled[at]) return null;
        mapped[j]=filled[at].i;
        at+=step;
      }
      return mapped;
    }
    const first=align(1), last=align(-1), matched=new Set(first);
    if(!first || !last || first.some((n,i)=>n!==last[i]) || indexes.some(c=>!matched.has(c.i)))
      throw Error("Word could not match each list number to a unique paragraph. Select the complete claim paragraphs, including the first and last claim numbers.");
    first.forEach((n,i)=>result[n]=items[i].label);
    return result;
  }
  function claimInput(full=false) {
    return Word.run(ctx=>readInput(ctx,full));
  }
  async function readInput(ctx,full=false) {
      const selection = ctx.document.getSelection();
      selection.load("isEmpty");
      await ctx.sync();
      const source = full || selection.isEmpty ? ctx.document.body : selection;
      const xml = source.getOoxml(), paras = source.paragraphs;
      paras.load("items/isListItem,items/text");
      await ctx.sync();
      const model = core.inspect(xml.value);
      if (model.issues.size) throw Error("Select claim text without " + [...model.issues].join(" or ") + ".");
      const numbered = [];
      for (const [i,paragraph] of paras.items.entries()) {
        if (!paragraph.isListItem) continue;
        const item=paragraph.listItem;
        item.load("listString,level");
        const boundary=!full && !selection.isEmpty && (i===0 || i===paras.items.length-1);
        const relation=boundary ? paragraph.getRange("Content").compareLocationWith(selection) : null;
        numbered.push({paragraph,item,relation});
      }
      if (numbered.length) await ctx.sync();
      return {model,labels:listLabels(model,numbered),selected:!full && !selection.isEmpty};
  }
  async function openBytes(bytes) {
    let binary = "";
    for (let i=0; i<bytes.length; i+=16384) binary += String.fromCharCode(...bytes.subarray(i,i+16384));
    const data = btoa(binary);
    await Word.run(async ctx => { ctx.application.createDocument(data).open(); await ctx.sync(); });
  }
  async function documentBytes() {
    const file = await officeCall(cb => Office.context.document.getFileAsync(Office.FileType.Compressed,{sliceSize:65536},cb));
    let bytes;
    try {
      bytes = new Uint8Array(file.size);
      let offset=0;
      for(let i=0; i<file.sliceCount; i++) {
        const part = await officeCall(cb => file.getSliceAsync(i,cb));
        bytes.set(part.data,offset); offset+=part.data.length;
      }
      if(offset!==file.size) throw Error("Word returned an incomplete copy.");
    } finally { await officeCall(cb => file.closeAsync(cb)); }
    return bytes;
  }
  // Snippet Inserter. content is {kind:"docx", base64} | {kind:"ooxml", ooxml} | {kind:"html", html}.
  // Inserts at the selection (replacing it), keeps the snippet's formatting, then fills each
  // {{Variable}} inside the inserted text only. Word's search finds a variable even when
  // the .docx split it across formatting runs. Track Changes is left as the user set it.
  async function insertSnippet(content, values = {}) {
    return Word.run(async ctx => {
      const at = ctx.document.getSelection();
      let range;
      if (content.kind === "docx") range = at.insertFileFromBase64(content.base64, "Replace");
      else if (content.kind === "ooxml") range = at.insertOoxml(content.ooxml, "Replace");
      else range = at.insertHtml(content.html, "Replace");
      // Both "{{Name}}" and "{{ Name }}" count as the variable.
      const searches = Object.entries(values).filter(([, v]) => v !== "").flatMap(([name, value]) =>
        ["{{" + name + "}}", "{{ " + name + " }}"].map(text => {
          const hits = range.search(text, {matchCase: false, matchWildcards: false});
          hits.load("items");
          return {hits, value};
        }));
      await ctx.sync();
      let filled = 0;
      for (const {hits, value} of searches) for (const hit of hits.items) { hit.insertText(value, "Replace"); filled++; }
      range.getRange("End").select();
      await ctx.sync();
      return filled;
    });
  }
  // The selection as a snippet: its OOXML keeps formatting; its text gives the preview.
  async function selectionSnippet() {
    return Word.run(async ctx => {
      const sel = ctx.document.getSelection();
      sel.load("isEmpty,text");
      const ooxml = sel.getOoxml();
      await ctx.sync();
      if (sel.isEmpty || !sel.text.trim()) throw Error("Select the text you want to save as a snippet first.");
      return {ooxml: ooxml.value, text: sel.text};
    });
  }
  window.KolslawWord = {style, heading, saveHeading, statusTemplate, saveStatusTemplate, claimStatus, statusReport, saveStyle, listLabels, applyProposal, copyMarkdown, convert, direction, chooseDirection, notice, claimInput, readInput, openBytes, documentBytes, insertSnippet, selectionSnippet};
})();
