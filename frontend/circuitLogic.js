// Pure graph, topology, navigation, and shared SVG coordinate logic for SparshSTEM diagrams.

export const SCHEMATIC_VIEW_W = 400;
export const SCHEMATIC_VIEW_H = 280;

const STABLE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const BOX_TOLERANCE = 1e-9;

export function isStableId(value) {
  return typeof value === "string" && STABLE_ID_RE.test(value);
}

export function isValidNormalizedBox(box) {
  if (!Array.isArray(box) || box.length !== 4) {
    return false;
  }
  if (!box.every((value) => typeof value === "number" && Number.isFinite(value))) {
    return false;
  }
  const [x, y, width, height] = box;
  if (x < 0 || y < 0 || x > 1 || y > 1) {
    return false;
  }
  if (width <= 0 || height <= 0) {
    return false;
  }
  return x + width <= 1 + BOX_TOLERANCE && y + height <= 1 + BOX_TOLERANCE;
}

function edgeKey(a, b) {
  // Canonical undirected key ensures wire_1(a,b) and wire_x(b,a) match as the same edge.
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

function isSafePublishedAssetPath(path) {
  // Only allow same-origin allowlisted published pack asset URLs (no data:, http:, or traversal).
  return (
    typeof path === "string" &&
    path.startsWith("/api/packs/") &&
    path.includes("/assets/") &&
    !path.includes("..") &&
    !/^[a-z][a-z0-9+.-]*:/i.test(path)
  );
}

function findAuthorisedRasterAsset(pack) {
  if (!pack || !Array.isArray(pack.assets)) {
    return null;
  }
  return (
    pack.assets.find(
      (asset) =>
        asset &&
        asset.kind === "image" &&
        asset.mediaType === "image/png" &&
        isSafePublishedAssetPath(asset.path)
    ) ?? null
  );
}

export function buildCircuitModel(diagram, pack = null) {
  const issues = [];
  const partsById = new Map();
  const invalidBoxIds = new Set();

  for (const part of diagram?.parts ?? []) {
    if (!part || !isStableId(part.id)) {
      issues.push("missing_or_invalid_part_id");
      continue;
    }
    if (partsById.has(part.id)) {
      issues.push(`duplicate_part_id:${part.id}`);
      continue;
    }
    if (!isValidNormalizedBox(part.box)) {
      invalidBoxIds.add(part.id);
      issues.push(`invalid_box:${part.id}`);
    }
    partsById.set(part.id, part);
  }

  const validLinks = [];
  const omittedLinks = [];
  const seenLinkIds = new Set();
  const edgeMap = new Map();
  const adjacency = new Map([...partsById.keys()].map((id) => [id, []]));

  for (const link of diagram?.links ?? []) {
    if (!link || !isStableId(link.id) || seenLinkIds.has(link.id)) {
      omittedLinks.push(link);
      issues.push("invalid_or_duplicate_link_id");
      continue;
    }
    seenLinkIds.add(link.id);

    if (!isStableId(link.fromId) || !isStableId(link.toId)) {
      omittedLinks.push(link);
      issues.push(`invalid_link_endpoint:${link.id}`);
      continue;
    }
    if (link.fromId === link.toId) {
      omittedLinks.push(link);
      issues.push(`self_link:${link.id}`);
      continue;
    }
    if (!partsById.has(link.fromId) || !partsById.has(link.toId)) {
      omittedLinks.push(link);
      issues.push(`unknown_node:${link.id}`);
      continue;
    }
    const key = edgeKey(link.fromId, link.toId);
    if (edgeMap.has(key)) {
      omittedLinks.push(link);
      issues.push(`duplicate_link:${link.id}`);
      continue;
    }

    edgeMap.set(key, link);
    validLinks.push(link);
    adjacency.get(link.fromId).push({ neighborId: link.toId, link });
    adjacency.get(link.toId).push({ neighborId: link.fromId, link });
  }

  const route = deriveRoute(diagram?.traversal, partsById, edgeMap, issues);
  const topology = detectTopology(partsById, adjacency, validLinks, omittedLinks.length);
  const isClosedLoop =
    route.length >= 3 && edgeMap.has(edgeKey(route[route.length - 1], route[0]));
  const closingLink = isClosedLoop
    ? edgeMap.get(edgeKey(route[route.length - 1], route[0]))
    : null;

  const requestedLayout = diagram?.layoutMode ?? null;
  const rasterAsset =
    requestedLayout === "authorised_raster" ? findAuthorisedRasterAsset(pack) : null;
  const hasAnyValidBox = [...partsById.keys()].some((id) => !invalidBoxIds.has(id));

  // Choose visual mode honestly: never invent wire routes or force unfamiliar layouts into sample template.
  let viewMode = "accessible_list_only";
  let schematic = null;
  if (requestedLayout === "authorised_raster" && rasterAsset && hasAnyValidBox) {
    viewMode = "authorised_raster";
  } else if (
    (requestedLayout === null || requestedLayout === "simple_series_loop") &&
    topology === "verified_series_loop" &&
    invalidBoxIds.size === 0
  ) {
    schematic = buildSampleSchematic(partsById, validLinks);
    if (schematic !== null) {
      viewMode = "simple_series_loop";
    }
  }

  return {
    partsById,
    validLinks,
    omittedLinkCount: omittedLinks.length,
    adjacency,
    edgeMap,
    route,
    isClosedLoop,
    closingLink,
    topology,
    issues,
    schematic,
    rasterAsset: viewMode === "authorised_raster" ? rasterAsset : null,
    viewMode,
    isSampleSchematic: viewMode === "simple_series_loop",
  };
}

function deriveRoute(rawTraversal, partsById, edgeMap, issues) {
  // Always derive navigation from stable IDs and verified links, never from parts array order.
  if (!Array.isArray(rawTraversal) || rawTraversal.length === 0) {
    issues.push("empty_traversal");
    return [...partsById.keys()].sort();
  }

  const seen = new Set();
  const validIds = [];
  for (const id of rawTraversal) {
    if (!partsById.has(id) || seen.has(id)) {
      issues.push(`bad_traversal_id:${String(id)}`);
      continue;
    }
    seen.add(id);
    validIds.push(id);
  }

  let hasBrokenStep = validIds.length !== partsById.size;
  for (let i = 0; i < validIds.length - 1; i += 1) {
    if (!edgeMap.has(edgeKey(validIds[i], validIds[i + 1]))) {
      hasBrokenStep = true;
      issues.push(`broken_traversal_step:${validIds[i]}->${validIds[i + 1]}`);
    }
  }

  if (hasBrokenStep) {
    // Include any unreferenced valid IDs in deterministic ID order without inventing edges.
    const extras = [...partsById.keys()].filter((id) => !seen.has(id)).sort();
    return [...validIds, ...extras];
  }
  return validIds;
}

function detectTopology(partsById, adjacency, validLinks, omittedLinkCount) {
  if (omittedLinkCount > 0 || partsById.size < 3 || validLinks.length !== partsById.size) {
    return "unknown_layout";
  }
  for (const neighbors of adjacency.values()) {
    if (neighbors.length !== 2) {
      return "unknown_layout";
    }
  }

  // Confirm all parts form one connected component (not two separate loops).
  const startId = partsById.keys().next().value;
  const visited = new Set([startId]);
  const stack = [startId];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of adjacency.get(current) ?? []) {
      if (!visited.has(entry.neighborId)) {
        visited.add(entry.neighborId);
        stack.push(entry.neighborId);
      }
    }
  }

  return visited.size === partsById.size ? "verified_series_loop" : "unknown_layout";
}

