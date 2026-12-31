// The checklists people start with. Every one can be edited, so keep these short and general.
// Order matters: when a filing fits several lists, the highest one is suggested.
// Fee amounts are left out on purpose, because they change. Rules checked 2026-12-31.
//
// Item: [id, level, text, words, extra]
//   words  what a file's name or description says when it covers this item; empty = tick by hand
//   extra  note: why it matters. or: another way to satisfy it. docx: true = warn when only a PDF is there
const must = "must", maybe = "if", W = {
  spec: "specification, spec", claims: "claims, claim set", abstract: "abstract", drawings: "drawings, drawing, figures, figs",
  ads: "application data sheet, ads, aia 14", oath: "oath, declaration, substitute statement, aia 01, aia 02, aia 08",
  ids: "information disclosure statement, information disclosure, ids, sb 08, sb 0008", poa: "power of attorney, poa, aia 80, aia 82",
  email: "internet communications, internet communication, sb 439, sb 0439", eot: "extension of time, eot, aia 22, sb 22",
  prelim: "preliminary amendment", td: "terminal disclaimer, sb 26, aia 26", micro: "micro entity, sb 15",
};
const I = {
  spec: ["spec", must, "Specification", W.spec, {docx: true}],
  claims: ["claims", must, "Claims", W.claims, {docx: true}],
  abstract: ["abstract", must, "Abstract", W.abstract, {docx: true}],
  drawings: ["drawings", maybe, "Drawings", W.drawings, {note: "Needed on filing wherever the invention cannot be understood without them. 37 CFR 1.81."}],
  ads: ["ads", must, "Application data sheet (ADS), signed", W.ads, {or: "Entered as a Web ADS in Patent Center"}],
  oath: ["oath", must, "Inventor declaration for each inventor", W.oath, {or: "Filing it later, with the late surcharge included",
    note: "With an ADS naming every inventor it can wait, at the latest until the issue fee is paid, but the surcharge is due. 37 CFR 1.16(f), 1.53(f)."}],
  fees: ["fees", must, "Fees calculated, entity status confirmed", "", {note: "Filing, search and examination fees, plus excess claims and pages. A missing fee brings a surcharge."}],
  ids: ["ids", maybe, "Information disclosure statement (IDS)", W.ids, {note: "Use the IDS checklist as well: every IDS needs a size fee statement."}],
  poa: ["poa", maybe, "Power of attorney", W.poa],
  email: ["email", maybe, "Internet communications authorization (SB/439)", W.email, {note: "Lets the examiner email you. It must be its own document. MPEP 502.03."}],
  micro: ["micro", maybe, "Micro entity certification", W.micro],
  priority: ["priority", maybe, "Foreign priority claimed in the ADS", "", {note: "Priority is claimed in the ADS. A certified copy, or access to one through the exchange program, comes separately."}],
  certified: ["certified", maybe, "Certified copy of the priority application", "priority document, certified copy"],
  nonpub: ["nonpub", maybe, "Nonpublication request", "nonpublication, sb 35", {note: "Only possible on filing, and only if there will be no foreign or PCT filing. Rules out a deferral request. 37 CFR 1.213."}],
  defer: ["defer", maybe, "Request to defer examination (SB/37)", "deferral, defer examination, sb 37, sb 0037", {note: "Up to 3 years from the earliest claimed date. Needs the publication and processing fees, and no nonpublication request. 37 CFR 1.103(d)."}],
  track1: ["track1", maybe, "Track One request", "track one, track 1, prioritized examination, aia 424", {note: "File it with the application. No more than 4 independent and 30 total claims, and no multiple dependent claims. 37 CFR 1.102(e)."}],
  seq: ["seq", maybe, "Sequence listing", "sequence listing, sequence"],
  assign: ["assign", maybe, "Assignment recorded", "", {note: "Filed in Assignment Center, not in Patent Center."}],
  prelim: ["prelim", maybe, "Preliminary amendment", W.prelim],
  due: ["due", must, "Due date checked", ""],
  signed: ["signed", must, "Signed by the practitioner", ""],
  eot: ["eot", maybe, "Extension of time and its fee", W.eot, {note: "Needed when filing after the date set in the action."}],
  claimFees: ["claimfees", maybe, "Excess claim fees", "", {note: "Due when the amendment adds claims beyond those already paid for."}],
  claimList: ["claimlist", maybe, "Complete claim listing with status identifiers", W.claims + ", claim listing, claim amendments", {note: "Needed whenever claims are amended. 37 CFR 1.121(c)."}],
  specAmend: ["specamend", maybe, "Specification or abstract amendments", W.spec + ", abstract"],
  replDraw: ["repldraw", maybe, "Replacement drawings", "replacement sheet, replacement sheets, " + W.drawings],
  td: ["td", maybe, "Terminal disclaimer", W.td, {or: "Filed as an eTerminal Disclaimer"}],
  affidavit: ["affidavit", maybe, "Declaration under 37 CFR 1.130, 1.131 or 1.132", "affidavit, declaration, rule 130, rule 131, rule 132"],
};
const remarks = (id, text, note) => [id, must, text, "remarks, arguments, response, reply, amendment", {note}];

