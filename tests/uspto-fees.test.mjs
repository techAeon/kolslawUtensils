import test from "node:test";
import assert from "node:assert/strict";
import {estimateClaimFees, FEE_SCHEDULE} from "../engine/uspto-fees.js";
import {parseClaims, countClaims} from "../engine/patent-parser.js";

const amounts = r => r.lines.map(l => l.amount);

test("No fee for 20 claims with 3 independent", () => {
  const r = estimateClaimFees({total: 20, independent: 3, hasMultipleDependent: false});
  assert.equal(r.total, 0);
  assert.deepEqual(amounts(r), [0, 0, 0]);
});

test("Undiscounted fees for 25 claims, 5 independent and a multiple dependent claim", () => {
  const r = estimateClaimFees({total: 25, independent: 5, hasMultipleDependent: true});
  assert.deepEqual(amounts(r), [5 * 200, 2 * 600, 925]);
  assert.equal(r.total, 3125);
});

test("Small and micro entity rates", () => {
  const counts = {total: 21, independent: 4, hasMultipleDependent: true};
  assert.equal(estimateClaimFees(counts, "small").total, 80 + 240 + 370);
  assert.equal(estimateClaimFees(counts, "micro").total, 40 + 120 + 185);
});

test("Amendments pay only for claims beyond those already paid for", () => {
  const r = estimateClaimFees({total: 24, independent: 4, hasMultipleDependent: true},
    "undiscounted", {total: 22, independent: 4, multipleDependent: true});
  assert.deepEqual(amounts(r), [2 * 200, 0, 0]);
});

test("Rejects unknown entity sizes and bad counts", () => {
  assert.throws(() => estimateClaimFees({total: 1, independent: 1}, "large"), /Unknown entity size/);
  assert.throws(() => estimateClaimFees({total: -1, independent: 1}), /whole numbers/);
  assert.throws(() => estimateClaimFees(undefined), /whole numbers/);
});

test("Works on counts from the claim parser", () => {
  const text = [
    "1. A sensor assembly comprising: a housing; and a sensor disposed in the housing.",
    "2. The sensor assembly of claim 1, wherein the housing is sealed.",
    "3. The sensor assembly of claim 1 or 2, wherein the sensor is optical.",
  ].join("\n");
  const counts = countClaims(parseClaims(text));
  assert.equal(counts.total, 3);
  const r = estimateClaimFees(counts);
  assert.equal(r.lines[2].count, counts.hasMultipleDependent ? 1 : 0);
});

test("Schedule records its source and effective date", () => {
  assert.equal(FEE_SCHEDULE.effective, "2025-01-19");
  assert.match(FEE_SCHEDULE.source, /^https:\/\/www\.uspto\.gov\//);
});
