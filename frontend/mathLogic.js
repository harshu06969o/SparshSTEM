// Pure allowlisted expression-tree validation, traversal, MathML serialization, and Ohm's law math.

export const ALLOWED_NODE_TYPES = [
  "equation",
  "binary",
  "fraction",
  "power",
  "subscript",
  "symbol",
  "number",
];

export const ALLOWED_OPERATORS = ["=", "×", "+", "−"];
export const MAX_TREE_DEPTH = 8;
export const MAX_TREE_NODES = 40;

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const SAFE_SYMBOL_RE = /^[A-Za-z][A-Za-z0-9]{0,5}$/;
const UNSAFE_MARKUP_RE = /<\s*script\b|\bon[a-z]+\s*=|javascript\s*:/i;

const REQUIRED_FIELDS = {
  equation: ["operator", "left", "right"],
  binary: ["operator", "left", "right"],
  fraction: ["numerator", "denominator"],
  power: ["base", "exponent"],
  subscript: ["base", "subscript"],
  symbol: ["symbol"],
  number: ["value"],
};

const CHILD_KEYS = {
  equation: ["left", "right"],
  binary: ["left", "right"],
  fraction: ["numerator", "denominator"],
  power: ["base", "exponent"],
  subscript: ["base", "subscript"],
  symbol: [],
  number: [],
};

// Clear symbol meanings required for learners in Chapter 11 (Vidyut).
export const SYMBOL_GLOSSARY = [
  {
    symbol: "V",
    nameHi: "विभवांतर",
    nameEn: "Potential difference (Voltage)",
    meaningHi: "दो बिंदुओं के बीच विद्युत आवेश ले जाने में किया गया कार्य प्रति इकाई आवेश।",
    meaningEn: "Work done per unit charge between two points in a circuit.",
    unitHi: "वोल्ट (V)",
    unitEn: "volt (V)",
  },
  {
    symbol: "I",
    nameHi: "विद्युत धारा",
    nameEn: "Electric current",
    meaningHi: "किसी चालक से प्रति सेकंड बहने वाले विद्युत आवेश की मात्रा।",
    meaningEn: "Amount of electric charge flowing through a conductor per second.",
    unitHi: "एम्पियर (A)",
    unitEn: "ampere (A)",
  },
  {
    symbol: "R",
    nameHi: "प्रतिरोध",
    nameEn: "Resistance",
    meaningHi: "चालक का वह गुण जो विद्युत धारा के प्रवाह का विरोध करता है।",
    meaningEn: "Property of a conductor that opposes the flow of electric current.",
    unitHi: "ओम (Ω)",
    unitEn: "ohm (Ω)",
  },
  {
    symbol: "Q",
    nameHi: "विद्युत आवेश",
    nameEn: "Electric charge",
    meaningHi: "परिपथ से होकर प्रवाहित कुल आवेश की मात्रा।",
    meaningEn: "Total quantity of electric charge passing through the circuit.",
    unitHi: "कूलॉम (C)",
    unitEn: "coulomb (C)",
  },
  {
    symbol: "t",
    nameHi: "समय",
    nameEn: "Time",
    meaningHi: "वह समय अवधि जिसमें आवेश प्रवाहित होता है।",
    meaningEn: "Duration over which the electric charge flows.",
    unitHi: "सेकंड (s)",
    unitEn: "second (s)",
  },
  {
    symbol: "P",
    nameHi: "विद्युत शक्ति (मूल उदाहरण)",
    nameEn: "Electric power (original example)",
    meaningHi: "प्रति सेकंड व्यय या स्थानांतरित विद्युत ऊर्जा।",
    meaningEn: "Electrical energy transferred or dissipated per second.",
    unitHi: "वाट (W)",
    unitEn: "watt (W)",
  },
];