export function getNeighbors(model, partId) {
  const entries = model.adjacency.get(partId) ?? [];
  return entries
    .map(({ neighborId, link }) => ({
      part: model.partsById.get(neighborId),
      link,
    }))
    .filter((entry) => Boolean(entry.part));
}

export function getLinkBetween(model, fromId, toId) {
  if (!fromId || !toId) {
    return null;
  }
  return model.edgeMap.get(edgeKey(fromId, toId)) ?? null;
}

export function getStepTransition(model, currentIndex, loopCompleted, delta) {
  const count = model.route.length;
  if (count === 0) {
    return { nextIndex: 0, loopCompleted: false, link: null, changed: false };
  }

  if (delta > 0) {
    if (loopCompleted) {
      // Stop once the closed loop has returned to the starting part.
      return { nextIndex: 0, loopCompleted: true, link: null, changed: false };
    }
    if (currentIndex < count - 1) {
      const fromId = model.route[currentIndex];
      const toId = model.route[currentIndex + 1];
      return {
        nextIndex: currentIndex + 1,
        loopCompleted: false,
        link: getLinkBetween(model, fromId, toId),
        changed: true,
      };
    }
    if (model.isClosedLoop) {
      return {
        nextIndex: 0,
        loopCompleted: true,
        link: model.closingLink,
        changed: true,
      };
    }
    return { nextIndex: currentIndex, loopCompleted: false, link: null, changed: false };
  }

  if (delta < 0) {
    if (loopCompleted) {
      const lastIndex = count - 1;
      return {
        nextIndex: lastIndex,
        loopCompleted: false,
        link: model.closingLink,
        changed: true,
      };
    }
    if (currentIndex > 0) {
      const fromId = model.route[currentIndex];
      const toId = model.route[currentIndex - 1];
      return {
        nextIndex: currentIndex - 1,
        loopCompleted: false,
        link: getLinkBetween(model, fromId, toId),
        changed: true,
      };
    }
  }

  return { nextIndex: currentIndex, loopCompleted, link: null, changed: false };
}

