// Run with node --test tests/inspector.test.mjs. Claim Inspector checks (pure logic).
import test from "node:test";
import assert from "node:assert/strict";
const {collect} = await import("../word/claims.js?v=240");
const ci = await import("../word/inspector-core.js?v=240");

const claimSet = (...paras) => collect(["Claims", ...paras].map(text => ({label: "", parts: [{type: "", text}]})), {review: true});
const titles = (fs, group) => fs.filter(f => !group || f.group === group).map(f => [f.number, f.title]);

test("A clean claim set has no findings", () => {
  const set = claimSet(
    "1. A sensor comprising a housing and a battery in the housing.",
    "2. The sensor of claim 1, wherein the housing is sealed.",
    "3. A method of sensing, comprising: providing a housing; and sealing the housing.");
  const result = ci.inspect(set);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.counts, {antecedent: 0, structure: 0, wording: 0});
  assert.match(ci.report(result, set), /no issues flagged in 3 claims/);
});

test("Antecedent findings come from the shared review engine", () => {
  const set = claimSet("1. A lamp comprising a base, wherein the shade is green.");
  assert.deepEqual(titles(ci.inspect(set).findings), [[1, "Check antecedent"]]);
  assert.equal(ci.inspect(set).findings[0].group, "antecedent");
});

test("Subjects of independent claims", () => {
  const [a, b, c, d] = claimSet(
    "1. A computer-implemented method of routing packets, comprising: receiving a packet.",
    "2. A non-transitory computer-readable medium storing instructions that cause a processor to route packets.",
    "3. An apparatus for routing, comprising a router.",
    "4. One or more processors configured to route packets.");
  assert.deepEqual([a, b, c, d].map(ci.subject), ["computer-implemented method", "non-transitory computer-readable medium", "apparatus", "processors"]);
});

test("A dependent preamble that changes category is flagged with a fix", () => {
  const set = claimSet(
    "1. A system comprising a processor.",
    "2. The apparatus of claim 1, wherein the processor is fast.",
    "3. The system of claim 2, wherein the processor is slow.",
    "4. The method according to claim 3, further comprising cooling the processor.",
    "5. A computer-implemented method, comprising: receiving a packet.",
    "6. The method of claim 5, wherein the packet is encrypted.");
  const found = ci.preambles(set);
  assert.deepEqual(found.map(f => [f.number, f.phrase, f.fix.replace]),
    [[2, "The apparatus", "The system"], [4, "The method", "The system"]]);
  assert.equal(found[0].fix.find, "The apparatus");
});

test("Multiple dependent claims and fee thresholds are suggestions", () => {
  const indep = n => n + ". A widget " + n + " comprising a part.";
  const lines = [1, 2, 3, 4].map(indep);
  for (let n = 5; n <= 21; n++) lines.push(n + ". The widget of claim 1, wherein the part is red.");
  lines.push("22. The widget of claim 1 or 2, wherein the part is blue.");
  const found = ci.counts(claimSet(...lines));
  assert.deepEqual(titles(found), [[4, "Fourth independent claim"], [21, "Claim 21 of the set"], [22, "Multiple dependent claim"]]);
  assert.ok(found.every(f => f.kind === "suggest"));
});

test("Cancelled claims do not count toward the thresholds", () => {
  const set = claimSet("1. A widget comprising a part.", "2-20. (Cancelled)", "21. The widget of claim 1, wherein the part is red.");
  assert.deepEqual(ci.counts(set), []);
});

test("112(f) triggers, but not the claim opening or recited structure", () => {
  const set = claimSet(
    "1. A device for cooling, comprising: means for pumping a fluid; a control module configured to adjust a valve; and a processor configured to read a sensor.",
    "2. A method comprising a step for heating the fluid.");
  const found = ci.wording(set).filter(f => /112\(f\)/.test(f.title));
  assert.deepEqual(found.map(f => [f.number, f.title, f.phrase]), [
    [1, "Means-plus-function (§ 112(f))", "means for"],
    [1, "Possible § 112(f) term", "control module configured to"],
    [2, "Step-plus-function (§ 112(f))", "step for"]]);
});

