// Node unit tests for practice validation, trusted arithmetic, separate retry scoring, and local reset.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CHAPTER_11_PRACTICE_SET,
  PRACTICE_PROGRESS_KEY,
  createEmptyProgress,
  getPracticeScoreSummary,
  getRemediationAnchorId,
  loadPracticeProgress,
  recordPracticeAttempt,
  resetPracticeProgress,
  savePracticeProgress,
  validatePracticeItem,
  verifyArithmeticCheck,
} from "./practiceLogic.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("validates Chapter 11 practice set and rejects invalid keys, duplicates, citations, and math", () => {
  assert.equal(CHAPTER_11_PRACTICE_SET.bank, "practice");
  assert.equal(CHAPTER_11_PRACTICE_SET.provenance, "original_demo");
  for (const item of CHAPTER_11_PRACTICE_SET.items) {
    const res = validatePracticeItem(item);
    assert.equal(res.valid, true, `${item.id} failed: ${res.errors.join("; ")}`);
    assert.equal(item.bank, "practice");
  }

  // Invalid answer key.
  assert.equal(
    validatePracticeItem({
      id: "q_bad_key",
      promptHi: "प्रश्न?",
      options: [
        { id: "a", textHi: "एक" },
        { id: "b", textHi: "दो" },
      ],
      correctOptionId: "z",
    }).valid,
    false
  );

  // Duplicate options (even with extra whitespace).
  assert.equal(
    validatePracticeItem({
      id: "q_dup",
      promptHi: "प्रश्न?",
      options: [
        { id: "a", textHi: "2 एम्पियर" },
        { id: "b", textHi: "2   एम्पियर" },
      ],
      correctOptionId: "a",
    }).valid,
    false
  );

  // Unsupported citation.
  assert.equal(
    validatePracticeItem(
      {
        id: "q_bad_ref",
        promptHi: "प्रश्न?",
        options: [
          { id: "a", textHi: "एक" },
          { id: "b", textHi: "दो" },
        ],
        correctOptionId: "a",
        sourceRefs: ["invented_pdf_p99"],
      },
      ["ammeter_1"]
    ).valid,
    false
  );

  // Malformed number and bad arithmetic.
  assert.equal(
    validatePracticeItem({
      id: "q_bad_num",
      promptHi: "6..0 वोल्ट पर धारा?",
      options: [
        { id: "a", textHi: "2 A" },
        { id: "b", textHi: "3 A" },
      ],
      correctOptionId: "a",
    }).valid,
    false
  );
  assert.equal(
    verifyArithmeticCheck({ form: "ohms_law_current", operandA: 6, operandB: 0, expectedValue: 0 })
      .ok,
    false
  );
  assert.equal(
    verifyArithmeticCheck({ form: "ohms_law_current", operandA: 6, operandB: 3, expectedValue: 5 })
      .ok,
    false
  );
  assert.equal(
    verifyArithmeticCheck({ form: "ohms_law_current", operandA: 6, operandB: 3, expectedValue: 2 })
      .ok,
    true
  );
});

test("tracks first-attempt score separately from retries and supports shared-phone reset", () => {
  const storage = createMemoryStorage();
  const item = CHAPTER_11_PRACTICE_SET.items[0];
  let progress = createEmptyProgress();

  // First submission is wrong.
  let out = recordPracticeAttempt(progress, item, "opt_b");
  assert.equal(out.isFirstAttempt, true);
  assert.equal(out.isCorrect, false);
  progress = out.progress;

  // Retry is correct — must NOT change first-attempt score.
  out = recordPracticeAttempt(progress, item, "opt_a");
  assert.equal(out.isFirstAttempt, false);
  assert.equal(out.isCorrect, true);
  progress = out.progress;

  savePracticeProgress(progress, storage);
  const reloaded = loadPracticeProgress(storage);
  const summary = getPracticeScoreSummary(reloaded);
  assert.equal(summary.firstAnswered, 1);
  assert.equal(summary.firstCorrect, 0);
  assert.equal(summary.totalRetries, 1);
  assert.equal(summary.retryCorrect, 1);

  assert.ok(storage.getItem(PRACTICE_PROGRESS_KEY));
  const cleared = resetPracticeProgress(storage);
  assert.equal(storage.getItem(PRACTICE_PROGRESS_KEY), null);
  assert.deepEqual(getPracticeScoreSummary(cleared), {
    firstAnswered: 0,
    firstCorrect: 0,
    totalRetries: 0,
    retryCorrect: 0,
  });

  // Remediation targets route to circuit, graph, and equation sections.
  assert.equal(getRemediationAnchorId({ targetKind: "component" }), "circuit-heading");
  assert.equal(getRemediationAnchorId({ targetKind: "graph_point" }), "graph-heading");
  assert.equal(getRemediationAnchorId({ targetKind: "equation_term" }), "math-step-heading");
});

test("Practice.jsx keeps native radios, zero timers, and zero unsafe markup", () => {
  const src = readFileSync(new URL("./Practice.jsx", import.meta.url), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  assert.match(code, /type="radio"/);
  assert.doesNotMatch(code, /dangerouslySetInnerHTML|setInterval|https?:\/\//i);
  assert.doesNotMatch(code, /window\.speechSynthesis/);
});