function toViewRect(box) {
  const [nx, ny, nw, nh] = box;
  const x = nx * SCHEMATIC_VIEW_W;
  const y = ny * SCHEMATIC_VIEW_H;
  const width = nw * SCHEMATIC_VIEW_W;
  const height = nh * SCHEMATIC_VIEW_H;
  return { x, y, width, height, cx: x + width / 2, cy: y + height / 2 };
}

function buildSampleSchematic(partsById, validLinks) {
  if (partsById.size !== 4) {
    return null;
  }
  const byKind = new Map();
  for (const part of partsById.values()) {
    byKind.set(part.kind, part);
  }
  const cell = byKind.get("cell");
  const keyPart = byKind.get("switch");
  const bulb = byKind.get("bulb");
  const ammeter = byKind.get("ammeter");
  if (!cell || !keyPart || !bulb || !ammeter) {
    return null;
  }

  // Shared coordinate system for hit regions, symbols, visible labels, and wire terminals.
  const cellRect = toViewRect(cell.box);
  const keyRect = toViewRect(keyPart.box);
  const bulbRect = toViewRect(bulb.box);
  const ammeterRect = toViewRect(ammeter.box);

  // Cell plates are separated by a true 14-unit gap: negative plate at cx-7, positive at cx+7.
  const nodes = {
    [cell.id]: {
      part: cell,
      rect: cellRect,
      labelPos: { x: cellRect.cx, y: cellRect.y - 12 },
      terminals: {
        left: { x: cellRect.cx - 7, y: cellRect.cy },
        right: { x: cellRect.cx + 7, y: cellRect.cy },
      },
      gapWidth: 14,
    },
    [keyPart.id]: {
      part: keyPart,
      rect: keyRect,
      labelPos: { x: keyRect.cx, y: keyRect.y - 12 },
      terminals: {
        left: { x: keyRect.cx - 22, y: keyRect.cy },
        right: { x: keyRect.cx + 22, y: keyRect.cy },
      },
      gapWidth: 44,
    },
    [bulb.id]: {
      part: bulb,
      rect: bulbRect,
      labelPos: { x: bulbRect.cx, y: bulbRect.y + bulbRect.height + 18 },
      terminals: {
        left: { x: bulbRect.cx - 22, y: bulbRect.cy },
        right: { x: bulbRect.cx + 22, y: bulbRect.cy },
      },
      gapWidth: 44,
    },
    [ammeter.id]: {
      part: ammeter,
      rect: ammeterRect,
      labelPos: { x: ammeterRect.cx, y: ammeterRect.y + ammeterRect.height + 18 },
      terminals: {
        left: { x: ammeterRect.cx - 22, y: ammeterRect.cy },
        right: { x: ammeterRect.cx + 22, y: ammeterRect.cy },
      },
      gapWidth: 44,
    },
  };

  // Ensure the bulb is in series (no short circuit directly connecting cell and bulb).
  const linkLookup = new Map(
    validLinks.map((link) => [edgeKey(link.fromId, link.toId), link])
  );
  if (linkLookup.has(edgeKey(cell.id, bulb.id))) {
    return null;
  }

  const leftRailX = Math.min(cellRect.x, ammeterRect.x) - 12;
  const rightRailX = Math.max(keyRect.x + keyRect.width, bulbRect.x + bulbRect.width) + 12;

  const wireDefs = [
    {
      from: cell.id,
      to: keyPart.id,
      points: [nodes[cell.id].terminals.right, nodes[keyPart.id].terminals.left],
    },
    {
      from: keyPart.id,
      to: bulb.id,
      points: [
        nodes[keyPart.id].terminals.right,
        { x: rightRailX, y: keyRect.cy },
        { x: rightRailX, y: bulbRect.cy },
        nodes[bulb.id].terminals.right,
      ],
    },
    {
      from: bulb.id,
      to: ammeter.id,
      points: [nodes[bulb.id].terminals.left, nodes[ammeter.id].terminals.right],
    },
    {
      from: ammeter.id,
      to: cell.id,
      points: [
        nodes[ammeter.id].terminals.left,
        { x: leftRailX, y: ammeterRect.cy },
        { x: leftRailX, y: cellRect.cy },
        nodes[cell.id].terminals.left,
      ],
    },
  ];

  const wires = [];
  for (const def of wireDefs) {
    const link = linkLookup.get(edgeKey(def.from, def.to));
    if (!link) {
      return null;
    }
    const pathD = def.points
      .map((pt, index) => `${index === 0 ? "M" : "L"} ${pt.x} ${pt.y}`)
      .join(" ");
    wires.push({
      link,
      fromId: def.from,
      toId: def.to,
      start: def.points[0],
      end: def.points[def.points.length - 1],
      pathD,
    });
  }

  return {
    viewWidth: SCHEMATIC_VIEW_W,
    viewHeight: SCHEMATIC_VIEW_H,
    nodes,
    orderedNodeIds: [cell.id, keyPart.id, bulb.id, ammeter.id],
    wires,
  };
}

