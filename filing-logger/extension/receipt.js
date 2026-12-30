// Runs inside the Patent Center tab through chrome.scripting, only when the user clicks.
// It must stay self-contained: nothing outside this function exists in the page.
export function readReceipt() {
  const clean = s => (s || "").replace(/\s+/g, " ").trim();
  const pick = sel => clean(document.querySelector(sel)?.textContent);

  // Value beside a label, for layouts where the receipt's own classes have changed.
  const LABEL = /^(application|patent application|confirmation|attorney docket|docket|filing|receipt|submission|title|submitted)\b.{0,24}$/i;
  const byLabel = re => {
    for (const el of document.querySelectorAll("label, span, div, dt, th, td, strong, b, p")) {
      const label = clean(el.textContent).replace(/\s*:$/, "");
      if (label.length > 40 || !re.test(label)) continue;
      const value = clean(el.nextElementSibling?.textContent);
      if (value && value.length <= 500 && !LABEL.test(value)) return value;
    }
    return "";
  };
  const number = s => (s.match(/(?:\d{2}\/\d{3},?\d{3}|PCT\/[A-Z]{2}\d{2,4}\/\d{5,6})/i) || [""])[0];

  const title = pick(".receipt-title-text") || byLabel(/^title( of invention)?$/i);
  const docs = [...document.querySelectorAll(".document-description, .submission-type, [data-testid='document-description']")]
    .map(el => clean(el.textContent)).filter(Boolean).join(" | ");
  // Without a document list, use the page text, minus the title, which can hold any words at all.
  const page = clean(document.body?.innerText).slice(0, 6000);
  return {
    applicationNumber: number(pick(".receipt-sub-header-container .col-md-3 .sub-header-value")) || number(byLabel(/^(patent )?application( (#|no\.?|number))?$/i)),
    attorneyDocketNumber: pick(".receipt-sub-header-container .col-md-4 .sub-header-value") || byLabel(/^(attorney )?docket( (#|no\.?|number))?$/i),
    title,
    confirmationNumber: byLabel(/^confirmation (#|no\.?|number)$/i),
    filingDate: byLabel(/^filing date$/i),
    receiptDate: byLabel(/^(receipt date|submission date|date submitted|submitted|date received)( ?\/ ?time)?$/i),
    text: docs || (title ? page.split(title).join(" ") : page),
  };
}
