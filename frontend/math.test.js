// Node unit tests for validated expression trees, safe MathML, navigation, and Ohm's law math.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CHAPTER_11_EQUATIONS,
  SYMBOL_GLOSSARY,
  buildNodeAudioClipId,
  buildPlainTextFromTree,
  calculateOhmsLawCurrent,
  getNavigationState,
  indexMathTree,
  serializeSafeMathML,
  validateEquationTree,
} from "./mathLogic.js";

test("validates Chapter 11 trees, operator order, fraction, subscript, and power MathML", () => {
  assert.equal(CHAPTER_11_EQUATIONS.length, 3);
  for (const eq of CHAPTER_11_EQUATIONS) {
    const check = validateEquationTree(eq);
    assert.equal(check.valid, true, `${eq.id} should be valid: ${check.errors.join("; ")}`);
    assert.equal(eq.provenance, "original_demo");
  }

  const ohm = CHAPTER_11_EQUATIONS.find((e) => e.id === "eq_ohms_law");
  assert.equal(buildPlainTextFromTree(ohm.tree), "V = I × R");
  const ohmIndex = indexMathTree(ohm.tree);
  assert.deepEqual(ohmIndex.orderedIds, ["ohm_root", "ohm_v", "ohm_prod", "ohm_i", "ohm_r"]);

  const current = CHAPTER_11_EQUATIONS.find((e) => e.id === "eq_current");
  assert.equal(buildPlainTextFromTree(current.tree), "I = Q / t");
  const currentMathML = serializeSafeMathML(current.tree);
  assert.match(currentMathML, /<mfrac><mi>Q<\/mi><mi>t<\/mi><\/mfrac>/);

  const power = CHAPTER_11_EQUATIONS.find((e) => e.id === "eq_power_original");
  assert.equal(buildPlainTextFromTree(power.tree), "P_R = I^2 × R");
  const powerMathML = serializeSafeMathML(power.tree);
  assert.match(powerMathML, /<msub><mi>P<\/mi><mi>R<\/mi><\/msub>/);
  assert.match(powerMathML, /<msup><mi>I<\/mi><mn>2<\/mn><\/msup>/);
  assert.match(power.sourceRef, /मूल उदाहरण/);

  // Navigation: enter -> sibling -> enter -> sibling -> return to parent twice.
  let nav = getNavigationState(ohmIndex, "ohm_root");
  assert.equal(nav.canEnter, true);
  assert.equal(nav.canReturnParent, false);
  assert.equal(nav.firstChildId, "ohm_v");

  nav = getNavigationState(ohmIndex, "ohm_v");
  assert.equal(nav.nextSiblingId, "ohm_prod");
  assert.equal(nav.parentId, "ohm_root");

  nav = getNavigationState(ohmIndex, "ohm_prod");
  assert.equal(nav.firstChildId, "ohm_i");
  assert.equal(getNavigationState(ohmIndex, "ohm_i").nextSiblingId, "ohm_r");
  assert.equal(getNavigationState(ohmIndex, "ohm_r").parentId, "ohm_prod");
  assert.equal(buildNodeAudioClipId("ohm_r"), "eq_ohm_r");

  // Glossary covers V, I, R, Q, t (and P).
  const symbols = SYMBOL_GLOSSARY.map((item) => item.symbol);
  for (const required of ["V", "I", "R", "Q", "t"]) {
    assert.ok(symbols.includes(required), `Glossary missing ${required}`);
  }
});

test("rejects unsafe, malformed, duplicate, and disallowed expression nodes", () => {
  const baseNode = (patch) => ({
    id: "n1",
    nodeType: "symbol",
    labelHi: "प्रतीक",
    labelEn: "Symbol",
    spokenHi: "वी",
    symbol: "V",
    ...patch,
  });

  assert.equal(validateEquationTree({ tree: baseNode({ nodeType: "script" }) }).valid, false);
  assert.equal(
    validateEquationTree({ tree: baseNode({ spokenHi: "<script>alert(1)</script>" }) }).valid,
    false
  );
  assert.equal(validateEquationTree({ tree: baseNode({ symbol: "V;drop" }) }).valid, false);
  assert.equal(
    validateEquationTree({ tree: baseNode({ denominator: baseNode({ id: "n2" }) }) }).valid,
    false
  );
  assert.equal(
    validateEquationTree({
      tree: {
        id: "dup",
        nodeType: "fraction",
        labelHi: "भिन्न",
        labelEn: "Fraction",
        spokenHi: "भिन्न",
        numerator: baseNode({ id: "dup" }),
        denominator: baseNode({ id: "den" }),
      },
    }).valid,
    false
  );
  assert.equal(
    validateEquationTree({
      tree: {
        id: "num_bad",
        nodeType: "number",
        labelHi: "संख्या",
        labelEn: "Number",
        spokenHi: "अमान्य",
        value: Infinity,
      },
    }).valid,
    false
  );
  assert.equal(serializeSafeMathML(baseNode({ nodeType: "script" })), "");
});

test("calculates 6 V / 3 ohm = 2 A deterministically and rejects invalid resistance", () => {
  const ok = calculateOhmsLawCurrent("6", "3");
  assert.equal(ok.ok, true);
  assert.equal(ok.currentA, 2);
  assert.match(ok.messageHi, /6 वोल्ट ÷ 3 ओम = 2 एम्पियर/);
  assert.match(ok.messageEn, /6 volts across a 3 ohm resistor gives 2 amperes/);

  const divZero = calculateOhmsLawCurrent("6", "0");
  assert.equal(divZero.ok, false);
  assert.equal(divZero.errorCode, "division_by_zero");

  const neg = calculateOhmsLawCurrent("6", "-3");
  assert.equal(neg.ok, false);
  assert.equal(neg.errorCode, "negative_resistance");

  const empty = calculateOhmsLawCurrent("", "3");
  assert.equal(empty.ok, false);
  assert.equal(empty.errorCode, "missing_input");

  const nanInput = calculateOhmsLawCurrent("6", "Infinity");
  assert.equal(nanInput.ok, false);
  assert.equal(nanInput.errorCode, "non_finite");
});

test("MathStep.jsx uses zero raw HTML injection, eval, CDN, or MathJax dependency", () => {
  const src = readFileSync(new URL("./MathStep.jsx", import.meta.url), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  assert.doesNotMatch(code, /dangerouslySetInnerHTML|innerHTML|\beval\s*\(|new\s+Function/);
  assert.doesNotMatch(code, /https?:\/\//i);
  assert.doesNotMatch(code, /window\.speechSynthesis/);
  assert.match(code, /<math/);
});