// Authored original demo trees aligned with NCERT Class 10 Hindi Science Ch. 11 concepts.
// Units and Hindi pronunciation must be verified by a competent Hindi science reviewer before approval.
export const CHAPTER_11_EQUATIONS = [
  {
    id: "eq_ohms_law",
    titleHi: "ओम का नियम (V = I × R)",
    titleEn: "Ohm's Law (V = I × R)",
    plainText: "V = I × R",
    spokenHi: "वी बराबर आई गुणा आर। विभवांतर बराबर विद्युत धारा गुणा प्रतिरोध।",
    source: "SparshSTEM original demo aligned with NCERT Class 10 Hindi Science Ch. 11 (Vidyut) concepts; no PDF copied.",
    sourceRef: "अध्याय 11: विद्युत (ओम का नियम — सटीक PDF पृष्ठ संख्या मानव सत्यापन लंबित)",
    provenance: "original_demo",
    pronunciationNoteHi:
      "संरचना (ट्री) नेविगेशन और क्रम संभालती है; उच्चारण समीक्षा-योग्य हिन्दी ऑडियो क्लिप से आता है। सटीकता का दावा करने से पहले योग्य हिन्दी विज्ञान समीक्षक से इकाइयाँ और उच्चारण जाँचें।",
    tree: {
      id: "ohm_root",
      nodeType: "equation",
      labelHi: "पूरा समीकरण",
      labelEn: "Whole equation",
      spokenHi: "वी बराबर आई गुणा आर।",
      operator: "=",
      left: {
        id: "ohm_v",
        nodeType: "symbol",
        labelHi: "बायाँ पक्ष: प्रतीक V",
        labelEn: "Left side: symbol V",
        spokenHi: "वी, यानी विभवांतर। इसकी इकाई वोल्ट है।",
        meaningHi: "दो बिंदुओं के बीच विभवांतर।",
        meaningEn: "Potential difference between two points.",
        unitHi: "वोल्ट (V)",
        unitEn: "volt (V)",
        symbol: "V",
      },
      right: {
        id: "ohm_prod",
        nodeType: "binary",
        labelHi: "दायाँ पक्ष: गुणनफल I × R",
        labelEn: "Right side: product I × R",
        spokenHi: "आई गुणा आर, यानी विद्युत धारा और प्रतिरोध का गुणनफल।",
        operator: "×",
        left: {
          id: "ohm_i",
          nodeType: "symbol",
          labelHi: "प्रतीक I (पहला गुणक)",
          labelEn: "Symbol I (first factor)",
          spokenHi: "आई, यानी विद्युत धारा। इसकी इकाई एम्पियर है।",
          meaningHi: "प्रति सेकंड प्रवाहित विद्युत आवेश।",
          meaningEn: "Electric current flowing per second.",
          unitHi: "एम्पियर (A)",
          unitEn: "ampere (A)",
          symbol: "I",
        },
        right: {
          id: "ohm_r",
          nodeType: "symbol",
          labelHi: "प्रतीक R (दूसरा गुणक)",
          labelEn: "Symbol R (second factor)",
          spokenHi: "आर, यानी प्रतिरोध। इसकी इकाई ओम है।",
          meaningHi: "विद्युत धारा के प्रवाह का विरोध करने वाला गुण।",
          meaningEn: "Opposition to the flow of electric current.",
          unitHi: "ओम (Ω)",
          unitEn: "ohm (Ω)",
          symbol: "R",
        },
      },
    },
    workedExample: {
      titleHi: "हल उदाहरण: 6 वोल्ट और 3 ओम प्रतिरोधक",
      titleEn: "Worked example: 6 volts across a 3 ohm resistor",
      voltageV: 6,
      resistanceOhm: 3,
      expectedCurrentA: 2,
      summaryHi: "6 वोल्ट ÷ 3 ओम = 2 एम्पियर (I = V / R)।",
    },
  },
  {
    id: "eq_current",
    titleHi: "विद्युत धारा सूत्र (I = Q / t)",
    titleEn: "Electric Current Formula (I = Q / t)",
    plainText: "I = Q / t",
    spokenHi: "आई बराबर क्यू बटे टी। विद्युत धारा बराबर विद्युत आवेश बटे समय।",
    source: "SparshSTEM original demo aligned with NCERT Class 10 Hindi Science Ch. 11 (Vidyut) concepts; no PDF copied.",
    sourceRef: "अध्याय 11: विद्युत (विद्युत धारा — सटीक PDF पृष्ठ संख्या मानव सत्यापन लंबित)",
    provenance: "original_demo",
    pronunciationNoteHi:
      "अंश (Q) और हर (t) अलग-अलग बच्चों के रूप में सहेजे गए हैं ताकि बोलने का क्रम स्पष्ट रहे। वास्तविक उच्चारण की पुष्टि समीक्षक से करें।",
    tree: {
      id: "cur_root",
      nodeType: "equation",
      labelHi: "पूरा समीकरण",
      labelEn: "Whole equation",
      spokenHi: "आई बराबर क्यू बटे टी।",
      operator: "=",
      left: {
        id: "cur_i",
        nodeType: "symbol",
        labelHi: "बायाँ पक्ष: प्रतीक I",
        labelEn: "Left side: symbol I",
        spokenHi: "आई, यानी विद्युत धारा। इसकी इकाई एम्पियर है।",
        meaningHi: "चालक से प्रति सेकंड बहने वाला आवेश।",
        meaningEn: "Electric current flowing per second.",
        unitHi: "एम्पियर (A)",
        unitEn: "ampere (A)",
        symbol: "I",
      },
      right: {
        id: "cur_frac",
        nodeType: "fraction",
        labelHi: "दायाँ पक्ष: भिन्न Q / t",
        labelEn: "Right side: fraction Q / t",
        spokenHi: "भिन्न क्यू बटे टी। अंश क्यू और हर टी।",
        numerator: {
          id: "cur_q",
          nodeType: "symbol",
          labelHi: "अंश: प्रतीक Q",
          labelEn: "Numerator: symbol Q",
          spokenHi: "अंश क्यू, यानी विद्युत आवेश। इसकी इकाई कूलॉम है।",
          meaningHi: "कुल प्रवाहित विद्युत आवेश।",
          meaningEn: "Total electric charge flowing.",
          unitHi: "कूलॉम (C)",
          unitEn: "coulomb (C)",
          symbol: "Q",
        },
        denominator: {
          id: "cur_t",
          nodeType: "symbol",
          labelHi: "हर: प्रतीक t",
          labelEn: "Denominator: symbol t",
          spokenHi: "हर टी, यानी समय। इसकी इकाई सेकंड है।",
          meaningHi: "आवेश प्रवाह में लगा समय।",
          meaningEn: "Time duration of charge flow.",
          unitHi: "सेकंड (s)",
          unitEn: "second (s)",
          symbol: "t",
        },
      },
    },
    workedExample: null,
  },
  {
    id: "eq_power_original",
    titleHi: "मूल उदाहरण: विद्युत शक्ति (P_R = I² × R)",
    titleEn: "Original example: Electric Power (P_R = I² × R)",
    plainText: "P_R = I^2 × R",
    spokenHi:
      "पी सबस्क्रिप्ट आर बराबर आई का वर्ग गुणा आर। प्रतिरोधक में शक्ति बराबर विद्युत धारा का वर्ग गुणा प्रतिरोध।",
    source:
      "SparshSTEM original labelled example showing distinct subscript and exponent nodes (NOT a copied textbook figure).",
    sourceRef: "मूल उदाहरण (पाठ्यपुस्तक का सत्यापित घातांक नहीं — अलग से चिह्नित)",
    provenance: "original_demo",
    pronunciationNoteHi:
      "इसमें उप-चिह्न (P_R) और घातांक (I²) अलग-अलग नोड प्रकारों के रूप में सहेजे गए हैं ताकि प्रतीक, सबस्क्रिप्ट और घात कभी न मिलें।",
    tree: {
      id: "pow_root",
      nodeType: "equation",
      labelHi: "पूरा समीकरण (मूल उदाहरण)",
      labelEn: "Whole equation (original example)",
      spokenHi: "पी सबस्क्रिप्ट आर बराबर आई की घात दो गुणा आर।",
      operator: "=",
      left: {
        id: "pow_sub",
        nodeType: "subscript",
        labelHi: "बायाँ पक्ष: उप-चिह्न पद P_R",
        labelEn: "Left side: subscript term P_R",
        spokenHi: "पी सबस्क्रिप्ट आर, यानी प्रतिरोधक आर में विद्युत शक्ति। इसकी इकाई वाट है।",
        meaningHi: "प्रतिरोधक R में प्रति सेकंड व्यय विद्युत ऊर्जा।",
        meaningEn: "Electric power dissipated in resistor R.",
        unitHi: "वाट (W)",
        unitEn: "watt (W)",
        base: {
          id: "pow_p_base",
          nodeType: "symbol",
          labelHi: "आधार प्रतीक P",
          labelEn: "Base symbol P",
          spokenHi: "आधार प्रतीक पी, यानी विद्युत शक्ति।",
          meaningHi: "विद्युत शक्ति।",
          meaningEn: "Electric power.",
          unitHi: "वाट (W)",
          unitEn: "watt (W)",
          symbol: "P",
        },
        subscript: {
          id: "pow_p_sub",
          nodeType: "symbol",
          labelHi: "उप-चिह्न (Subscript) R",
          labelEn: "Subscript R",
          spokenHi: "उप-चिह्न आर, यानी वह प्रतिरोधक जिसकी शक्ति देखी जा रही है।",
          meaningHi: "प्रतिरोधक को चिह्नित करने वाला उप-चिह्न।",
          meaningEn: "Subscript identifying the resistor.",
          unitHi: "—",
          unitEn: "—",
          symbol: "R",
        },
      },
      right: {
        id: "pow_prod",
        nodeType: "binary",
        labelHi: "दायाँ पक्ष: गुणनफल I² × R",
        labelEn: "Right side: product I² × R",
        spokenHi: "आई की घात दो गुणा आर।",
        operator: "×",
        left: {
          id: "pow_i2",
          nodeType: "power",
          labelHi: "घातांक पद I²",
          labelEn: "Power term I²",
          spokenHi: "आई की घात दो, यानी विद्युत धारा का वर्ग।",
          base: {
            id: "pow_i_base",
            nodeType: "symbol",
            labelHi: "आधार प्रतीक I",
            labelEn: "Base symbol I",
            spokenHi: "आधार आई, यानी विद्युत धारा।",
            meaningHi: "विद्युत धारा।",
            meaningEn: "Electric current.",
            unitHi: "एम्पियर (A)",
            unitEn: "ampere (A)",
            symbol: "I",
          },
          exponent: {
            id: "pow_i_exp",
            nodeType: "number",
            labelHi: "घातांक (Exponent) 2",
            labelEn: "Exponent 2",
            spokenHi: "घातांक दो, यानी वर्ग।",
            value: 2,
          },
        },
        right: {
          id: "pow_r",
          nodeType: "symbol",
          labelHi: "प्रतीक R (दूसरा गुणक)",
          labelEn: "Symbol R (second factor)",
          spokenHi: "आर, यानी प्रतिरोध। इसकी इकाई ओम है।",
          meaningHi: "विद्युत धारा के प्रवाह का विरोध करने वाला गुण।",
          meaningEn: "Opposition to the flow of electric current.",
          unitHi: "ओम (Ω)",
          unitEn: "ohm (Ω)",
          symbol: "R",
        },
      },
    },
    workedExample: null,
  },
];

