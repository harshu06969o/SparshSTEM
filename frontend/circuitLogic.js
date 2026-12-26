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