export function isValidPolyline(polyline) {
  if (!Array.isArray(polyline) || polyline.length < 2) {
    return false;
  }
  return polyline.every(
    (pt) =>
      Array.isArray(pt) &&
      pt.length === 2 &&
      typeof pt[0] === "number" &&
      typeof pt[1] === "number" &&
      Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1]) &&
      pt[0] >= 0 &&
      pt[0] <= 1 &&
      pt[1] >= 0 &&
      pt[1] <= 1
  );
}

export function normalizeContentRectPoint(clientX, clientY, rect, computedStyle = null) {
  // Subtract border and padding so normalized coordinates match the real inner diagram pixels.
  const borderL = parseFloat(computedStyle?.borderLeftWidth) || 0;
  const borderR = parseFloat(computedStyle?.borderRightWidth) || 0;
  const borderT = parseFloat(computedStyle?.borderTopWidth) || 0;
  const borderB = parseFloat(computedStyle?.borderBottomWidth) || 0;
  const padL = parseFloat(computedStyle?.paddingLeft) || 0;
  const padR = parseFloat(computedStyle?.paddingRight) || 0;
  const padT = parseFloat(computedStyle?.paddingTop) || 0;
  const padB = parseFloat(computedStyle?.paddingBottom) || 0;

  const contentLeft = rect.left + borderL + padL;
  const contentTop = rect.top + borderT + padT;
  const contentWidth = rect.width - borderL - borderR - padL - padR;
  const contentHeight = rect.height - borderT - borderB - padT - padB;
  if (!(contentWidth > 0) || !(contentHeight > 0)) {
    return { x: 0, y: 0, inside: false };
  }

  const rawX = (clientX - contentLeft) / contentWidth;
  const rawY = (clientY - contentTop) / contentHeight;
  const inside = rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1;
  return {
    x: Math.max(0, Math.min(1, rawX)),
    y: Math.max(0, Math.min(1, rawY)),
    inside,
  };
}

