// Pure validation, trend detection, pitch mapping (250-650 Hz), and 5-ohm V-I worked example.

export const MIN_SONIFY_HZ = 250;
export const MAX_SONIFY_HZ = 650;
export const MID_SONIFY_HZ = 450;
export const MAX_GAIN = 0.12;
export const ATTACK_SECONDS = 0.02;
export const RELEASE_SECONDS = 0.04;
export const STEP_DURATION_MS = 460;

// Separate clearly marked original worked example (NOT a textbook figure).
// Horizontal axis = current I (A); vertical axis = voltage V (V); constant temperature 5 ohm resistor.
export const WORKED_5_OHM_EXAMPLE = {
  id: "worked-example-5-ohm",
  titleHi: "उदाहरण: स्थिर ताप पर 5 Ω प्रतिरोधक का V–I आरेख",
  titleEn: "Worked example: 5 Ω resistor V–I graph at constant temperature",
  xLabelHi: "विद्युत धारा (I)",
  xLabelEn: "Current (I)",
  xUnitHi: "एम्पियर (A)",
  xUnitEn: "A",
  yLabelHi: "विभवांतर (V)",
  yLabelEn: "Voltage (V)",
  yUnitHi: "वोल्ट (V)",
  yUnitEn: "V",
  points: [
    [0, 0],
    [0.2, 1],
    [0.4, 2],
    [0.6, 3],
  ],
  slopeDirection: "increasing",
  isQualitative: false,
  provenance: "original_demo",
  sourceNote:
    "SparshSTEM original worked example (5 Ω resistor at constant temperature; separate from textbook figure).",
  summaryHi:
    "मूल उदाहरण (5 Ω प्रतिरोधक, स्थिर ताप): क्षैतिज अक्ष पर धारा (I, A) और ऊर्ध्वाधर अक्ष पर विभवांतर (V, V) है। धारा बढ़ने के साथ विभवांतर समान रूप से बढ़ता है।",
};

export function sanitizeGraphPoints(rawPoints) {
  if (!Array.isArray(rawPoints)) {
    return [];
  }
  const clean = [];
  for (const pt of rawPoints) {
    if (
      Array.isArray(pt) &&
      pt.length === 2 &&
      typeof pt[0] === "number" &&
      typeof pt[1] === "number" &&
      Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1])
    ) {
      clean.push([pt[0], pt[1]]);
    }
  }
  return clean;
}

export function detectTrendDirection(points) {
  const clean = sanitizeGraphPoints(points);
  if (clean.length === 0) {
    return "missing";
  }
  if (clean.length === 1) {
    return "single_point";
  }
  const eps = 1e-9;
  const deltas = [];
  for (let i = 0; i < clean.length - 1; i += 1) {
    deltas.push(clean[i + 1][1] - clean[i][1]);
  }
  if (deltas.every((d) => Math.abs(d) <= eps)) {
    return "flat";
  }
  if (deltas.every((d) => d >= -eps) && deltas.some((d) => d > eps)) {
    return "increasing";
  }
  if (deltas.every((d) => d <= eps) && deltas.some((d) => d < -eps)) {
    return "decreasing";
  }
  return "mixed";
}

export function mapYToFrequencyHz(yValue, points) {
  // Map strictly the y value (never horizontal distance) into comfortable 250-650 Hz.
  const clean = sanitizeGraphPoints(points);
  if (!Number.isFinite(yValue) || clean.length <= 1) {
    return MID_SONIFY_HZ;
  }
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of clean) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = maxY - minY;
  if (!(span > 0)) {
    return MID_SONIFY_HZ;
  }
  const ratio = Math.max(0, Math.min(1, (yValue - minY) / span));
  return Math.round((MIN_SONIFY_HZ + ratio * (MAX_SONIFY_HZ - MIN_SONIFY_HZ)) * 100) / 100;
}

export function describeGraphSummary(graph, uiLang = "hi") {
  if (!graph) {
    return "";
  }
  if (graph.isQualitative) {
    return uiLang === "hi"
      ? `${graph.titleHi}। यह एक गुणात्मक आरेख है — इसमें सटीक संख्यात्मक मान अनुमानित नहीं किए गए हैं।`
      : `${graph.titleHi}. Qualitative figure — exact printed numeric points are not guessed.`;
  }
  const clean = sanitizeGraphPoints(graph.points);
  const trend = detectTrendDirection(clean);
  const xUnit = graph.xUnitEn || graph.xUnitHi || "";
  const yUnit = graph.yUnitEn || graph.yUnitHi || "";

  if (uiLang === "hi") {
    const trendPhrase =
      trend === "increasing"
        ? "मान बढ़ रहा है (बढ़ता रुझान)।"
        : trend === "decreasing"
        ? "मान घट रहा है (घटता रुझान)।"
        : trend === "flat"
        ? "मान स्थिर या समतल है (शून्य ढाल)।"
        : trend === "single_point"
        ? "केवल एक बिंदु उपलब्ध है; रुझान निर्धारित नहीं किया जा सकता।"
        : trend === "missing"
        ? "संख्यात्मक मान उपलब्ध नहीं हैं।"
        : "मान कहीं बढ़ता और कहीं घटता है (मिश्रित रुझान)।";
    return `${graph.titleHi}। क्षैतिज अक्ष: ${graph.xLabelHi}${xUnit ? ` (${xUnit})` : ""}, ऊर्ध्वाधर अक्ष: ${graph.yLabelHi}${yUnit ? ` (${yUnit})` : ""}। कुल ${clean.length} बिंदु। ${trendPhrase}`;
  }

  const enTrend =
    trend === "increasing"
      ? "Values increase (rising trend)."
      : trend === "decreasing"
      ? "Values decrease (falling trend)."
      : trend === "flat"
      ? "Values stay flat (zero range / zero slope)."
      : trend === "single_point"
      ? "Only one point is available; no multi-point trend can be determined."
      : trend === "missing"
      ? "Numeric points are missing."
      : "Values move up and down (mixed trend).";
  return `${graph.titleHi}. Horizontal axis: ${graph.xLabelHi}${xUnit ? ` (${xUnit})` : ""}, vertical axis: ${graph.yLabelHi}${yUnit ? ` (${yUnit})` : ""}. ${clean.length} point(s). ${enTrend}`;
}

export function formatPointReadout(graph, index, uiLang = "hi") {
  const clean = sanitizeGraphPoints(graph?.points);
  if (clean.length === 0 || index < 0 || index >= clean.length) {
    return uiLang === "hi"
      ? "कोई संख्यात्मक बिंदु उपलब्ध नहीं है।"
      : "No numeric point is available.";
  }
  const [x, y] = clean[index];
  const xUnit = graph.xUnitEn || "";
  const yUnit = graph.yUnitEn || "";
  if (uiLang === "hi") {
    return `बिंदु ${index + 1} का ${clean.length}: ${graph.xLabelHi} = ${x}${xUnit ? ` ${xUnit}` : ""}, ${graph.yLabelHi} = ${y}${yUnit ? ` ${yUnit}` : ""}।`;
  }
  return `Point ${index + 1} of ${clean.length}: ${graph.xLabelHi} = ${x}${xUnit ? ` ${xUnit}` : ""}, ${graph.yLabelHi} = ${y}${yUnit ? ` ${yUnit}` : ""}.`;
}
