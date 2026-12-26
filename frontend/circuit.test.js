// Node regression tests for order-independent navigation, unknown layouts, and SVG geometry.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildCircuitModel,
  buildOriginalTeachingVariantPack,
  createSpatialEventGuard,
  describeBoxLocation,
  describeDirectionBetweenParts,
  evaluateSeriesSwitchExperiment,
  getNeighbors,
  getStepTransition,
  getUnexploredPartIds,
  hitTestSpatialPoint,
  normalizeContentRectPoint,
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

test("Circuit.jsx uses semantic list outside aria-hidden SVG and keeps spatial mode opt-in", () => {
  assert.match(circuitSource, /<ol className="part-picker-list">/);
  assert.match(circuitSource, /aria-hidden="true"/);
  assert.doesNotMatch(circuitSource, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(circuitSource, /onDrag|draggable=\{true\}/i);
  assert.match(circuitSource, /useState\(false\)/);
  assert.match(circuitSource, /navigator\.vibrate\(0\)/);
  assert.match(circuitSource, /onReplayText/);
  assert.match(circuitSource, /onReturnToOverview/);
});

test("spatial content-rect math, overlap priority, approved polylines, throttle, and direction guard", () => {
  // Accounts for padding and border offsets across portrait and rotated landscape dimensions.
  const paddedPortrait = { left: 20, top: 10, width: 220, height: 420 };
  const style = {
    borderLeftWidth: "2px",
    borderRightWidth: "2px",
    borderTopWidth: "2px",
    borderBottomWidth: "2px",
    paddingLeft: "8px",
    paddingRight: "8px",
    paddingTop: "8px",
    paddingBottom: "8px",
  };
  const edgeStart = normalizeContentRectPoint(30, 20, paddedPortrait, style);
  assert.equal(edgeStart.inside, true);
  assert.equal(edgeStart.x, 0);
  assert.equal(edgeStart.y, 0);

  const edgeEnd = normalizeContentRectPoint(230, 420, paddedPortrait, style);
  assert.equal(edgeEnd.inside, true);
  assert.equal(edgeEnd.x, 1);
  assert.equal(edgeEnd.y, 1);

  const outside = normalizeContentRectPoint(25, 20, paddedPortrait, style);
  assert.equal(outside.inside, false);

  const rotatedLandscape = { left: 0, top: 0, width: 800, height: 360 };
  const midRotated = normalizeContentRectPoint(400, 180, rotatedLandscape, null);
  assert.equal(midRotated.x, 0.5);
  assert.equal(midRotated.y, 0.5);

  // Overlap resolution: higher reviewed priority wins even if another box also covers point.
  const spatialDiagram = {
    id: "diag_spatial_test",
    titleHi: "स्थानिक परीक्षण",
    altHi: "ओवरलैप परीक्षण",
    layoutMode: "accessible_list_only",
    parts: [
      {
        id: "base_box",
        kind: "bulb",
        nameHi: "बल्ब",
        nameEn: "Bulb",
        explanationHi: "प्रकाश देता है।",
        box: [0.1, 0.1, 0.5, 0.5],
        priority: 1,
      },
      {
        id: "top_box",
        kind: "ammeter",
        nameHi: "एमीटर",
        nameEn: "Ammeter",
        explanationHi: "धारा मापता है।",
        box: [0.2, 0.2, 0.3, 0.3],
        priority: 10,
      },
    ],
    links: [
      {
        id: "wire_unapproved",
        fromId: "base_box",
        toId: "top_box",
        labelHi: "अस्वीकृत तार",
        polyline: [[0.65, 0.2], [0.9, 0.2]],
        pathApproved: false,
      },
    ],
    traversal: ["base_box", "top_box"],
  };
  const modelNoApproved = buildCircuitModel(spatialDiagram);
  assert.equal(hitTestSpatialPoint(modelNoApproved, 0.3, 0.3)?.part.id, "top_box");
  // Unapproved wire path must NOT be traceable.
  assert.equal(hitTestSpatialPoint(modelNoApproved, 0.75, 0.2), null);

  // Once approved, exact polyline hit succeeds within tolerance.
  const approvedDiagram = structuredClone(spatialDiagram);
  approvedDiagram.links[0].pathApproved = true;
  approvedDiagram.links[0].labelHi = "स्वीकृत तार";
  const modelApproved = buildCircuitModel(approvedDiagram);
  const wireHit = hitTestSpatialPoint(modelApproved, 0.75, 0.21);
  assert.equal(wireHit?.type, "wire");
  assert.equal(wireHit?.link.id, "wire_unapproved");

  // Throttle & duplicate suppression avoid rapid repeated audio or vibration loops.
  const guard = createSpatialEventGuard(450);
  assert.equal(guard.evaluate("part:base_box", 1000).shouldAnnounce, true);
  assert.equal(guard.evaluate("part:base_box", 1600).shouldAnnounce, false);
  assert.equal(guard.evaluate("part:top_box", 1200).shouldAnnounce, false);
  assert.equal(guard.evaluate("part:top_box", 1500).shouldAnnounce, true);
  guard.reset();
  assert.equal(guard.evaluate("part:top_box", 1550).shouldAnnounce, true);

  // Direction hint omitted when boxes are overlapping/too close; region helper works cleanly.
  assert.equal(describeBoxLocation([0.08, 0.14, 0.3, 0.2], "en"), "top-left");
  assert.equal(
    describeDirectionBetweenParts(
      { box: [0.2, 0.2, 0.2, 0.2] },
      { box: [0.22, 0.22, 0.2, 0.2] },
      "en"
    ),
    null
  );
  assert.equal(
    describeDirectionBetweenParts(
      { box: [0.1, 0.1, 0.2, 0.2] },
      { box: [0.7, 0.1, 0.2, 0.2] },
      "en"
    ),
    "to the right"
  );
  assert.deepEqual(
    getUnexploredPartIds(modelApproved, new Set(["base_box"])),
    ["top_box"]
  );
});

test("authorised_raster renders overlays without invented wires and rejects unsafe asset URLs", () => {
  const unfamiliarDiagram = {
    id: "diagram_pack_abc_v1",
    titleHi: "अपरिचित आरेख",
    altHi: "दो भागों वाला आरेख",
    layoutMode: "authorised_raster",
    parts: [
      {
        id: "cell_1",
        kind: "cell",
        nameHi: "विद्युत सेल",
        nameEn: "Electric cell",
        explanationHi: "विभवांतर बनाता है।",
        box: [0.1, 0.2, 0.25, 0.3],
      },
      {
        id: "bulb_1",
        kind: "bulb",
        nameHi: "विद्युत बल्ब",
        nameEn: "Electric bulb",
        explanationHi: "प्रकाश देता है।",
        box: [0.6, 0.2, 0.25, 0.3],
      },
    ],
    links: [
      {
        id: "conn_1",
        fromId: "cell_1",
        toId: "bulb_1",
        labelHi: "तार 1: सेल से बल्ब तक",
      },
    ],
    traversal: ["cell_1", "bulb_1"],
  };

  const safePack = {
    assets: [
      {
        id: "asset_0123456789abcdef",
        kind: "image",
        mediaType: "image/png",
        path: "/api/packs/pack_0123456789abcdef/versions/1/assets/asset_0123456789abcdef",
        altHi: "समीक्षित आरेख",
      },
    ],
  };

  const rasterModel = buildCircuitModel(unfamiliarDiagram, safePack);
  assert.equal(rasterModel.viewMode, "authorised_raster");
  assert.equal(rasterModel.schematic, null);
  assert.equal(rasterModel.isSampleSchematic, false);
  assert.equal(rasterModel.rasterAsset.id, "asset_0123456789abcdef");

  const unsafePack = {
    assets: [
      {
        id: "asset_evil",
        kind: "image",
        mediaType: "image/png",
        path: "https://evil.example/image.png",
        altHi: "Unsafe remote image",
      },
    ],
  };
  const blockedModel = buildCircuitModel(unfamiliarDiagram, unsafePack);
  assert.equal(blockedModel.viewMode, "accessible_list_only");
  assert.equal(blockedModel.schematic, null);
  assert.equal(blockedModel.rasterAsset, null);

  const listOnlyModel = buildCircuitModel({
    ...unfamiliarDiagram,
    layoutMode: "accessible_list_only",
  });
  assert.equal(listOnlyModel.viewMode, "accessible_list_only");
  assert.equal(listOnlyModel.schematic, null);
});

test("deterministic series switch experiment handles open, closed, missing switch, branch, short, and broken graph", () => {
  const sampleModel = buildCircuitModel(samplePack.diagram);

  const closed = evaluateSeriesSwitchExperiment(sampleModel, "closed");
  assert.equal(closed.eligible, true);
  assert.equal(closed.lampState, "lit");
  assert.equal(closed.steadyCurrent, "present_qualitative");
  assert.equal(closed.stoppedAtBreak, false);
  assert.doesNotMatch(closed.explanationEn, /\d+\s*(A|amp|mA)/i);

  const opened = evaluateSeriesSwitchExperiment(sampleModel, "open");
  assert.equal(opened.eligible, true);
  assert.equal(opened.lampState, "off");
  assert.equal(opened.steadyCurrent, "none");
  assert.equal(opened.stoppedAtBreak, true);
  assert.equal(opened.breakPartId, "key_1");
  assert.deepEqual(opened.traceOrder, ["cell_1", "key_1"]);
  assert.match(opened.explanationEn, /no steady current/i);

  // Missing switch -> explicit separate teaching variant works without mutating original pack.
  const noSwitch = structuredClone(samplePack.diagram);
  noSwitch.parts[1].kind = "resistor";
  const noSwitchModel = buildCircuitModel(noSwitch);
  assert.equal(evaluateSeriesSwitchExperiment(noSwitchModel, "open").reason, "missing_switch");
  const variant = buildOriginalTeachingVariantPack();
  assert.equal(variant.provenance, "original_demo");
  assert.equal(evaluateSeriesSwitchExperiment(buildCircuitModel(variant.diagram), "open").eligible, true);

  // Short circuit refused (direct cell <-> bulb link).
  const shortDiag = structuredClone(samplePack.diagram);
  shortDiag.links = [
    { id: "w1", fromId: "cell_1", toId: "bulb_1", labelHi: "short" },
    { id: "w2", fromId: "bulb_1", toId: "key_1", labelHi: "k" },
    { id: "w3", fromId: "key_1", toId: "ammeter_1", labelHi: "a" },
    { id: "w4", fromId: "ammeter_1", toId: "cell_1", labelHi: "c" },
  ];
  shortDiag.traversal = ["cell_1", "bulb_1", "key_1", "ammeter_1"];
  assert.equal(
    evaluateSeriesSwitchExperiment(buildCircuitModel(shortDiag), "closed").reason,
    "short_circuit_refused"
  );

  // Unsupported branched graph (extra link creating degree 3) refused.
  const branched = structuredClone(samplePack.diagram);
  branched.links.push({ id: "w_branch", fromId: "cell_1", toId: "bulb_1", labelHi: "branch" });
  assert.equal(
    evaluateSeriesSwitchExperiment(buildCircuitModel(branched), "closed").reason,
    "unsupported_topology"
  );

  // Broken graph (unknown endpoint) refused.
  const broken = structuredClone(samplePack.diagram);
  broken.links[0].toId = "missing_part";
  assert.equal(
    evaluateSeriesSwitchExperiment(buildCircuitModel(broken), "closed").reason,
    "unsupported_topology"
  );

  // Missing bulb refused.
  const noBulb = structuredClone(samplePack.diagram);
  noBulb.parts[2].kind = "resistor";
  assert.equal(
    evaluateSeriesSwitchExperiment(buildCircuitModel(noBulb), "closed").reason,
    "missing_cell_or_bulb"
  );
});
