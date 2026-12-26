// Node built-in regression checks for Step 02 contrast tokens and accessibility invariants.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
const app = readFileSync(new URL("./App.jsx", import.meta.url), "utf8");

function luminance(hex) {
  const clean = hex.replace("#", "");
  const rgb = [0, 2, 4].map((index) => parseInt(clean.slice(index, index + 2), 16) / 255);
  const linear = rgb.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(fg, bg) {
  const [high, low] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

function readToken(name) {
  const match = css.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`));
  assert.ok(match, `Expected CSS variable ${name} to be defined.`);
  return match[1];
}

test("uses the required palette and meets WCAG AA contrast (>= 4.5:1)", () => {
  const bg = readToken("--bg");
  const surface = readToken("--surface");
  const navy = readToken("--navy");
  const teal = readToken("--teal");
  const amber = readToken("--amber");
  const muted = readToken("--muted");
  const errorBg = readToken("--error-bg");
  const errorInk = readToken("--error-ink");
  const disabledBg = readToken("--disabled-bg");

  assert.equal(bg.toUpperCase(), "#F5F7F4");
  assert.equal(navy.toUpperCase(), "#102F39");
  assert.equal(teal.toUpperCase(), "#00756F");
  assert.equal(amber.toUpperCase(), "#F6C765");

  const pairs = [
    ["navy on warm white", navy, bg],
    ["navy on white", navy, surface],
    ["white on navy", "#FFFFFF", navy],
    ["white on teal", "#FFFFFF", teal],
    ["teal on warm white", teal, bg],
    ["teal on white", teal, surface],
    ["navy on amber", navy, amber],
    ["muted on warm white", muted, bg],
    ["muted on disabled", muted, disabledBg],
    ["error ink on error bg", errorInk, errorBg],
  ];

  for (const [label, fg, background] of pairs) {
    const ratio = contrastRatio(fg, background);
    assert.ok(ratio >= 4.5, `${label} contrast ${ratio.toFixed(2)}:1 is below 4.5:1`);
  }
});

test("keeps Hindi default, no remote fonts, and safe markup", () => {
  assert.match(html, /<html lang="hi">/);
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/i);
  assert.doesNotMatch(css, /url\(["']?https?:\/\//i);
  assert.doesNotMatch(app, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(app, /पाठ सुनें/);
});

test("preserves core accessibility controls and media queries", () => {
  assert.match(css, /--min-target:\s*48px/);
  assert.doesNotMatch(css, /position:\s*sticky|position:\s*fixed/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /prefers-contrast:\s*more/);
  assert.match(css, /forced-colors:\s*active/);

  assert.match(app, /href="#main-content"/);
  assert.match(app, /role="status"/);
  assert.match(app, /aria-live="polite"/);
  assert.match(app, /role="progressbar"/);
  assert.match(app, /पाठ शुरू करें/);
  assert.match(app, /English/);
  assert.match(app, /हिन्दी/);
  assert.match(app, /pendingFocusRef/);

  // Regression guard: Vite proxy prefix must include trailing slash so /api.js is served locally.
  const viteConfig = readFileSync(new URL("./vite.config.js", import.meta.url), "utf8");
  assert.match(viteConfig, /"\/api\/":/);

  // Regression guard: Studio code keeps token in memory only (strip comments before scanning).
  const studio = readFileSync(new URL("./Studio.jsx", import.meta.url), "utf8");
  const studioCode = studio.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  assert.doesNotMatch(studioCode, /localStorage|sessionStorage|VITE_|dangerouslySetInnerHTML/);
  assert.match(studioCode, /autoComplete="off"/);
  assert.match(studioCode, /rel="noopener noreferrer"/);

  const review = readFileSync(new URL("./Review.jsx", import.meta.url), "utf8");
  const reviewCode = review.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  assert.doesNotMatch(reviewCode, /localStorage|sessionStorage|VITE_|dangerouslySetInnerHTML/);
});