export function buildNodeAudioClipId(nodeId) {
  return `eq_${nodeId}`;
}

export function validateMathNode(node, seenIds = new Set(), depth = 1, counter = { count: 0 }) {
  const errors = [];
  if (!node || typeof node !== "object" || Array.isArray(node)) {
    return ["Expression node must be an object."];
  }
  if (depth > MAX_TREE_DEPTH) {
    return [`Expression tree exceeds max depth ${MAX_TREE_DEPTH}.`];
  }
  counter.count += 1;
  if (counter.count > MAX_TREE_NODES) {
    return [`Expression tree exceeds max nodes ${MAX_TREE_NODES}.`];
  }

  const { id, nodeType } = node;
  if (typeof id !== "string" || !SAFE_ID_RE.test(id)) {
    errors.push(`Invalid math node ID: ${String(id)}`);
  } else if (seenIds.has(id)) {
    errors.push(`Duplicate math node ID: ${id}`);
  } else {
    seenIds.add(id);
  }

  if (!ALLOWED_NODE_TYPES.includes(nodeType)) {
    errors.push(`Disallowed nodeType: ${String(nodeType)}`);
    return errors;
  }

  for (const field of ["labelHi", "labelEn", "spokenHi"]) {
    const val = node[field];
    if (typeof val !== "string" || val.trim() === "") {
      errors.push(`Node '${id}' missing non-empty '${field}'.`);
    } else if (UNSAFE_MARKUP_RE.test(val)) {
      errors.push(`Unsafe markup detected in '${id}.${field}'.`);
    }
  }

  const required = REQUIRED_FIELDS[nodeType];
  for (const key of Object.keys(node)) {
    if (
      ["operator", "symbol", "value", "left", "right", "numerator", "denominator", "base", "exponent", "subscript"].includes(
        key
      ) &&
      !required.includes(key) &&
      node[key] !== undefined &&
      node[key] !== null
    ) {
      errors.push(`Node '${id}' (${nodeType}) forbids field '${key}'.`);
    }
  }
  for (const key of required) {
    if (node[key] === undefined || node[key] === null) {
      errors.push(`Node '${id}' (${nodeType}) requires field '${key}'.`);
    }
  }

  if (nodeType === "equation" && node.operator !== "=") {
    errors.push(`Equation node '${id}' must use operator '='.`);
  }
  if (nodeType === "binary" && !["×", "+", "−"].includes(node.operator)) {
    errors.push(`Binary node '${id}' uses disallowed operator '${String(node.operator)}'.`);
  }
  if (nodeType === "symbol" && (typeof node.symbol !== "string" || !SAFE_SYMBOL_RE.test(node.symbol))) {
    errors.push(`Invalid symbol in '${id}': ${String(node.symbol)}`);
  }
  if (
    nodeType === "number" &&
    (typeof node.value !== "number" || !Number.isFinite(node.value))
  ) {
    errors.push(`Number node '${id}' requires a finite number.`);
  }

  for (const childKey of CHILD_KEYS[nodeType]) {
    if (node[childKey]) {
      errors.push(...validateMathNode(node[childKey], seenIds, depth + 1, counter));
    }
  }
  return errors;
}