export function describeBoxLocation(box, uiLang = "hi") {
  if (!isValidNormalizedBox(box)) {
    return null;
  }
  const cx = box[0] + box[2] / 2;
  const cy = box[1] + box[3] / 2;
  const vKey = cy < 0.36 ? "top" : cy > 0.64 ? "bottom" : "middle";
  const hKey = cx < 0.36 ? "left" : cx > 0.64 ? "right" : "center";

  if (uiLang === "hi") {
    if (vKey === "middle" && hKey === "center") return "मध्य भाग";
    const vText = vKey === "top" ? "ऊपर" : vKey === "bottom" ? "नीचे" : "मध्य";
    const hText = hKey === "left" ? "बाएँ" : hKey === "right" ? "दाएँ" : "बीच";
    return `${vText}-${hText}`;
  }
  if (vKey === "middle" && hKey === "center") return "center";
  return `${vKey}-${hKey}`;
}

export function describeDirectionBetweenParts(fromPart, toPart, uiLang = "hi") {
  // Only give a directional hint when both normalized boxes are valid and sufficiently separated.
  if (!isValidNormalizedBox(fromPart?.box) || !isValidNormalizedBox(toPart?.box)) {
    return null;
  }
  const dx = toPart.box[0] + toPart.box[2] / 2 - (fromPart.box[0] + fromPart.box[2] / 2);
  const dy = toPart.box[1] + toPart.box[3] / 2 - (fromPart.box[1] + fromPart.box[3] / 2);
  const dist = Math.hypot(dx, dy);
  if (dist < 0.08) {
    return null;
  }
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  if (horizontal) {
    if (uiLang === "hi") return dx > 0 ? "दाईं ओर" : "बाईं ओर";
    return dx > 0 ? "to the right" : "to the left";
  }
  if (uiLang === "hi") return dy > 0 ? "नीचे की ओर" : "ऊपर की ओर";
  return dy > 0 ? "downward" : "upward";
}

function pointToSegmentDistance(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-12) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

export function hitTestSpatialPoint(model, nx, ny, wireTolerance = 0.035) {
  if (!model || !Number.isFinite(nx) || !Number.isFinite(ny)) {
    return null;
  }
  const partCandidates = [];
  for (const part of model.partsById.values()) {
    if (!isValidNormalizedBox(part.box)) {
      continue;
    }
    const [x, y, w, h] = part.box;
    if (nx >= x && nx <= x + w && ny >= y && ny <= y + h) {
      const cx = x + w / 2;
      const cy = y + h / 2;
      const priority = typeof part.priority === "number" && Number.isFinite(part.priority) ? part.priority : 0;
      partCandidates.push({
        part,
        priority,
        centerDist: Math.hypot(nx - cx, ny - cy),
        area: w * h,
      });
    }
  }

  if (partCandidates.length > 0) {
    // Resolve overlaps by reviewed priority first, then nearest center, smallest area, and stable ID.
    partCandidates.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      if (Math.abs(a.centerDist - b.centerDist) > 1e-9) return a.centerDist - b.centerDist;
      if (Math.abs(a.area - b.area) > 1e-9) return a.area - b.area;
      return a.part.id.localeCompare(b.part.id);
    });
    return { type: "part", part: partCandidates[0].part, overlapCount: partCandidates.length };
  }

  // Only trace precise wire paths when a reviewed, approved polyline exists.
  let bestWire = null;
  for (const link of model.validLinks ?? []) {
    if (!link.pathApproved || !isValidPolyline(link.polyline)) {
      continue;
    }
    let minDist = Infinity;
    for (let i = 0; i < link.polyline.length - 1; i += 1) {
      const [ax, ay] = link.polyline[i];
      const [bx, by] = link.polyline[i + 1];
      minDist = Math.min(minDist, pointToSegmentDistance(nx, ny, ax, ay, bx, by));
    }
    if (minDist <= wireTolerance && (!bestWire || minDist < bestWire.distance)) {
      bestWire = {
        type: "wire",
        link,
        distance: minDist,
        fromPart: model.partsById.get(link.fromId) ?? null,
        toPart: model.partsById.get(link.toId) ?? null,
      };
    }
  }
  return bestWire;
}

