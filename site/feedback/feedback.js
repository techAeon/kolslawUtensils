import {diagnosticsFromQuery, diagnosticsText, mailtoUrl, validateReport} from "/engine/feedback-core.js";

const form = document.getElementById("feedback"), el = id => document.getElementById(id);
const address = form.dataset.email, opened = Date.now();
const diagnostics = diagnosticsFromQuery(location.search);
const result = (text, error = false) => { el("result").textContent = text; el("result").className = error ? "error" : ""; };

if (Object.keys(diagnostics).length) {
  el("diagBox").hidden = false;
  el("diagnostics").textContent = diagnosticsText(diagnostics);
}
const kind = new URLSearchParams(location.search).get("kind");
if (["bug", "idea", "other"].includes(kind)) form.querySelector("[value=" + kind + "]").checked = true;

function draft() {
  return {
    kind: form.kind.value, message: el("message").value, email: el("email").value,
    snippet: el("snippetBox").open ? el("snippet").value : "",
    diagnostics: el("includeDiag").checked ? diagnostics : {}
  };
}
// The email link never carries the snippet.
function refreshMailto() {
  const {kind, message, diagnostics: d} = draft();
  el("mailto").href = mailtoUrl(address, {kind, message, diagnostics: d});
}
form.addEventListener("input", refreshMailto);
refreshMailto();

form.addEventListener("submit", async event => {
  event.preventDefault();
  const body = draft(), {error} = validateReport(body);
  if (error) { result(error, true); return; }
  el("send").disabled = true; result("Sending…");
  try {
    const res = await fetch("/api/feedback", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({...body, website: el("website").value, elapsed: Date.now() - opened})
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Error(data.error || "The report could not be sent.");
    form.reset(); el("snippetBox").open = false; refreshMailto();
    result("Thank you. Your report was sent.");
  } catch (e) {
    result(e.message + " You can use Email instead; it is filled in for you.", true);
  } finally { el("send").disabled = false; }
});
