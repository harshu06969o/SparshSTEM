// Node regression tests for order-independent navigation, unknown layouts, and SVG geometry.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildCircuitModel,
  getNeighbors,
  getStepTransition,
} from "./circuitLogic.js";

const samplePack = JSON.parse(
  readFileSync(new URL("../backend/sample.json", import.meta.url), "utf8")
);
const circuitSource = readFileSync(new URL("./Circuit.jsx", import.meta.url), "utf8");

test("reordering JSON parts array preserves route, links, and schematic polarity", () => {
  const baseline = buildCircuitModel(samplePack.diagram);
  const shuffledDiagram = structuredClone(samplePack.diagram);
  shuffledDiagram.parts = [
    shuffledDiagram.parts[2], // bulb_1
    shuffledDiagram.parts[3], // ammeter_1
    shuffledDiagram.parts[1], // key_1
    shuffledDiagram.parts[0], // cell_1
  ];
  const shuffled = buildCircuitModel(shuffledDiagram);

  assert.equal(baseline.topology, "verified_series_loop");
  assert.equal(shuffled.topology, "verified_series_loop");
  assert.deepEqual(shuffled.route, ["cell_1", "key_1", "bulb_1", "ammeter_1"]);
  assert.deepEqual(shuffled.route, baseline.route);
  assert.equal(shuffled.isClosedLoop, true);
  assert.equal(shuffled.omittedLinkCount, 0);

  // Confirm the cell plates have a real empty wire gap (wire_4 ends left of plate, wire_1 starts right).
  const wireToKey = shuffled.schematic.wires.find((w) => w.link.id === "wire_1");
  const wireFromAmmeter = shuffled.schematic.wires.find((w) => w.link.id === "wire_4");
  const cellNode = shuffled.schematic.nodes.cell_1;
  assert.equal(wireFromAmmeter.end.x, cellNode.terminals.left.x);
  assert.equal(wireToKey.start.x, cellNode.terminals.right.x);
  assert.ok(wireToKey.start.x - wireFromAmmeter.end.x >= 12);
});

test("unknown node, out-of-bounds box, and broken link omit uncertain relations safely", () => {
  const broken = structuredClone(samplePack.diagram);
  broken.parts[0].box = [-0.2, 0.14, 0.3, 0.2];
  broken.links[1].toId = "ghost_node";

  const model = buildCircuitModel(broken);
  assert.equal(model.topology, "unknown_layout");
  assert.equal(model.isSampleSchematic, false);
  assert.equal(model.schematic, null);
  assert.equal(model.omittedLinkCount, 1);
  assert.ok(model.issues.some((issue) => issue.startsWith("invalid_box:")));
  assert.ok(model.issues.some((issue) => issue.startsWith("unknown_node:")));

  // key_1 must not list ghost_node as a verified neighbor.
  const keyNeighbors = getNeighbors(model, "key_1").map((entry) => entry.part.id);
  assert.deepEqual(keyNeighbors, ["cell_1"]);
});

test("closed loop traverses back to the first part, reports completion, and stops", () => {
  const model = buildCircuitModel(samplePack.diagram);
  let index = 0;
  let completed = false;
  const visited = [];

  for (let step = 0; step < 4; step += 1) {
    const move = getStepTransition(model, index, completed, 1);
    assert.equal(move.changed, true);
    index = move.nextIndex;
    completed = move.loopCompleted;
    visited.push({ partId: model.route[index], completed, linkId: move.link?.id });
  }

  assert.deepEqual(visited, [
    { partId: "key_1", completed: false, linkId: "wire_1" },
    { partId: "bulb_1", completed: false, linkId: "wire_2" },
    { partId: "ammeter_1", completed: false, linkId: "wire_3" },
    { partId: "cell_1", completed: true, linkId: "wire_4" },
  ]);

  // Further Next presses stay stopped once the loop finishes.
  const stopped = getStepTransition(model, index, completed, 1);
  assert.equal(stopped.changed, false);
  assert.equal(stopped.loopCompleted, true);

  // Previous cleanly steps back to ammeter_1.
  const back = getStepTransition(model, index, completed, -1);
  assert.equal(back.changed, true);
  assert.equal(back.nextIndex, 3);
  assert.equal(back.loopCompleted, false);
});

test("Circuit.jsx uses semantic list outside aria-hidden SVG with zero drag handlers", () => {
  assert.match(circuitSource, /<ol className="part-picker-list">/);
  assert.match(circuitSource, /aria-hidden="true"/);
  assert.doesNotMatch(circuitSource, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(circuitSource, /draggable|onDrag|onPointerMove/i);
  assert.match(circuitSource, /onReplayText/);
  assert.match(circuitSource, /onReturnToOverview/);
});
