// Runs inside the Patent Center tab: when the user clicks, and from watch.js if they turned that on.
// It must stay self-contained: nothing outside this function exists in the page.
export function readReceipt() {
  const clean = s => { const t = (s || "").replace(/\s+/g, " ").trim(); return /^-+$/.test(t) ? "" : t; };
  const pick = sel => clean(document.querySelector(sel)?.textContent);

  // Value beside a label, for layouts where the receipt's own classes have changed.
  const LABEL = /^(application|patent application|confirmation|attorney docket|docket|filing|receipt|submission|title|submitted|payment|transaction)\b.{0,24}$/i;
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
  // Last resort: the label and its value in the running text.
  const inText = re => clean((page.match(re) || [])[1]);
  const top = location.href + " " + page.slice(0, 4000);
  return {
    applicationNumber: number(pick(".receipt-sub-header-container .col-md-3 .sub-header-value")) || number(byLabel(/^(patent )?application( (#|no\.?|number))?$/i))
      || number(inText(/application\s*(?:number|no\.?|#)\s*:?\s*(\d{2}\s?\/\s?\d{3},?\d{3})/i)),
    attorneyDocketNumber: pick(".receipt-sub-header-container .col-md-4 .sub-header-value") || byLabel(/^(attorney )?docket( (#|no\.?|number))?$/i)
      || inText(/docket\s*(?:number|no\.?|#)\s*:?\s*([^\s:]*\d[^\s:]*)/i),
    title,
    confirmationNumber: byLabel(/^confirmation (#|no\.?|number)$/i) || inText(/confirmation\s*(?:number|no\.?|#)\s*:?\s*(\d{4})\b/i),
    filingDate: byLabel(/^filing date$/i).replace(/^(\d{4})-(\d\d)-(\d\d)T.*/, "$2/$3/$1"),
    receiptDate: byLabel(/^(receipt date|submission date|date submitted|submitted|date received)( ?\/ ?time)?$/i),
    paymentReference: byLabel(/^(payment|transaction|receipt)( (transaction|receipt|confirmation))? ?(reference|number|id|no\.?|#)( number)?$/i)
      || inText(/(?:payment|transaction)\s*(?:transaction|receipt|confirmation)?\s*(?:reference|number|id|no\.?|#)\s*:?\s*([A-Z0-9-]*\d[A-Z0-9-]{3,40})/i),
    // The words Patent Center uses for the page itself, near its top.
    kind: /payment (receipt|confirmation|acknowledg)|payment status|pay\.gov|\.pymt/i.test(top) ? "payment"
      : document.querySelector(".receipt-sub-header-container") || /filing receipt|submission (receipt|confirmation)|acknowledge?ment/i.test(top) ? "receipt" : "",
    text: docs || (title ? page.split(title).join(" ") : page),
  };
}