const LISTS = [
  ["rce", "Request for continued examination (RCE)", "request for continued examination, rce, sb 30", [
    ["request", must, "RCE request (SB/30)", "request for continued examination, rce, sb 30, sb 0030"],
    ["submission", must, "Submission: amendment, arguments or IDS", "amendment, remarks, arguments, response, " + W.ids, {or: "An earlier after-final reply is to be entered", note: "An RCE without a submission is improper. If a final or non-final action is outstanding, it must be a full reply. 37 CFR 1.114."}],
    ["rcefee", must, "RCE fee", "", {note: "The fee is higher for a second or later RCE."}],
    I.signed, I.due, I.claimList, I.eot, I.ids, I.td, I.claimFees, I.email]],
  ["final", "Response to a final office action", "after final, response to final, final office action, final oa, final rejection", [
    remarks("response", "Amendment or response after final", "Entry is not automatic: say why it should be entered. 37 CFR 1.116."),
    I.signed, I.due, I.claimList, I.eot, I.affidavit, I.td, I.ids, I.email,
    ["next", maybe, "RCE or notice of appeal, if this may not be entered", "request for continued examination, rce, notice of appeal", {note: "An after-final reply alone does not stop the clock. The AFCP 2.0 pilot ended in December 2024."}]]],
  ["restriction", "Restriction or election response", "response to election, response to restriction, restriction response, restriction requirement, election response, election requirement, election of species", [
    ["response", must, "Response to the restriction requirement", "restriction, election, response, reply"],
    ["elect", must, "One group elected, even if traversing", "", {note: "A reply without an election is incomplete. MPEP 818.01."}],
    I.signed, I.due,
    ["species", maybe, "Species elected, with the claims that read on it", ""],
    ["traverse", maybe, "Specific reasons for the traverse", "", {note: "A general statement that the requirement is wrong counts as no traverse. MPEP 818.01(a)."}],
    I.claimList, ["inventors", maybe, "Inventorship corrected if claims were cancelled", "correction of inventorship, inventorship", {note: "37 CFR 1.48."}], I.eot, I.ids, I.email]],
  ["oa", "Response to a non-final office action", "after nonfinal, nonfinal, office action response, response to office action, oa response, response to oa, roa", [
    remarks("response", "Amendment or response", "It must answer every objection and rejection in the action. 37 CFR 1.111(b)."),
    I.signed, I.due, I.claimList, I.specAmend, I.replDraw, I.eot, I.claimFees, I.affidavit, I.td, I.ids, I.email]],
  ["missing", "Response to a notice to file missing parts", "missing parts, notice to file missing", [
    ["reply", must, "Everything the notice asks for", "", {note: "Read the notice line by line and compare it with the files."}],
    ["surcharge", must, "Surcharge and any unpaid fees", ""], I.due,
    ["oath", maybe, "Inventor declaration for each inventor", W.oath], I.ads, I.replDraw, I.eot, I.poa].map(i => i === I.ads ? ["ads", maybe, ...I.ads.slice(2)] : i)],
  ["issue", "Issue fee payment", "issue fee, ptol 85, ptol 85 b", [
    ["form", must, "Issue fee transmittal (PTOL-85B)", "issue fee, ptol 85, ptol 85 b", {or: "Completed as a web form in Patent Center"}],
    ["fee", must, "Issue fee, entity status confirmed", ""],
    ["due", must, "Due date checked", "", {note: "Three months from the notice of allowance, and it cannot be extended."}],
    ["oath", must, "Declarations on file for every inventor", W.oath, {or: "Already in the file", note: "This is the last date for them. 37 CFR 1.53(f)(3)."}],
    ["assignee", maybe, "Assignee name for the front page", ""],
    ["amend312", maybe, "Amendment after allowance (Rule 312)", "312 amendment, rule 312, after allowance, after notice of allowance"], I.ids]],
  ["national", "U.S. national stage entry (371)", "national stage, national phase, usc 371, pto 1390", [
    ["due", must, "Within 30 months of the priority date", "", {note: "The basic national fee, and a copy of the application if WIPO has not sent it, are due by then. 37 CFR 1.495."}],
    I.ads, ["oath", must, "Inventor declaration for each inventor", W.oath, {or: "Filing it later, with the late surcharge included", note: "37 CFR 1.495(c)."}], I.fees,
    ["request", maybe, "Transmittal (PTO-1390)", "pto 1390, transmittal"],
    ["copy", maybe, "Copy of the international application", "international application, specification, spec, pct publication", {note: "Not needed if the International Bureau has already sent it."}],
    ["translation", maybe, "English translation", "translation, english translation"], I.prelim, I.ids, I.seq, I.poa, I.micro, I.email, I.defer]],
  ["provisional", "New provisional application", "utility provisional, provisional application, provisional cover sheet, provisional spec, sb 16", [
    ["spec", must, "Specification", W.spec],
    ["cover", must, "Provisional cover sheet (SB/16)", "cover sheet, sb 16, sb 0016, " + W.ads, {or: "Entered as a Web ADS in Patent Center"}],
    ["fees", must, "Filing fee, entity status confirmed", ""], I.drawings,
    ["claims", maybe, "Claims", W.claims, {note: "Not required in a provisional."}], I.poa, I.micro,
    ["noids", maybe, "No IDS included", "", {note: "An IDS may not be filed in a provisional. 37 CFR 1.51(d)."}]]],
  ["design", "New design application", "design nonprovisional, design application, aia 18", [
    ["spec", must, "Specification with its single claim", W.spec], ["drawings", must, "Drawings or photographs, every view", W.drawings + ", photographs", {note: "Required for a filing date in a design application."}],
    I.ads, I.oath, I.fees, I.priority, I.certified, I.poa, I.ids, I.micro, I.assign, I.email]],
  ["continuation", "Continuation, divisional or CIP", "continuation, divisional, continuation in part, cip", [
    I.spec, I.claims, I.abstract, I.ads,
    ["benefit", must, "Benefit claim to the parent in the ADS", "", {note: "Check the relationship, number and date of every application in the chain. 37 CFR 1.78."}],
    ["pending", must, "Parent is still pending today", ""], I.oath, I.fees,
    ["agefee", maybe, "Surcharge for a late benefit claim", "", {note: "Due when filing more than 6 years after the earliest benefit date, and higher after 9. 37 CFR 1.17(w)."}],
    I.drawings, I.prelim, I.ids, I.td, I.poa, I.email, I.nonpub, I.defer, I.track1, I.micro, I.seq, I.assign]],
  ["utility", "New nonprovisional application", "utility nonprovisional, new application, application data sheet, ads", [
    I.spec, I.claims, I.abstract, I.ads, I.oath, I.fees, I.drawings, I.poa, I.email, I.ids, I.priority, I.certified, I.nonpub, I.defer, I.track1, I.micro, I.seq, I.assign]],
  ["ids", "Information disclosure statement (IDS)", W.ids, [
    ["form", must, "IDS listing (SB/08)", W.ids],
    ["size", must, "Size fee statement", "size fee", {note: "Every IDS must say that the size fee is paid or that none is due, or it will not be considered. 37 CFR 1.98(a)(4)."}],
    ["timing", must, "Timing checked", "", {note: "After the first action: a 1.97(e) statement or the fee. After a final action or allowance: both. 37 CFR 1.97."}],
    I.signed,
    ["foreign", maybe, "Copies of foreign references", "foreign reference, foreign references, foreign patent", {note: "U.S. patents and publications do not need copies."}],
    ["npl", maybe, "Copies of non-patent literature", "npl, non patent literature"],
    ["translation", maybe, "Translation or explanation of anything not in English", "translation, concise explanation"],
    ["statement", maybe, "1.97(e) statement", "97 e, certification statement"],
    ["idsfee", maybe, "Late IDS fee or size fee", "", {note: "The size fee starts above 50 items in total, counted over the whole application. 37 CFR 1.17(p) and (v)."}]]],
];

export const DEFAULT_LISTS = LISTS.map(([id, name, words, items]) => ({id, name, words,
  items: items.map(([id, level, text, words = "", extra = {}]) => ({id, level, text, words, note: "", or: "", ...extra}))}));