export function validateEquationTree(equation) {
  if (!equation || typeof equation !== "object") {
    return { valid: false, errors: ["Equation object is missing."] };
  }
  if (!equation.tree) {
    return { valid: false, errors: ["Equation has no expression tree."] };
  }
  const errors = validateMathNode(equation.tree);
  return { valid: errors.length === 0, errors };
}

export function indexMathTree(root) {
  const nodesById = new Map();
  const parentById = new Map();
  const childrenById = new Map();
  const depthById = new Map();
  const orderedIds = [];

  function walk(node, parentId, depth) {
    if (!node || !node.id) {
      return;
    }
    nodesById.set(node.id, node);
    parentById.set(node.id, parentId);
    depthById.set(node.id, depth);
    orderedIds.push(node.id);

    const keys = CHILD_KEYS[node.nodeType] ?? [];
    const childIds = [];
    for (const key of keys) {
      const child = node[key];
      if (child && child.id) {
        childIds.push(child.id);
        walk(child, node.id, depth + 1);
      }
    }
    childrenById.set(node.id, childIds);
  }

  walk(root, null, 0);
  return { rootId: root?.id ?? null, nodesById, parentById, childrenById, depthById, orderedIds };
}

export function getChildRoleLabel(parentNode, childId, uiLang = "hi") {
  if (!parentNode || !childId) {
    return uiLang === "hi" ? "मूल समीकरण" : "Root equation";
  }
  const entries = [
    ["left", uiLang === "hi" ? "बायाँ पक्ष" : "Left side"],
    ["right", uiLang === "hi" ? "दायाँ पक्ष" : "Right side"],
    ["numerator", uiLang === "hi" ? "अंश" : "Numerator"],
    ["denominator", uiLang === "hi" ? "हर" : "Denominator"],
    ["base", uiLang === "hi" ? "आधार" : "Base"],
    ["exponent", uiLang === "hi" ? "घातांक" : "Exponent"],
    ["subscript", uiLang === "hi" ? "उप-चिह्न" : "Subscript"],
  ];
  for (const [key, label] of entries) {
    if (parentNode[key]?.id === childId) {
      return label;
    }
  }
  return uiLang === "hi" ? "पद" : "Term";
}

