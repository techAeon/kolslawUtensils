// Runs in Patent Center. It reads file names, their descriptions and headings, and adds one small
// button to the page. It never fills in, clicks or submits anything, and never opens a file.
// USPTO does not publish the page's structure, so this looks for text that is a file name, not for classes.
(() => {
  const FILE = /^\s*([^\\/:*?"<>|\n]*[\p{L}\p{N})\]][^\\/:*?"<>|\n]{0,3}\.(?:pdf|docx|doc|txt|xml|zip|st25|jpe?g|png|tiff?|stl|step))\s*(?:\([^)]*\))?\s*$/iu;
  // The new-submission names in the USPTO user guide. One of them on the page says what is being filed;
  // several mean the user is still looking at the menu.
  const KINDS = [
    [/\butility\W{0,3}non-?\s?provisional\b/i, "Utility Nonprovisional"], [/\butility\W{0,3}provisional\b/i, "Utility Provisional"],
    [/\bdesign\W{0,3}non-?\s?provisional\b/i, "Design Nonprovisional"], [/\bnational stage under\b/i, "National Stage under 35 USC 371"],
    [/\binternational pct application\b/i, "International PCT Application"],
  ];
  const FILING = /^(upload documents|application data( sheet)?|calculate fees|review (and|&) submit|confirm (and|&) submit|new submissions?)$/i;
  const clean = s => (s || "").replace(/\s+/g, " ").trim();
  const shown = el => el.checkVisibility ? el.checkVisibility({visibilityProperty: true}) : !!el.offsetParent;
  const host = document.createElement("div");

  function texts(root) {
    const out = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      const p = n.parentElement;
      if (n.data.trim() && p && !p.closest("script, style, noscript, option, textarea") && shown(p)) out.push(n);
    }
    return out;
  }
  const fileName = node => (node.data.match(FILE) || [])[1]?.trim();

  // The part of the page that belongs to one file: its table row or list item, or a few levels up.
  function rowOf(node, nodes) {
    const others = nodes.filter(n => fileName(n) !== fileName(node));
    let row = node.parentElement;
    for (let el = row, i = 0; el && el !== document.body && i < 8; el = el.parentElement, i++) {
      if (others.some(n => el.contains(n))) break;
      if (el.matches("tr, li, [role=row], [role=listitem]")) return el;
      if (i < 4 && clean(el.textContent).length < 300) row = el;
    }
    return row;
  }
  function description(row, name) {
    const parts = texts(row).map(n => clean(n.data)).filter(t => clean(t) !== name && !FILE.test(t));
    for (const s of row.querySelectorAll("select")) parts.push(clean(s.selectedOptions[0]?.textContent));
    for (const i of row.querySelectorAll("input:not([type]), input[type=text], input[type=search]")) parts.push(clean(i.value));
    return parts.filter(Boolean).join(" | ").slice(0, 400);
  }

  // Files the user picked or dropped. The page's own list takes over once a file shows up in it.
  let picked = new Map(), wasFiling = false, visit = 0;
  const pick = list => { for (const f of list || []) picked.set(f.name, {name: f.name, desc: "", seen: false}); if (list?.length) soon(); };
  document.addEventListener("change", e => { const t = e.composedPath()[0]; if (t?.type === "file") pick([...t.files]); }, true);
  document.addEventListener("drop", e => pick([...(e.dataTransfer?.files || [])]), true);

  function read() {
    const nodes = texts(document.body), listed = nodes.filter(fileName);
    const uploading = !!document.querySelector("input[type=file]") || nodes.some(n => /^select file/i.test(clean(n.data)));
    const filing = uploading || listed.length > 0 || nodes.some(n => FILING.test(clean(n.data)));
    if (filing && !wasFiling) { visit++; for (const [k, f] of picked) if (!f.seen && visit > 1) picked.delete(k); }
    wasFiling = filing;

    const now = new Map();
    for (const n of listed) {
      const name = fileName(n), desc = description(rowOf(n, listed), name), had = now.get(name)?.desc;
      now.set(name, {name, desc: had && had !== desc ? had + " | " + desc : desc, seen: true});
    }
    // A listed file that is gone from the upload step was removed. On later steps the list may just not be shown.
    if (uploading) for (const [k, f] of picked) if (f.seen && !now.has(k)) picked.delete(k);
    for (const [k, f] of now) picked.set(k, f);

    const heads = [...document.querySelectorAll("h1, h2, h3, [aria-current]")].filter(shown).map(e => clean(e.textContent)).filter(t => t && t.length < 200);
    for (const r of document.querySelectorAll("input[type=radio]:checked")) heads.push(...[...(r.labels || [])].map(l => clean(l.textContent)));
    const kinds = KINDS.filter(([re]) => nodes.some(n => n.data.length < 160 && re.test(n.data)));
    if (kinds.length === 1) heads.push(kinds[0][1]);
    let application = "";
    nodes.some((n, i) => {
      const m = /^(?:patent )?application\s*(?:#|no\.?|number)/i.test(clean(n.data)) && `${n.data} ${nodes[i + 1]?.data || ""}`.match(/\b\d{2}\/\d{3},?\d{3}\b/);
      return m && (application = m[0]);
    });
    return {filing, visit, heads: kinds.length > 1 ? [] : [...new Set(heads)], application, files: [...picked.values()]};
  }

  // ---- Talking to the panel ----
  const ports = new Set();
  let last = "", timer = 0, first = 0, dismissed = false, wanted = true;
  function update() {
    timer = first = 0;
    if (!chrome.runtime?.id) return watcher.disconnect(); // the extension was updated or removed
    const snap = read(), text = JSON.stringify(snap);
    host.hidden = !snap.filing || dismissed || !wanted || ports.size > 0;
    if (text === last) return;
    last = text;
    for (const p of ports) p.postMessage(snap);
  }
  // Wait for the page to settle, but no longer than two seconds on a page that never stops moving.
  function soon() {
    first ||= Date.now(); clearTimeout(timer);
    timer = setTimeout(update, Date.now() - first > 2000 ? 0 : 300);
  }
  chrome.runtime.onConnect.addListener(port => {
    ports.add(port); last = ""; update();
    port.onDisconnect.addListener(() => { ports.delete(port); update(); });
    port.onMessage.addListener(m => { if (m === "clear") { picked = new Map(); last = ""; update(); } });
  });

  // ---- The button on the page ----
  const root = host.attachShadow({mode: "closed"});
  root.innerHTML = `<style>
    :host { all: initial; position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; }
    :host([hidden]) { display: none; }
    div { display: flex; background: #2d5a1b; border-radius: 6px; box-shadow: 0 2px 10px rgba(26,26,22,.3); }
    button { border: 0; background: none; color: #fff; font: 600 14px/1.3 'Segoe UI', system-ui, sans-serif; padding: 11px 4px 11px 16px; cursor: pointer; border-radius: 6px; }
    button + button { padding: 11px 14px 11px 10px; font-weight: 400; }
    button:hover { text-decoration: underline; } button:focus-visible { outline: 2px solid #fff; outline-offset: -4px; }
  </style><div><button id="open">What are you filing? Open checklist</button><button id="close" aria-label="Hide the checklist button">&#10005;</button></div>`;
  root.getElementById("open").onclick = () => chrome.runtime.sendMessage("open");
  root.getElementById("close").onclick = () => { dismissed = true; host.hidden = true; };
  host.hidden = true;
  document.documentElement.append(host);

  chrome.storage.local.get({button: true}).then(s => { wanted = s.button; soon(); });
  chrome.storage.onChanged.addListener(c => { if (c.button) { wanted = c.button.newValue; soon(); } });
  const watcher = new MutationObserver(soon);
  watcher.observe(document.body, {childList: true, subtree: true, characterData: true});
  document.addEventListener("change", soon, true);
  soon();
})();
