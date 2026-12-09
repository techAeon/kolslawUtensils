// Run with node --test tests/claim-status.test.mjs. Claim status paragraph for remarks.
import test from "node:test";
import assert from "node:assert/strict";
const {collect} = await import("../word/claims.js?v=240");
const cs = await import("../word/claim-status.js?v=240");

const claimSet = (...paras) => collect(["Listing of the Claims", ...paras].map(text => ({label: "", parts: [{type: "", text}]})), {review: true});
const sample = () => claimSet(
  "1. (Currently Amended) A sensor.", "2. (Currently Amended) The sensor of claim 1.", "3. (Currently Amended) The sensor of claim 1.",
  "4. (Original) The sensor of claim 1.", "5. (Canceled)", "6. (Cancelled)", "7. (Withdrawn - Currently Amended) The sensor of claim 1.",
  "8. (New) The sensor of claim 1.", "9. (Previously Presented) The sensor of claim 1.");

test("Ranges compress with an en dash, and pairs stay separate", () => {
  assert.equal(cs.compress([1, 2, 3, 4, 5, 7, 9]), "1–5, 7, and 9");
  assert.equal(cs.compress([1, 2]), "1 and 2");
  assert.equal(cs.compress([4]), "4");
  assert.equal(cs.compress([]), "");
});

test("Groups follow the statuses, including withdrawn amended claims", () => {
  const g = cs.groups(sample());
  assert.deepEqual(g.amended, [1, 2, 3, 7]);
  assert.deepEqual(g.cancelled, [5, 6]);
  assert.deepEqual(g.pending, [1, 2, 3, 4, 7, 8, 9]);
  assert.deepEqual(g.withdrawn, [7]);
  assert.deepEqual(g.new, [8]);
});

test("The default template drops lines for empty groups and agrees in number", () => {
  assert.equal(cs.render(cs.DEFAULT_TEMPLATE, sample()), [
    "Upon entry of this amendment, claims 1–4 and 7–9 are pending.",
    "Claims 1–3 and 7 are amended.",
    "Claims 5 and 6 are cancelled without prejudice or disclaimer.",
    "Claim 8 is new.",
    "Claim 7 is withdrawn.",
    "No new matter has been added."].join("\n\n"));
  assert.equal(cs.render(cs.DEFAULT_TEMPLATE, claimSet("1. (Original) A sensor.")),
    "Upon entry of this amendment, claim 1 is pending.\n\nNo new matter has been added.");
});

test("Custom templates: counts, numbers, unknown variables and Markdown", () => {
  assert.equal(cs.render("**Status.** {amended_count} amended ({amended_numbers}); {new_count} new.", sample()),
    "**Status.** 4 amended (1–3 and 7); 1 new.");
  assert.throws(() => cs.render("{amnded} changed.", sample()), /Unknown variable.*\{amnded\}/);
  assert.equal(cs.toPlain("**Status.** Claim *1* is _new_."), "Status. Claim 1 is new.");
  assert.equal(cs.toHtml("**A** & <b>\n\nC"), "<p><b>A</b> &amp; &lt;b&gt;</p><p>C</p>");
});