export function getNavigationState(index, currentId) {
  if (!index || !currentId || !index.nodesById.has(currentId)) {
    return {
      canEnter: false,
      canPrevSibling: false,
      canNextSibling: false,
      canReturnParent: false,
      firstChildId: null,
      prevSiblingId: null,
      nextSiblingId: null,
      parentId: null,
      siblingPosition: 0,
      siblingCount: 0,
      depth: 0,
    };
  }

  const children = index.childrenById.get(currentId) ?? [];
  const parentId = index.parentById.get(currentId) ?? null;
  const siblings = parentId ? index.childrenById.get(parentId) ?? [] : [currentId];
  const pos = siblings.indexOf(currentId);

  return {
    canEnter: children.length > 0,
    canPrevSibling: pos > 0,
    canNextSibling: pos >= 0 && pos < siblings.length - 1,
    canReturnParent: parentId !== null,
    firstChildId: children[0] ?? null,
    prevSiblingId: pos > 0 ? siblings[pos - 1] : null,
    nextSiblingId: pos >= 0 && pos < siblings.length - 1 ? siblings[pos + 1] : null,
    parentId,
    siblingPosition: pos >= 0 ? pos + 1 : 0,
    siblingCount: siblings.length,
    depth: index.depthById.get(currentId) ?? 0,
  };
}

