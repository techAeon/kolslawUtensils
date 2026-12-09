import test from "node:test";
import assert from "node:assert/strict";
import {parseClaims, checkAntecedentBasis, extractIntroducedTerms, findTheUsages} from "../engine/patent-parser.js";

const issues = text => checkAntecedentBasis(parseClaims(text)).map(i => `${i.claimNumber} ${i.type} ${i.term}`);

test("Noun phrases stop at connectors, so every element is found", () => {
  assert.deepEqual(extractIntroducedTerms("A device comprising a frame and a motor coupled to the frame."), ["device", "frame", "motor"]);
  assert.deepEqual(findTheUsages("wherein the motor drives the frame").map(u => u.term), ["motor", "frame"]);
});

test("Adjectival participles stay in the noun phrase", () => {
  assert.deepEqual(extractIntroducedTerms("a first elongated shaft and a rotating member extending from the shaft"),
    ["first elongated shaft", "rotating member"]);
});

test("Indented claims are split into separate claims", () => {
  const claims = parseClaims("   1. A device comprising a frame.\n   2. The device of claim 1, wherein the frame is steel.");
  assert.deepEqual(claims.map(c => c.number), [1, 2]);
  assert.deepEqual(issues("   1. A device comprising a frame.\n   2. The device of claim 1, wherein the frame is steel."), []);
});

test("A realistic method claim set has no structural false positives", () => {
  const text = [
    "1. A method of controlling a vehicle, the method comprising: receiving, by a processor, data from a plurality of sensors disposed on the vehicle; determining a first trajectory of an object; and transmitting a control signal to an actuator of the vehicle.",
    "2. The method of claim 1, wherein the plurality of sensors comprises a lidar sensor and a camera.",
    "3. The method of claim 2, further comprising fusing data from the lidar sensor and the camera to update the first trajectory.",
    "4. The method of claim 1, wherein the actuator is a steering actuator and the control signal indicates a steering angle.",
    "5. A non-transitory computer-readable medium storing instructions that, when executed by a processor, cause the processor to perform the method of claim 1.",
  ].join("\n");
  assert.deepEqual(issues(text), []);
});

test("Missing antecedents are still caught", () => {
  assert.deepEqual(issues("1. A device comprising a frame.\n2. The device of claim 1, wherein the sensor is attached to the frame."),
    ["2 missing_antecedent the sensor"]);
});

test("Double introductions within a claim and across a dependency are flagged", () => {
  assert.deepEqual(issues("1. A device comprising a frame and a frame."), ["1 double_introduction a/an frame"]);
  assert.deepEqual(issues("1. A device comprising a motor.\n2. The device of claim 1, wherein a motor is brushless."),
    ["2 double_introduction a/an motor"]);
});
