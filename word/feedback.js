// Report a problem / Send feedback for the Word panes.
// Nothing is sent from here. A link opens the feedback page in the browser with
// diagnostics in the address, and the user reviews them there before sending.
import {feedbackUrl, scrubError} from "../engine/feedback-core.js?v=240";

let base = {}, lastError = null;

function hostInfo() {
  const d = window.Office?.context?.diagnostics;
  return d ? {host: d.host, hostVersion: d.version, platform: d.platform} : {platform: navigator.platform};
}

export function reportUrl(extra = {}) {
  return feedbackUrl(location.origin, {...base, ...hostInfo(), ...extra});
}

export function openReport(extra = {}) {
  const url = reportUrl(extra);
  try {
    if (window.Office?.context?.requirements?.isSetSupported("OpenBrowserWindowApi", "1.1")) {
      Office.context.ui.openBrowserWindow(url); return;
    }
  } catch (_) { /* Fall back to a normal window below. */ }
  window.open(url, "_blank", "noopener");
}

function link(text, extra) {
  const a = document.createElement("button");
  a.type = "button"; a.className = "link feedback-link"; a.textContent = text;
  a.onclick = () => openReport(typeof extra === "function" ? extra() : extra);
  return a;
}

// An error the pane did not expect: offer a report, never send one.
function caught(error) {
  lastError = scrubError(error);
  let banner = document.getElementById("feedbackBanner");
  if (!banner) {
    banner = document.createElement("p");
    banner.id = "feedbackBanner"; banner.className = "feedback-banner"; banner.setAttribute("role", "alert");
    banner.append("Something went wrong. ", link("Report it", () => ({...lastError, kind: "bug"})));
    const close = link("Dismiss"); close.onclick = () => banner.remove();
    banner.append(" ", close);
    document.querySelector("main")?.prepend(banner);
  }
}

// Errors the pane shows in its status line get a "Report this" link beside them.
function watchStatus(status) {
  const offer = link("Report this", () => ({...scrubError({name: "Error", message: status.textContent}), kind: "bug"}));
  offer.hidden = true;
  status.after(offer);
  new MutationObserver(() => { offer.hidden = !(status.className === "error" && status.textContent); })
    .observe(status, {attributes: true, childList: true, characterData: true, subtree: true});
}

export function installFeedback({tool, version}) {
  base = {tool, version};
  addEventListener("error", e => caught(e.error || {name: "Error", message: e.message}));
  addEventListener("unhandledrejection", e => caught(e.reason));
  const status = document.getElementById("status");
  if (status) watchStatus(status);
  const footer = document.createElement("p");
  footer.className = "hint feedback-footer";
  footer.append(link("Report a problem", {kind: "bug"}), " · ", link("Send feedback", {kind: "idea"}));
  document.querySelector("main")?.append(footer);
}