test("112(b) terms of degree, exemplary and optional language", () => {
  const set = claimSet("1. A beam that is substantially straight, about 5 mm wide, made of metal such as steel, and preferably painted, etc.");
  const found = ci.wording(set, {profanity: false});
  assert.deepEqual(found.map(f => [f.title, f.phrase]), [
    ["Term of degree", "substantially"], ["Term of degree", "about"],
    ["Exemplary language", "such as"], ["Exemplary language", "etc."], ["Optional language", "preferably"]]);
});

test("Patent profanity, with quiet words only in characterizing context", () => {
  const set = claimSet(
    "1. A pump comprising an essential valve that must open, wherein only the valve opens.",
    "2. The pump of claim 1, wherein the valve is the key feature of the invention.");
  const found = ci.wording(set).filter(f => f.title === "Patent profanity");
  assert.deepEqual(found.map(f => [f.number, f.phrase]), [[1, "essential"], [1, "must"], [2, "key"], [2, "invention"]]);
});

test("Acronyms must be spelled out in the claim or a parent", () => {
  const set = claimSet(
    "1. A device comprising a central processing unit (CPU) and an LED.",
    "2. The device of claim 1, wherein the CPU drives the LED.",
    "3. A system comprising a CPU and a module II.",
    "4. The device of claim 1, wherein the LEDs (light-emitting diodes) glow.");
  const found = ci.acronyms(set);
  assert.deepEqual(found.map(f => [f.number, f.phrase]), [[1, "LED"], [2, "LED"], [3, "CPU"], [4, "LED"]]);
});

test("Repeated words and the non-transitory suggestion carry fixes", () => {
  const set = claimSet(
    "1. A computer-readable medium storing the the instructions.",
    "2. A lamp comprising a base and/or a shade.");
  const found = ci.wording(set);
  const repeated = found.find(f => f.title === "Repeated word");
  assert.deepEqual(repeated.fix, {number: 1, find: "the the", replace: "the"});
  const medium = found.find(f => f.title === "Consider “non-transitory”");
  assert.deepEqual(medium.fix, {number: 1, find: "A computer-readable medium", replace: "A non-transitory computer-readable medium"});
  assert.deepEqual(found.find(f => f.title === "“and/or”").number, 2);
});

test("Wording checks can be switched off", () => {
  const set = claimSet("1. A lamp comprising an LED and/or means for dimming that is essential.");
  assert.ok(ci.wording(set).length >= 4);
  assert.deepEqual(ci.wording(set, {f112: false, b112: false, profanity: false, acronyms: false, andor: false, grammar: false}), []);
});

test("Findings are grouped, counted, sorted by claim and have stable ids", () => {
  const set = claimSet(
    "1. A lamp comprising a base and means for dimming.",
    "2. The light of claim 1, wherein the shade is red.",
    "4. The lamp of claim 3, wherein the base is round.");
  const result = ci.inspect(set);
  assert.deepEqual(result.findings.map(f => f.number), [...result.findings.map(f => f.number)].sort((a, b) => a - b));
  assert.equal(result.counts.antecedent, 2); // "the shade", and "the base" under a missing parent
  assert.ok(result.counts.structure >= 3);
  assert.equal(result.total, result.findings.length);
  assert.equal(new Set(result.findings.map(f => f.id)).size, result.findings.length);
  assert.ok(result.findings.filter(f => f.number === 4).some(f => f.kind === "error"));
  const text = ci.report(result, set);
  assert.match(text, /^Claim Inspector: \d+ flagged in 3 claims \(Antecedent 2, Structure \d+, Wording \d+\)/);
  assert.match(text, /\nClaim 1\n  - Means-plus-function \(§ 112\(f\)\): “means for”/);
  assert.match(text, /\nClaim 2\n  - Preamble does not match claim 1: “The light”/);
});

test("A definite term that runs into a verb keeps its basis", () => {
  const set = claimSet(
    "1. A system comprising a processor and a housing.",
    "2. The system of claim 1, wherein the processor drives a fan, and the second housing is open.");
  assert.deepEqual(ci.inspect(set).findings.map(f => [f.number, f.phrase]), [[2, "the second housing"]]);
});
