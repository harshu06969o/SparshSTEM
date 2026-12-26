// Node unit tests for V-I graph trends, y-to-pitch mapping (250-650 Hz), and edge cases.
import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_SONIFY_HZ,
  MID_SONIFY_HZ,
  MIN_SONIFY_HZ,
  WORKED_5_OHM_EXAMPLE,
  describeGraphSummary,
  detectTrendDirection,
  formatPointReadout,
  mapYToFrequencyHz,
} from "./graphLogic.js";

test("5 ohm worked example keeps I horizontal, V vertical, and exact 0.4 A / 2 V readout", () => {
  assert.equal(WORKED_5_OHM_EXAMPLE.provenance, "original_demo");
  assert.equal(WORKED_5_OHM_EXAMPLE.xUnitEn, "A");
  assert.equal(WORKED_5_OHM_EXAMPLE.yUnitEn, "V");
  assert.deepEqual(WORKED_5_OHM_EXAMPLE.points, [
    [0, 0],
    [0.2, 1],
    [0.4, 2],
    [0.6, 3],
  ]);
  assert.equal(detectTrendDirection(WORKED_5_OHM_EXAMPLE.points), "increasing");

  // Exact readout at index 2 (0.4 A, 2 V).
  const readoutHi = formatPointReadout(WORKED_5_OHM_EXAMPLE, 2, "hi");
  assert.match(readoutHi, /0\.4 A/);
  assert.match(readoutHi, /2 V/);

  // Maps y value strictly (0 -> 250 Hz, 3 -> 650 Hz).
  assert.equal(mapYToFrequencyHz(0, WORKED_5_OHM_EXAMPLE.points), MIN_SONIFY_HZ);
  assert.equal(mapYToFrequencyHz(3, WORKED_5_OHM_EXAMPLE.points), MAX_SONIFY_HZ);
  assert.ok(mapYToFrequencyHz(2, WORKED_5_OHM_EXAMPLE.points) > mapYToFrequencyHz(1, WORKED_5_OHM_EXAMPLE.points));
});

test("detects increasing, decreasing, flat, single-point, zero-range, missing, and qualitative series", () => {
  const decreasing = [[0, 6], [1, 4], [2, 2]];
  assert.equal(detectTrendDirection(decreasing), "decreasing");
  assert.equal(mapYToFrequencyHz(6, decreasing), MAX_SONIFY_HZ);
  assert.equal(mapYToFrequencyHz(2, decreasing), MIN_SONIFY_HZ);
  assert.match(
    describeGraphSummary({ titleHi: "घटता आरेख", xLabelHi: "x", yLabelHi: "y", points: decreasing }, "hi"),
    /घटता रुझान/
  );

  const flat = [[0, 5], [1, 5], [2, 5]];
  assert.equal(detectTrendDirection(flat), "flat");
  assert.equal(mapYToFrequencyHz(5, flat), MID_SONIFY_HZ);
  assert.match(
    describeGraphSummary({ titleHi: "समतल आरेख", xLabelHi: "x", yLabelHi: "y", points: flat }, "hi"),
    /स्थिर या समतल/
  );

  const onePoint = [[0.4, 2]];
  assert.equal(detectTrendDirection(onePoint), "single_point");
  assert.equal(mapYToFrequencyHz(2, onePoint), MID_SONIFY_HZ);

  assert.equal(detectTrendDirection([]), "missing");
  assert.equal(detectTrendDirection([[1, NaN], [2, Infinity]]), "missing");

  const qualSummary = describeGraphSummary(
    { titleHi: "स्केच", xLabelHi: "I", yLabelHi: "V", isQualitative: true, points: [] },
    "hi"
  );
  assert.match(qualSummary, /गुणात्मक/);
});