export function buildPlainTextFromTree(node) {
  if (!node) {
    return "";
  }
  switch (node.nodeType) {
    case "symbol":
      return node.symbol;
    case "number":
      return String(node.value);
    case "equation":
      return `${buildPlainTextFromTree(node.left)} = ${buildPlainTextFromTree(node.right)}`;
    case "binary":
      return `${buildPlainTextFromTree(node.left)} ${node.operator} ${buildPlainTextFromTree(node.right)}`;
    case "fraction":
      return `${buildPlainTextFromTree(node.numerator)} / ${buildPlainTextFromTree(node.denominator)}`;
    case "power":
      return `${buildPlainTextFromTree(node.base)}^${buildPlainTextFromTree(node.exponent)}`;
    case "subscript":
      return `${buildPlainTextFromTree(node.base)}_${buildPlainTextFromTree(node.subscript)}`;
    default:
      return "";
  }
}

function escapeXml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Pure string serializer for tests and auditing; React renders native JSX nodes instead of injecting strings.
export function serializeSafeMathML(root) {
  if (!root || validateMathNode(root).length > 0) {
    return "";
  }
  function render(node) {
    switch (node.nodeType) {
      case "symbol":
        return `<mi>${escapeXml(node.symbol)}</mi>`;
      case "number":
        return `<mn>${escapeXml(node.value)}</mn>`;
      case "equation":
        return `<mrow>${render(node.left)}<mo>=</mo>${render(node.right)}</mrow>`;
      case "binary":
        return `<mrow>${render(node.left)}<mo>${escapeXml(node.operator)}</mo>${render(node.right)}</mrow>`;
      case "fraction":
        return `<mfrac>${render(node.numerator)}${render(node.denominator)}</mfrac>`;
      case "power":
        return `<msup>${render(node.base)}${render(node.exponent)}</msup>`;
      case "subscript":
        return `<msub>${render(node.base)}${render(node.subscript)}</msub>`;
      default:
        return "";
    }
  }
  return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">${render(root)}</math>`;
}

export function calculateOhmsLawCurrent(rawVoltage, rawResistance) {
  const vStr = String(rawVoltage ?? "").trim();
  const rStr = String(rawResistance ?? "").trim();
  if (vStr === "" || rStr === "") {
    return {
      ok: false,
      errorCode: "missing_input",
      messageHi: "कृपया विभवांतर (V) और प्रतिरोध (Ω) दोनों के मान दर्ज करें।",
      messageEn: "Enter both voltage (V) and resistance (Ω).",
    };
  }
  const v = Number(vStr);
  const r = Number(rStr);
  if (!Number.isFinite(v) || !Number.isFinite(r)) {
    return {
      ok: false,
      errorCode: "non_finite",
      messageHi: "केवल सीमित संख्यात्मक मान स्वीकार किए जाते हैं।",
      messageEn: "Only finite numeric values are accepted.",
    };
  }
  if (r === 0) {
    return {
      ok: false,
      errorCode: "division_by_zero",
      messageHi: "शून्य प्रतिरोध (0 Ω) से भाग संभव नहीं है (शून्य से भाग त्रुटि)।",
      messageEn: "Cannot divide by zero resistance (0 Ω).",
    };
  }
  if (r < 0) {
    return {
      ok: false,
      errorCode: "negative_resistance",
      messageHi: "अमान्य प्रतिरोध: सामान्य प्रतिरोधक का प्रतिरोध शून्य से अधिक होना चाहिए।",
      messageEn: "Invalid resistance: resistance must be greater than zero ohms.",
    };
  }
  const currentA = Math.round((v / r) * 1e6) / 1e6;
  return {
    ok: true,
    voltageV: v,
    resistanceOhm: r,
    currentA,
    messageHi: `${v} वोल्ट ÷ ${r} ओम = ${currentA} एम्पियर।`,
    messageEn: `${v} volts across a ${r} ohm resistor gives ${currentA} amperes.`,
  };
}
