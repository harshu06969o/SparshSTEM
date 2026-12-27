// Pure practice validation, trusted arithmetic checks, remediation pointers, and local-only scoring.

export const PRACTICE_PROGRESS_KEY = "sparshstem.practiceProgress.v1";
export const PRACTICE_BANK_LABEL = "practice";

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const MALFORMED_NUM_RE = /(?:\d+\.{2,}\d*|\d+\.\d+\.\d+|\b\d+[eE][+-]?\d{3,}\b|\bNaN\b|\bInfinity\b|-Infinity)/i;

// Separate original demo practice bank (never mixed into evaluation question banks).
export const CHAPTER_11_PRACTICE_SET = {
  id: "practice_vidyut_demo",
  bank: "practice",
  provenance: "original_demo",
  overviewHi:
    "इस छोटे अभ्यास सेट में आप विद्युत सेल, एमीटर, 5 Ω प्रतिरोधक के V–I आरेख और ओम के नियम (V = I × R) की जाँच कर सकते हैं। यह अभ्यास बैंक मूल्यांकन प्रश्न बैंक से पूरी तरह अलग है।",
  explanationStandardHi:
    "एक बंद श्रेणी परिपथ में एमीटर विद्युत धारा (I) मापता है। स्थिर ताप पर 5 Ω प्रतिरोधक के लिए विभवांतर (V) धारा (I) के समानुपाती होता है (V = I × R)।",
  explanationSimpleHi:
    "एमीटर बताता है कि तार में कितनी बिजली बह रही है। ज़्यादा वोल्ट देने पर (उसी प्रतिरोध में) ज़्यादा धारा बहती है।",
  workedExample: {
    titleHi: "हल उदाहरण: 6 V और 3 Ω प्रतिरोधक",
    problemHi: "यदि 3 Ω प्रतिरोधक के सिरों पर 6 V विभवांतर लगाया जाए, तो विद्युत धारा कितनी होगी?",
    stepsHi: [
      "दिया गया है: V = 6 वोल्ट और R = 3 ओम।",
      "सूत्र उपयोग करें: I = V / R।",
      "I = 6 ÷ 3 = 2 एम्पियर।",
    ],
    answerHi: "2 एम्पियर (A)",
    unit: "A",
    arithmeticCheck: {
      form: "ohms_law_current",
      operandA: 6,
      operandB: 3,
      expectedValue: 2,
      unit: "A",
    },
    sourceRefs: ["eq_ohms_law", "worked-example-5-ohm"],
  },
  items: [
    {
      id: "q_ammeter_role",
      concept: "ammeter_role",
      promptHi: "सरल विद्युत परिपथ में एमीटर क्या मापता है?",
      answerHi: "विद्युत धारा (एम्पियर में)",
      options: [
        { id: "opt_a", textHi: "विद्युत धारा (एम्पियर में)" },
        { id: "opt_b", textHi: "बल्ब की चमक का रंग" },
        { id: "opt_c", textHi: "कमरे का तापमान" },
      ],
      correctOptionId: "opt_a",
      hintHi: "परिपथ आरेख में 'एमीटर' भाग देखें — इसे तार में श्रेणीक्रम में लगाया जाता है ताकि पूरी धारा इससे गुजरे।",
      explanationHi: "एमीटर विद्युत धारा (I) को एम्पियर (A) में मापता है।",
      simpleExplanationHi: "एमीटर धारा मापने का यंत्र है।",
      sourceRefs: ["ammeter_1"],
      remediation: {
        targetKind: "component",
        targetId: "ammeter_1",
        targetLabelHi: "परिपथ का भाग: एमीटर",
        guidanceHi: "पहले परिपथ आरेख में 'एमीटर' भाग की व्याख्या दोबारा पढ़ें, फिर समतुल्य प्रश्न आज़माएँ।",
      },
      equivalentItemId: "q_ammeter_series",
      provenance: "original_demo",
      bank: "practice",
    },
    {
      id: "q_ammeter_series",
      concept: "ammeter_role",
      promptHi: "सही माप के लिए एमीटर को परिपथ में कैसे जोड़ा जाता है?",
      answerHi: "श्रेणीक्रम में (एक ही मार्ग में)",
      options: [
        { id: "opt_a", textHi: "परिपथ से बाहर अलग मेज़ पर" },
        { id: "opt_b", textHi: "श्रेणीक्रम में (एक ही मार्ग में)" },
        { id: "opt_c", textHi: "बल्ब के काँच के ऊपर" },
      ],
      correctOptionId: "opt_b",
      hintHi: "पूरी विद्युत धारा एमीटर से गुजरनी चाहिए, तभी सही धारा मापी जा सकती है।",
      explanationHi: "श्रेणीक्रम में जोड़ने पर पूरी धारा एमीटर से होकर गुजरती है।",
      simpleExplanationHi: "एमीटर को उसी एक तार के रास्ते में लगाते हैं ताकि सारी बिजली उससे जाए।",
      sourceRefs: ["ammeter_1"],
      remediation: {
        targetKind: "component",
        targetId: "ammeter_1",
        targetLabelHi: "परिपथ का भाग: एमीटर",
        guidanceHi: "परिपथ आरेख में एमीटर और बल्ब के जुड़ाव (तार 3 और तार 4) की जाँच करें।",
      },
      equivalentItemId: "q_ammeter_role",
      provenance: "original_demo",
      bank: "practice",
    },
    {
      id: "q_vi_point",
      concept: "vi_graph",
      promptHi: "5 Ω प्रतिरोधक के मूल V–I उदाहरण में 0.4 A धारा पर विभवांतर (V) कितना है?",
      answerHi: "2 वोल्ट (V)",
      options: [
        { id: "opt_a", textHi: "1 वोल्ट (V)" },
        { id: "opt_b", textHi: "2 वोल्ट (V)" },
        { id: "opt_c", textHi: "3 वोल्ट (V)" },
      ],
      correctOptionId: "opt_b",
      hintHi: "V–I आरेख की तालिका में 0.4 A वाली पंक्ति देखें या V = I × R लगाएँ (0.4 × 5)।",
      explanationHi: "V = 0.4 A × 5 Ω = 2 V। यही मान 5 Ω उदाहरण तालिका में तीसरे बिंदु पर है।",
      simpleExplanationHi: "0.4 को 5 से गुणा करने पर 2 मिलता है, इसलिए 2 वोल्ट सही है।",
      sourceRefs: ["worked-example-5-ohm"],
      remediation: {
        targetKind: "graph_point",
        targetId: "point_0_4_2",
        targetLabelHi: "V–I आरेख बिंदु: 0.4 A, 2 V",
        guidanceHi: "ऊपर V–I आरेख में 'अगला बिंदु' से 0.4 A, 2 V पंक्ति देखें।",
      },
      equivalentItemId: "q_ohms_law_calc",
      arithmeticCheck: {
        form: "ohms_law_voltage",
        operandA: 0.4,
        operandB: 5,
        expectedValue: 2,
        unit: "V",
      },
      provenance: "original_demo",
      bank: "practice",
    },
    {
      id: "q_ohms_law_calc",
      concept: "ohms_law",
      promptHi: "3 Ω प्रतिरोधक के सिरों पर 6 V विभवांतर होने पर धारा (I) कितनी होगी?",
      answerHi: "2 एम्पियर (A)",
      options: [
        { id: "opt_a", textHi: "1 एम्पियर (A)" },
        { id: "opt_b", textHi: "2 एम्पियर (A)" },
        { id: "opt_c", textHi: "9 एम्पियर (A)" },
      ],
      correctOptionId: "opt_b",
      hintHi: "ओम के नियम V = I × R से I = V / R बनता है। 6 को 3 से भाग दें।",
      explanationHi: "I = V / R = 6 V ÷ 3 Ω = 2 A।",
      simpleExplanationHi: "6 में 3 का भाग दो बार जाता है, इसलिए उत्तर 2 एम्पियर है।",
      sourceRefs: ["eq_ohms_law"],
      remediation: {
        targetKind: "equation_term",
        targetId: "ohm_prod",
        targetLabelHi: "समीकरण पद: V = I × R",
        guidanceHi: "समीकरण कार्ड में V = I × R के पदों और 6 V / 3 Ω उदाहरण को फिर देखें।",
      },
      equivalentItemId: "q_vi_point",
      arithmeticCheck: {
        form: "ohms_law_current",
        operandA: 6,
        operandB: 3,
        expectedValue: 2,
        unit: "A",
      },
      provenance: "original_demo",
      bank: "practice",
    },
  ],
};

