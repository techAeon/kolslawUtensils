// Run with node --test tests/statuses.test.mjs. Check Statuses logic for the TC Converter.
import test from "node:test";
import assert from "node:assert/strict";
const {collect} = await import("../word/claims.js?v=240");
const {checkStatuses, statusReport, summarize} = await import("../word/statuses.js?v=240");

// Each row is a paragraph: plain strings, or [type, text] for marked edits.
const claimSet = (...paras) => collect(["Amendments to the Claims", ...paras].map(p =>
  ({label: "", parts: (Array.isArray(p) ? p : [p]).map(x => typeof x === "string" ? {type: "", text: x} : {type: x[0], text: x[1]})})),
  {review: true});

test("A clean claim set passes", () => {
  const all = claimSet(
    ["1. (Currently Amended) A sensor comprising a ", ["del", "housing"], ["ins", "case"], "."],
    "2. (Original) The sensor of claim 1, wherein the case is sealed.",
    "3. (Cancelled)",
    "4. (New) The sensor of claim 1, further comprising a battery.");
  assert.deepEqual(checkStatuses(all), []);
  assert.match(statusReport(all), /^All 4 claims are listed once/);
  assert.equal(summarize(all), "4 claims · 2 edits in 1 claim");
});

test("Edits under (Original) offer a fix to Currently Amended", () => {
  const all = claimSet("1. (Original) A sensor.", ["2. (Original) The sensor of claim ", ["del", "3"], ["ins", "1"], "."]);
  const [issue] = checkStatuses(all);
  assert.equal(issue.number, 2);
  assert.deepEqual(issue.fix, {number: 2, from: "Original", to: "Currently Amended"});
  assert.equal(issue.action, "Set to Currently Amended");
  assert.match(statusReport(all), /^1 status issue: Claim 2: Edits in \(Original\) \(fixable\)\./);
});

test("Currently Amended without edits offers Previously Presented", () => {
  const [issue] = checkStatuses(claimSet("1. (Currently Amended) A sensor."));
  assert.deepEqual(issue.fix, {number: 1, from: "Currently Amended", to: "Previously Presented"});
});

test("Gaps, repeats and text after a cancelled status are reported without a fix", () => {
  const issues = checkStatuses(claimSet("1. (Original) A sensor.", "3. (Original) The sensor of claim 1.",
    "3. (Original) The sensor of claim 1.", "4. (Cancelled) The sensor of claim 1."));
  assert.deepEqual(issues.map(f => [f.number, f.title, !!f.fix]), [
    [3, "Numbering gap", false], [3, "Repeated or out-of-order number", false], [4, "Text after status", false]]);
});

test("No claims gives a plain notice", () => {
  assert.equal(statusReport([]), "No numbered claims were found under a claims heading.");
});

const {pushSet} = await import("../word/claims.js?v=240");
const pushClaims = () => claimSet(
  ["1. (Currently Amended) A sensor comprising a ", ["del", "housing"], ["ins", "case"], "."],
  "2. (Original) The sensor of claim 1.",
  "3. (Canceled)",
  "4. (New) The sensor of claim 1, further comprising a battery.",
  "5. (Previously Presented) The sensor of claim 1.",
  "6. (Withdrawn) The sensor of claim 1.");

test("Push with statuses updated advances Currently Amended and New", () => {
  assert.deepEqual(pushSet(pushClaims(), "updated"), [
    "1. (Previously Presented) A sensor comprising a case.",
    "2. (Original) The sensor of claim 1.",
    "3. (Canceled)",
    "4. (Previously Presented) The sensor of claim 1, further comprising a battery.",
    "5. (Previously Presented) The sensor of claim 1.",
    "6. (Withdrawn) The sensor of claim 1."]);
});

test("Push without statuses keeps only cancelled statuses", () => {
  assert.deepEqual(pushSet(pushClaims(), "clean"), [
    "1. A sensor comprising a case.",
    "2. The sensor of claim 1.",
    "3. (Canceled)",
    "4. The sensor of claim 1, further comprising a battery.",
    "5. The sensor of claim 1.",
    "6. The sensor of claim 1."]);
});

test("Withdrawn amended claims: push updates them and the check fixes their labels", () => {
  const all = claimSet(
    "1. (Original) A sensor.",
    ["2. (Withdrawn - Currently Amended) The sensor of claim 1, wherein the ", ["del", "case"], ["ins", "housing"], " is sealed."],
    "3. (Withdrawn - New) The sensor of claim 1, further comprising a lid.",
    "4. (Withdrawn - Previously Presented) The sensor of claim 1.",
    ["5. (Withdrawn - Previously Presented) The sensor of claim ", ["del", "4"], ["ins", "1"], "."],
    "6. (Withdrawn - Currently Amended) The sensor of claim 1.");
  assert.deepEqual(pushSet(all, "updated").slice(1, 4), [
    "2. (Withdrawn - Previously Presented) The sensor of claim 1, wherein the housing is sealed.",
    "3. (Withdrawn - Previously Presented) The sensor of claim 1, further comprising a lid.",
    "4. (Withdrawn - Previously Presented) The sensor of claim 1."]);
  assert.deepEqual(checkStatuses(all).map(f => [f.number, f.title, f.fix?.to]), [
    [5, "Edits in withdrawn claim", "Withdrawn - Currently Amended"],
    [6, "No marked edits", "Withdrawn - Previously Presented"]]);
});