export function getUnexploredPartIds(model, visitedIds) {
  return (model?.route ?? []).filter((id) => !visitedIds?.has(id));
}

export function createSpatialEventGuard(throttleMs = 450) {
  let lastTargetKey = null;
  let lastAnnouncedAt = -Infinity;

  return {
    evaluate(targetKey, nowMs) {
      if (!targetKey) {
        return { shouldAnnounce: false, shouldVibrate: false, targetKey: null };
      }
      if (targetKey === lastTargetKey) {
        return { shouldAnnounce: false, shouldVibrate: false, targetKey };
      }
      if (nowMs - lastAnnouncedAt < throttleMs) {
        return { shouldAnnounce: false, shouldVibrate: false, targetKey };
      }
      lastTargetKey = targetKey;
      lastAnnouncedAt = nowMs;
      return { shouldAnnounce: true, shouldVibrate: true, targetKey };
    },
    reset() {
      lastTargetKey = null;
      lastAnnouncedAt = -Infinity;
    },
  };
}

export function evaluateSeriesSwitchExperiment(model, switchState = "closed") {
  // Deterministic offline evaluator restricted strictly to validated 1-cell series loops.
  if (!model || !model.partsById) {
    return { eligible: false, reason: "broken_graph", usesTeachingVariant: false };
  }
  if (model.omittedLinkCount > 0 || model.topology !== "verified_series_loop") {
    return { eligible: false, reason: "unsupported_topology", usesTeachingVariant: false };
  }

  const parts = [...model.partsById.values()];
  const cells = parts.filter((p) => p.kind === "cell");
  const bulbs = parts.filter((p) => p.kind === "bulb");
  const switches = parts.filter((p) => p.kind === "switch");

  if (cells.length !== 1 || bulbs.length !== 1) {
    return { eligible: false, reason: "missing_cell_or_bulb", usesTeachingVariant: false };
  }

  const cell = cells[0];
  const bulb = bulbs[0];
  if (getLinkBetween(model, cell.id, bulb.id)) {
    // Refuse to simulate a short circuit directly across the cell and bulb.
    return { eligible: false, reason: "short_circuit_refused", usesTeachingVariant: false };
  }

  if (switches.length !== 1) {
    return { eligible: false, reason: "missing_switch", usesTeachingVariant: false };
  }

  const keyPart = switches[0];
  const normalizedState = switchState === "open" ? "open" : "closed";
  const orderedFromCell = rotateRouteToStart(model.route, cell.id);
  const breakIndex = orderedFromCell.indexOf(keyPart.id);

  if (normalizedState === "open") {
    const traceUntilBreak =
      breakIndex >= 0 ? orderedFromCell.slice(0, breakIndex + 1) : [cell.id, keyPart.id];
    return {
      eligible: true,
      reason: null,
      switchPartId: keyPart.id,
      cellPartId: cell.id,
      bulbPartId: bulb.id,
      switchState: "open",
      steadyCurrent: "none",
      lampState: "off",
      breakPartId: keyPart.id,
      stoppedAtBreak: true,
      traceOrder: traceUntilBreak,
      explanationHi:
        "कुंजी खुली होने से परिपथ टूट गया है। इस आदर्श श्रेणी लूप में कोई स्थिर विद्युत धारा नहीं बहती, इसलिए बल्ब बुझ जाता है।",
      explanationEn:
        "The open key breaks the path. There is no steady current in this ideal series loop, so the bulb goes out.",
    };
  }

  return {
    eligible: true,
    reason: null,
    switchPartId: keyPart.id,
    cellPartId: cell.id,
    bulbPartId: bulb.id,
    switchState: "closed",
    steadyCurrent: "present_qualitative",
    lampState: "lit",
    breakPartId: null,
    stoppedAtBreak: false,
    traceOrder: orderedFromCell,
    explanationHi:
      "बंद कुंजी परिपथ को पूरा करती है, इसलिए इस आदर्श श्रेणी लूप में स्थिर विद्युत धारा बहती है और बल्ब जलता है। (कोई धारा मान काल्पनिक रूप से नहीं दिया गया है।)",
    explanationEn:
      "The closed key completes the loop, so a steady current flows in this ideal series circuit and the bulb lights up (qualitative state; no current magnitude invented).",
  };
}