function normalizeChoiceText(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function verifyArithmeticCheck(check) {
  if (!check || typeof check !== "object") {
    return { ok: false, error: "Arithmetic check missing." };
  }
  const { form, operandA, operandB, expectedValue } = check;
  if (
    typeof operandA !== "number" ||
    typeof operandB !== "number" ||
    typeof expectedValue !== "number" ||
    !Number.isFinite(operandA) ||
    !Number.isFinite(operandB) ||
    !Number.isFinite(expectedValue)
  ) {
    return { ok: false, error: "Arithmetic operands must be finite numbers." };
  }
  let computed;
  if (form === "ohms_law_current") {
    if (operandB <= 0) return { ok: false, error: "Resistance must be > 0." };
    computed = operandA / operandB;
  } else if (form === "ohms_law_voltage") {
    if (operandB < 0) return { ok: false, error: "Resistance cannot be negative." };
    computed = operandA * operandB;
  } else if (form === "ohms_law_resistance") {
    if (operandB <= 0) return { ok: false, error: "Current must be > 0." };
    computed = operandA / operandB;
  } else if (form === "current_charge_time") {
    if (operandB <= 0) return { ok: false, error: "Time must be > 0." };
    computed = operandA / operandB;
  } else {
    return { ok: false, error: `Unsupported arithmetic form: ${String(form)}` };
  }
  if (Math.abs(computed - expectedValue) > 1e-5) {
    return {
      ok: false,
      error: `Expected ${expectedValue} disagrees with computed ${Math.round(computed * 1e6) / 1e6}.`,
    };
  }
  return { ok: true, computed: Math.round(computed * 1e6) / 1e6 };
}

export function validatePracticeItem(item, allowedSourceRefs = null) {
  const errors = [];
  if (!item || typeof item !== "object") {
    return { valid: false, errors: ["Practice item must be an object."] };
  }
  if (typeof item.id !== "string" || !SAFE_ID_RE.test(item.id)) {
    errors.push(`Invalid practice item ID: ${String(item.id)}`);
  }
  const prompt = String(item.promptHi ?? item.questionHi ?? "").trim();
  if (!prompt) {
    errors.push(`Item '${item.id}' missing question text.`);
  } else if (MALFORMED_NUM_RE.test(prompt)) {
    errors.push(`Item '${item.id}' contains malformed number in question.`);
  }

  if (Array.isArray(item.options)) {
    if (item.options.length < 2 || item.options.length > 4) {
      errors.push(`Item '${item.id}' must have 2 to 4 options.`);
    }
    const ids = new Set();
    const texts = new Set();
    for (const opt of item.options) {
      if (!opt || typeof opt.id !== "string" || !SAFE_ID_RE.test(opt.id)) {
        errors.push(`Invalid option ID in '${item.id}'.`);
      } else if (ids.has(opt.id)) {
        errors.push(`Duplicate option ID '${opt.id}' in '${item.id}'.`);
      } else {
        ids.add(opt.id);
      }
      const norm = normalizeChoiceText(opt?.textHi);
      if (!norm) {
        errors.push(`Empty option text in '${item.id}'.`);
      } else if (texts.has(norm)) {
        errors.push(`Duplicate option text '${opt.textHi}' in '${item.id}'.`);
      } else {
        texts.add(norm);
      }
      if (MALFORMED_NUM_RE.test(String(opt?.textHi ?? ""))) {
        errors.push(`Malformed number in option '${opt?.id}' of '${item.id}'.`);
      }
    }
    if (!item.correctOptionId || !ids.has(item.correctOptionId)) {
      errors.push(`Invalid answer key '${String(item.correctOptionId)}' in '${item.id}'.`);
    }
  } else if (item.correctOptionId) {
    errors.push(`Item '${item.id}' specifies correctOptionId without options.`);
  }

  if (allowedSourceRefs && Array.isArray(item.sourceRefs)) {
    const allowed = new Set(allowedSourceRefs);
    const bad = item.sourceRefs.filter((ref) => !allowed.has(ref));
    if (bad.length > 0) {
      errors.push(`Unsupported citation(s) in '${item.id}': ${bad.join(", ")}`);
    }
  }

  if (item.arithmeticCheck) {
    const check = verifyArithmeticCheck(item.arithmeticCheck);
    if (!check.ok) {
      errors.push(`Arithmetic check failed for '${item.id}': ${check.error}`);
    }
  }
  return { valid: errors.length === 0, errors };
}

export function createEmptyProgress() {
  // Voluntary local-only practice state; zero identity, accounts, rankings, or diagnostics.
  return {
    firstAttempts: {},
    retries: {},
  };
}

export function loadPracticeProgress(storage = globalThis.localStorage) {
  try {
    if (!storage) return createEmptyProgress();
    const raw = storage.getItem(PRACTICE_PROGRESS_KEY);
    if (!raw) return createEmptyProgress();
    const parsed = JSON.parse(raw);
    return {
      firstAttempts:
        parsed && typeof parsed.firstAttempts === "object" && parsed.firstAttempts
          ? parsed.firstAttempts
          : {},
      retries:
        parsed && typeof parsed.retries === "object" && parsed.retries
          ? parsed.retries
          : {},
    };
  } catch {
    return createEmptyProgress();
  }
}

export function savePracticeProgress(progress, storage = globalThis.localStorage) {
  try {
    if (!storage) return;
    storage.setItem(PRACTICE_PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota/privacy restrictions; practice continues in memory.
  }
}

export function resetPracticeProgress(storage = globalThis.localStorage) {
  try {
    if (storage) {
      storage.removeItem(PRACTICE_PROGRESS_KEY);
    }
  } catch {
    // Safe ignore.
  }
  return createEmptyProgress();
}

export function recordPracticeAttempt(progress, item, selectedOptionId) {
  const safeProgress = {
    firstAttempts: { ...(progress?.firstAttempts ?? {}) },
    retries: { ...(progress?.retries ?? {}) },
  };
  const isCorrect = selectedOptionId === item.correctOptionId;
  const alreadyHasFirst = Object.prototype.hasOwnProperty.call(
    safeProgress.firstAttempts,
    item.id
  );

  // Always keep first submitted answer score strictly separate from retries.
  if (!alreadyHasFirst) {
    safeProgress.firstAttempts[item.id] = {
      correct: isCorrect,
      selectedOptionId,
    };
    return { progress: safeProgress, isFirstAttempt: true, isCorrect };
  }

  const prevRetry = safeProgress.retries[item.id] ?? { count: 0, correctCount: 0 };
  safeProgress.retries[item.id] = {
    count: prevRetry.count + 1,
    correctCount: prevRetry.correctCount + (isCorrect ? 1 : 0),
    lastSelectedOptionId: selectedOptionId,
    lastCorrect: isCorrect,
  };
  return { progress: safeProgress, isFirstAttempt: false, isCorrect };
}

export function getPracticeScoreSummary(progress) {
  const firstVals = Object.values(progress?.firstAttempts ?? {});
  const retryVals = Object.values(progress?.retries ?? {});
  return {
    firstAnswered: firstVals.length,
    firstCorrect: firstVals.filter((entry) => entry?.correct === true).length,
    totalRetries: retryVals.reduce((sum, entry) => sum + (entry?.count ?? 0), 0),
    retryCorrect: retryVals.reduce((sum, entry) => sum + (entry?.correctCount ?? 0), 0),
  };
}

export function getRemediationAnchorId(remediation) {
  if (!remediation) return null;
  if (remediation.targetKind === "component") return "circuit-heading";
  if (remediation.targetKind === "graph_point") return "graph-heading";
  if (remediation.targetKind === "equation_term") return "math-step-heading";
  return null;
}