function rotateRouteToStart(route, startId) {
  const idx = route.indexOf(startId);
  if (idx <= 0) {
    return [...route];
  }
  return [...route.slice(idx), ...route.slice(0, idx)];
}

export function buildOriginalTeachingVariantPack() {
  // Explicit separate teaching variant used ONLY when an approved source has no switch.
  return {
    id: "sparshstem-teaching-variant-switch-loop",
    provenance: "original_demo",
    source: "SparshSTEM original teaching variant (separate from textbook source drawing).",
    diagram: {
      id: "diagram-teaching-variant-switch",
      titleHi: "मूल शिक्षण रूपांतरण (बंद/खुली कुंजी अभ्यास)",
      altHi: "विद्युत सेल, कुंजी, बल्ब और एमीटर एक श्रेणी लूप में जुड़े हैं।",
      layoutMode: "simple_series_loop",
      parts: [
        {
          id: "cell_v",
          kind: "cell",
          nameHi: "विद्युत सेल",
          nameEn: "Electric cell",
          explanationHi: "विभवांतर बनाता है।",
          box: [0.08, 0.14, 0.3, 0.2],
        },
        {
          id: "key_v",
          kind: "switch",
          nameHi: "कुंजी (स्विच)",
          nameEn: "Key (switch)",
          explanationHi: "खुलने पर परिपथ टूट जाता है और बंद रहने पर पूरा होता है।",
          box: [0.62, 0.14, 0.3, 0.2],
        },
        {
          id: "bulb_v",
          kind: "bulb",
          nameHi: "विद्युत बल्ब",
          nameEn: "Electric bulb",
          explanationHi: "स्थिर धारा गुजरने पर प्रकाश देता है।",
          box: [0.62, 0.64, 0.3, 0.2],
        },
        {
          id: "ammeter_v",
          kind: "ammeter",
          nameHi: "एमीटर",
          nameEn: "Ammeter",
          explanationHi: "एमीटर विद्युत धारा मापता है।",
          box: [0.08, 0.64, 0.3, 0.2],
        },
      ],
      links: [
        { id: "vw_1", fromId: "cell_v", toId: "key_v", labelHi: "सेल से कुंजी तक" },
        { id: "vw_2", fromId: "key_v", toId: "bulb_v", labelHi: "कुंजी से बल्ब तक" },
        { id: "vw_3", fromId: "bulb_v", toId: "ammeter_v", labelHi: "बल्ब से एमीटर तक" },
        { id: "vw_4", fromId: "ammeter_v", toId: "cell_v", labelHi: "एमीटर से सेल तक" },
      ],
      traversal: ["cell_v", "key_v", "bulb_v", "ammeter_v"],
    },
  };
}
