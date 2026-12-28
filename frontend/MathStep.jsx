// Accessible offline equation explorer with safe native MathML, tree navigation, and Ohm's law check.
import { useEffect, useMemo, useRef, useState } from "react";
import { ALLOWED_RATES, findReviewedAudioAsset } from "./audio.js";
import {
  CHAPTER_11_EQUATIONS,
  SYMBOL_GLOSSARY,
  buildNodeAudioClipId,
  buildPlainTextFromTree,
  calculateOhmsLawCurrent,
  getChildRoleLabel,
  getNavigationState,
  indexMathTree,
  validateEquationTree,
} from "./mathLogic.js";

const NODE_TYPE_LABELS = {
  hi: {
    equation: "समीकरण",
    binary: "संकारक समूह",
    fraction: "भिन्न (अंश / हर)",
    power: "घातांक (Power)",
    subscript: "उप-चिह्न (Subscript)",
    symbol: "प्रतीक",
    number: "संख्या",
  },
  en: {
    equation: "Equation",
    binary: "Operator group",
    fraction: "Fraction (numerator / denominator)",
    power: "Power (base / exponent)",
    subscript: "Subscript",
    symbol: "Symbol",
    number: "Number",
  },
};

const COPY = {
  hi: {
    heading: "समीकरण चरण-दर-चरण (MathML और ट्री नेविगेशन)",
    intro:
      "हर सूत्र एक सुरक्षित और सत्यापित ट्री के रूप में सहेजा गया है। इसे किसी इंटरनेट CDN या MathJax के बिना ऑफ़लाइन नेटिव MathML और सादा पाठ में दिखाया जाता है।",
    selectorLabel: "समीकरण चुनें",
    demoBadge: "मूल उदाहरण (पाठ्यपुस्तक नहीं)",
    reviewedBadge: "समीक्षित पाठ समीकरण",
    plainFallbackLabel: "सादा पाठ विकल्प (Plain text fallback):",
    mathRegionLabel: "समीकरण दृश्य",
    structureNote:
      "संरचना (ट्री) नेविगेशन और क्रम संभालती है; उच्चारण समीक्षा-योग्य हिन्दी ऑडियो क्लिप से आता है।",
    reviewerWarning:
      "सटीकता का दावा करने से पहले योग्य हिन्दी विज्ञान समीक्षक से इकाइयाँ और हिन्दी उच्चारण सत्यापित करें।",
    sourcePrefix: "स्रोत",
    sourceRefPrefix: "संदर्भ",
    navGroupLabel: "समीकरण ट्री नियंत्रण",
    selectedTermLabel: "चयनित पद",
    depthLabel: (depth) => `स्तर ${depth + 1}`,
    siblingLabel: (pos, total) => `सहपद ${pos} / ${total}`,
    enterTerm: "पद में प्रवेश करें",
    prevSibling: "पिछला सहपद",
    nextSibling: "अगला सहपद",
    returnParent: "मूल पद पर लौटें",
    audioGroupLabel: "समीकरण ऑडियो नियंत्रण",
    hearWhole: "पूरा समीकरण सुनें",
    hearTerm: "चयनित पद सुनें",
    replaySpeed: "चयनित गति पर फिर सुनें",
    stopAudio: "बंद करें",
    speedLabel: "गति",
    audioReviewedTag: "समीक्षित ऑडियो क्लिप संलग्न है।",
    audioClipMissingTag: (clipId) =>
      `समीक्षित ऑडियो क्लिप (${clipId}) इस पैक में संलग्न नहीं है।`,
    narrationOffNotice:
      "ऐप वाचन अभी बंद है (TalkBack सुरक्षित डिफ़ॉल्ट)। ऊपर परिपथ कार्ड में ऐप वाचन चालू करने के बाद ही ब्राउज़र आवाज़ चलेगी; पूरा हिन्दी पाठ यहाँ उपलब्ध है।",
    noVoiceNotice:
      "इस डिवाइस पर hi-IN ब्राउज़र आवाज़ उपलब्ध नहीं है। बिना आवाज़ के भी पूरा हिन्दी पाठ और ट्री नेविगेशन उपलब्ध हैं।",
    meaningPrefix: "अर्थ",
    unitPrefix: "इकाई",
    glossaryHeading: "प्रतीकों का अर्थ (V, I, R, Q, t, P)",
    workedHeading: "निर्धारित अंकगणित अभ्यास (ओम का नियम: I = V / R)",
    voltageInput: "विभवांतर V (वोल्ट)",
    resistanceInput: "प्रतिरोध R (ओम, Ω)",
    calculateBtn: "धारा निकालें (I = V / R)",
    resetCalcBtn: "6 V, 3 Ω पर रीसेट करें",
  },
  en: {
    heading: "Step-by-Step Equations (Safe MathML & Tree Navigation)",
    intro:
      "Each formula is stored as a validated allowlisted tree and rendered offline using native MathML plus a plain-text fallback — no internet CDN or bundled MathJax required.",
    selectorLabel: "Choose equation",
    demoBadge: "Original example (not textbook)",
    reviewedBadge: "Reviewed pack equation",
    plainFallbackLabel: "Plain text fallback:",
    mathRegionLabel: "Equation display",
    structureNote:
      "The expression structure supports navigation and order; the reviewed audio clip supplies pronunciation.",
    reviewerWarning:
      "Verify units and Hindi pronunciation with a competent Hindi science reviewer before claiming accuracy.",
    sourcePrefix: "Source",
    sourceRefPrefix: "Reference",
    navGroupLabel: "Equation tree controls",
    selectedTermLabel: "Selected term",
    depthLabel: (depth) => `Level ${depth + 1}`,
    siblingLabel: (pos, total) => `Sibling ${pos} of ${total}`,
    enterTerm: "Enter term",
    prevSibling: "Previous sibling",
    nextSibling: "Next sibling",
    returnParent: "Return to parent",
    audioGroupLabel: "Equation audio controls",
    hearWhole: "Hear whole equation",
    hearTerm: "Hear selected term",
    replaySpeed: "Replay at chosen speed",
    stopAudio: "Stop",
    speedLabel: "Speed",
    audioReviewedTag: "Reviewed Hindi audio clip attached.",
    audioClipMissingTag: (clipId) =>
      `No reviewed audio clip (${clipId}) is attached to this pack yet.`,
    narrationOffNotice:
      "App narration is currently off (TalkBack-safe default). Enable app narration above to use browser speech fallback; full Hindi text stays visible below.",
    noVoiceNotice:
      "No hi-IN browser voice is available on this device. Full Hindi text and tree navigation work offline without speech.",
    meaningPrefix: "Meaning",
    unitPrefix: "Unit",
    glossaryHeading: "What V, I, R, Q, t, and P mean",
    workedHeading: "Deterministic Ohm's Law Check (I = V / R)",
    voltageInput: "Voltage V (volts)",
    resistanceInput: "Resistance R (ohms, Ω)",
    calculateBtn: "Calculate current (I = V / R)",
    resetCalcBtn: "Reset to 6 V, 3 Ω",
  },
};

function renderMathMLNode(node, activeId) {
  if (!node) {
    return null;
  }
  const activeClass = node.id === activeId ? "math-node-active" : undefined;

  // Render strictly allowlisted React MathML JSX elements — never dangerouslySetInnerHTML.
  switch (node.nodeType) {
    case "symbol":
      return (
        <mi key={node.id} className={activeClass}>
          {node.symbol}
        </mi>
      );
    case "number":
      return (
        <mn key={node.id} className={activeClass}>
          {String(node.value)}
        </mn>
      );
    case "equation":
      return (
        <mrow key={node.id} className={activeClass}>
          {renderMathMLNode(node.left, activeId)}
          <mo>=</mo>
          {renderMathMLNode(node.right, activeId)}
        </mrow>
      );
    case "binary":
      return (
        <mrow key={node.id} className={activeClass}>
          {renderMathMLNode(node.left, activeId)}
          <mo>{node.operator}</mo>
          {renderMathMLNode(node.right, activeId)}
        </mrow>
      );
    case "fraction":
      return (
        <mfrac key={node.id} className={activeClass}>
          {renderMathMLNode(node.numerator, activeId)}
          {renderMathMLNode(node.denominator, activeId)}
        </mfrac>
      );
    case "power":
      return (
        <msup key={node.id} className={activeClass}>
          {renderMathMLNode(node.base, activeId)}
          {renderMathMLNode(node.exponent, activeId)}
        </msup>
      );
    case "subscript":
      return (
        <msub key={node.id} className={activeClass}>
          {renderMathMLNode(node.base, activeId)}
          {renderMathMLNode(node.subscript, activeId)}
        </msub>
      );
    default:
      return null;
  }
}

export default function MathStep({
  pack,
  uiLang = "hi",
  audioState,
  onPlayClip,
  onReplayClip,
  onStopAudio,
  onAudioRateChange,
  onAnnounce,
}) {
  const copy = COPY[uiLang];
  const nodeLabels = NODE_TYPE_LABELS[uiLang];
  const termHeadingRef = useRef(null);
  const pendingFocusRef = useRef(false);

  const equations = useMemo(() => {
    const list = [...CHAPTER_11_EQUATIONS];
    const packEq = pack?.equation;
    if (packEq && packEq.tree && validateEquationTree(packEq).valid) {
      list.unshift({
        ...packEq,
        id: packEq.id || "pack_equation",
        titleEn: packEq.titleEn || packEq.titleHi,
        plainText: packEq.plainText || buildPlainTextFromTree(packEq.tree),
        provenance: pack?.provenance === "reviewed_pack" ? "reviewed_pack" : packEq.provenance || "original_demo",
      });
    }
    return list;
  }, [pack]);

  const [selectedEqId, setSelectedEqId] = useState(equations[0]?.id ?? "eq_ohms_law");
  const activeEq = useMemo(
    () => equations.find((item) => item.id === selectedEqId) ?? equations[0],
    [equations, selectedEqId]
  );

  const treeValidation = useMemo(() => validateEquationTree(activeEq), [activeEq]);
  const treeIndex = useMemo(
    () => (treeValidation.valid ? indexMathTree(activeEq.tree) : null),
    [activeEq, treeValidation.valid]
  );

  const [activeNodeId, setActiveNodeId] = useState(() => activeEq?.tree?.id ?? null);
  const [statusLine, setStatusLine] = useState("");
  const [voltageInput, setVoltageInput] = useState("6");
  const [resistanceInput, setResistanceInput] = useState("3");
  const [calcResult, setCalcResult] = useState(() => calculateOhmsLawCurrent("6", "3"));

  // Keep selected node anchored to the equation root when switching equations or packs.
  useEffect(() => {
    const rootId = treeIndex?.rootId ?? null;
    setActiveNodeId(rootId);
    setStatusLine(activeEq?.spokenHi ?? "");
  }, [activeEq, treeIndex]);

  useEffect(() => {
    if (pendingFocusRef.current) {
      termHeadingRef.current?.focus();
      pendingFocusRef.current = false;
    }
  }, [activeNodeId]);

  const currentNode =
    (treeIndex && activeNodeId && treeIndex.nodesById.get(activeNodeId)) ||
    (treeIndex ? treeIndex.nodesById.get(treeIndex.rootId) : null);
  const parentNode =
    currentNode && treeIndex?.parentById.get(currentNode.id)
      ? treeIndex.nodesById.get(treeIndex.parentById.get(currentNode.id))
      : null;
  const nav = useMemo(
    () => getNavigationState(treeIndex, currentNode?.id),
    [treeIndex, currentNode]
  );

  const wholeClipId = activeEq?.id === "pack_equation" ? "equation" : activeEq?.id ?? "equation";
  const wholeAudioAsset =
    findReviewedAudioAsset(pack, "equation") || findReviewedAudioAsset(pack, wholeClipId);
  const termClipId = currentNode ? buildNodeAudioClipId(currentNode.id) : null;
  const termAudioAsset = termClipId ? findReviewedAudioAsset(pack, termClipId) : null;

  const isLegacyTextOnly = Boolean(pack?.equation && !pack.equation.tree);
  const hasBrowserHindiVoice = audioState?.voiceStatus === "ready";
  const narrationEnabled = Boolean(audioState?.narrationEnabled);

  function announceAndShow(message) {
    setStatusLine(message);
    onAnnounce?.(message);
  }

  function handleSelectEquation(eqId) {
    if (eqId === selectedEqId) {
      return;
    }
    onStopAudio?.();
    setSelectedEqId(eqId);
  }

  function moveToNode(nextId, focusAfter = false) {
    if (!nextId || !treeIndex?.nodesById.has(nextId)) {
      return;
    }
    onStopAudio?.();
    const nextNode = treeIndex.nodesById.get(nextId);
    const nextParent = treeIndex.parentById.get(nextId)
      ? treeIndex.nodesById.get(treeIndex.parentById.get(nextId))
      : null;
    const roleLabel = getChildRoleLabel(nextParent, nextId, uiLang);
    if (focusAfter) {
      pendingFocusRef.current = true;
    }
    setActiveNodeId(nextId);
    announceAndShow(
      uiLang === "hi"
        ? `${roleLabel}: ${nextNode.spokenHi}`
        : `${roleLabel}: ${nextNode.labelEn}. ${nextNode.spokenHi}`
    );
  }

  function buildAudioNote(audioAsset) {
    if (audioAsset) {
      return "";
    }
    if (!narrationEnabled) {
      return copy.narrationOffNotice;
    }
    if (!hasBrowserHindiVoice) {
      return copy.noVoiceNotice;
    }
    return "";
  }

  function handlePlayRequest(clipId, audioAsset, text, isReplay = false) {
    if (!text) {
      return;
    }
    const req = { clipId, audioAsset: audioAsset || null, text };
    const started = isReplay ? onReplayClip?.(req) : onPlayClip?.(req);
    const fallbackNote = started ? "" : buildAudioNote(audioAsset);
    announceAndShow(fallbackNote ? `${text} ${fallbackNote}` : text);
  }

  function handleCalculate(event) {
    event.preventDefault();
    const result = calculateOhmsLawCurrent(voltageInput, resistanceInput);
    setCalcResult(result);
    announceAndShow(uiLang === "hi" ? result.messageHi : result.messageEn);
  }

  function handleResetCalc() {
    setVoltageInput("6");
    setResistanceInput("3");
    const result = calculateOhmsLawCurrent("6", "3");
    setCalcResult(result);
    announceAndShow(uiLang === "hi" ? result.messageHi : result.messageEn);
  }

  const plainText = activeEq ? activeEq.plainText || buildPlainTextFromTree(activeEq.tree) : "";
  const isOriginalDemo = activeEq?.provenance !== "reviewed_pack";
  const currentRoleLabel = getChildRoleLabel(parentNode, currentNode?.id, uiLang);

  return (
    <section className="card math-card" aria-labelledby="math-step-heading">
      <div className="chapter-top-row">
        <div className="module-header-stack">
          <p className="module-kicker module-kicker-navy">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
              <path d="M3 4.5H13M3 11.5H13M5.5 7L4 8.5L5.5 10M10.5 7L12 8.5L10.5 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {uiLang === "hi" ? "समीकरण अन्वेषक" : "Equation Explorer"}
          </p>
          <h2 id="math-step-heading" className="section-title">
            {copy.heading}
          </h2>
        </div>
        <span className="provenance-badge">
          {isOriginalDemo ? copy.demoBadge : copy.reviewedBadge}
        </span>
      </div>

      <p className="hint">{copy.intro}</p>

      <div className="button-row" role="group" aria-label={copy.selectorLabel}>
        {equations.map((eq) => {
          const selected = eq.id === activeEq?.id;
          return (
            <button
              key={eq.id}
              type="button"
              className={selected ? "btn btn-primary" : "btn btn-secondary"}
              aria-pressed={selected}
              onClick={() => handleSelectEquation(eq.id)}
            >
              {selected ? "✓ " : ""}
              {uiLang === "hi" ? eq.titleHi : eq.titleEn || eq.titleHi}
            </button>
          );
        })}
      </div>

      {isLegacyTextOnly && (
        <div className="detail-box">
          <p className="hint">
            <strong>{pack.equation.titleHi}:</strong> <span lang="hi">{pack.equation.spokenHi}</span>
          </p>
        </div>
      )}

      {!treeValidation.valid ? (
        <div className="error-card studio-alert" role="alert">
          <p>{treeValidation.errors.join(" ")}</p>
        </div>
      ) : (
        <>
          <div className="math-display-box">
            <math
              className="math-native"
              display="block"
              aria-label={`${copy.mathRegionLabel}: ${plainText}`}
            >
              {renderMathMLNode(activeEq.tree, currentNode?.id)}
            </math>
            <p className="math-plain-fallback">
              <span>{copy.plainFallbackLabel} </span>
              <code lang="en">{plainText}</code>
            </p>
          </div>

          <div className="detail-box math-term-box">
            <div className="chapter-top-row">
              <h3
                ref={termHeadingRef}
                tabIndex={-1}
                className="math-term-heading"
              >
                {copy.selectedTermLabel}:{" "}
                {uiLang === "hi" ? currentNode?.labelHi : currentNode?.labelEn}
              </h3>
              <span className="math-type-chip">
                {nodeLabels[currentNode?.nodeType] || currentNode?.nodeType}
              </span>
            </div>

            <p className="math-meta-line">
              <span>{currentRoleLabel}</span> · <span>{copy.depthLabel(nav.depth)}</span>
              {nav.canReturnParent ? (
                <>
                  {" "}
                  · <span>{copy.siblingLabel(nav.siblingPosition, nav.siblingCount)}</span>
                </>
              ) : null}
            </p>

            <p className="math-spoken-line" lang="hi">
              {currentNode?.spokenHi}
            </p>

            {(currentNode?.meaningHi || currentNode?.unitHi) && (
              <p className="hint">
                {currentNode?.meaningHi && (
                  <>
                    <strong>{copy.meaningPrefix}:</strong>{" "}
                    <span lang={uiLang === "hi" ? "hi" : "en"}>
                      {uiLang === "hi"
                        ? currentNode.meaningHi
                        : currentNode.meaningEn || currentNode.meaningHi}
                    </span>
                  </>
                )}
                {currentNode?.meaningHi && currentNode?.unitHi ? " · " : ""}
                {currentNode?.unitHi && (
                  <>
                    <strong>{copy.unitPrefix}:</strong>{" "}
                    <span lang={uiLang === "hi" ? "hi" : "en"}>
                      {uiLang === "hi"
                        ? currentNode.unitHi
                        : currentNode.unitEn || currentNode.unitHi}
                    </span>
                  </>
                )}
              </p>
            )}

            <p className="hint">
              {termAudioAsset
                ? copy.audioReviewedTag
                : termClipId
                ? copy.audioClipMissingTag(termClipId)
                : ""}
            </p>
          </div>

          <div className="button-row" role="group" aria-label={copy.navGroupLabel}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!nav.canEnter}
              onClick={() => moveToNode(nav.firstChildId, !indexHasChildren(treeIndex, nav.firstChildId))}
            >
              {copy.enterTerm}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!nav.canPrevSibling}
              onClick={() => moveToNode(nav.prevSiblingId, nav.siblingPosition - 1 === 1)}
            >
              {copy.prevSibling}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!nav.canNextSibling}
              onClick={() =>
                moveToNode(nav.nextSiblingId, nav.siblingPosition + 1 === nav.siblingCount)
              }
            >
              {copy.nextSibling}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!nav.canReturnParent}
              onClick={() => moveToNode(nav.parentId, true)}
            >
              {copy.returnParent}
            </button>
          </div>

          <div className="button-row" role="group" aria-label={copy.audioGroupLabel}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                handlePlayRequest(wholeClipId, wholeAudioAsset, activeEq.spokenHi, false)
              }
            >
              {copy.hearWhole}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                handlePlayRequest(termClipId, termAudioAsset, currentNode?.spokenHi, false)
              }
            >
              {copy.hearTerm}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                handlePlayRequest(termClipId, termAudioAsset, currentNode?.spokenHi, true)
              }
            >
              {copy.replaySpeed}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => onStopAudio?.()}>
              {copy.stopAudio}
            </button>
            <label className="studio-label-inline" htmlFor="math-speed-select">
              {copy.speedLabel}:{" "}
              <select
                id="math-speed-select"
                className="audio-speed-select"
                value={String(audioState?.rate ?? 1)}
                onChange={(event) => onAudioRateChange?.(Number(event.target.value))}
              >
                {ALLOWED_RATES.map((rate) => (
                  <option key={rate} value={String(rate)}>
                    {rate}×
                  </option>
                ))}
              </select>
            </label>
          </div>

          <p className="audio-active-line math-status-line" lang={uiLang === "hi" ? "hi" : "en"}>
            {statusLine}
          </p>

          <p className="hint">{copy.structureNote}</p>
          <p className="hint">
            <strong>{copy.reviewerWarning}</strong>
          </p>
          <p className="hint">
            <strong>{copy.sourcePrefix}:</strong> <span lang="en">{activeEq.source}</span> ·{" "}
            <strong>{copy.sourceRefPrefix}:</strong>{" "}
            <span lang="hi">{activeEq.sourceRef}</span>
          </p>
        </>
      )}

      <div className="detail-box math-calc-box">
        <h3 className="math-sub-heading">{copy.workedHeading}</h3>
        <form className="math-calc-form" onSubmit={handleCalculate} noValidate>
          <div className="studio-crop-grid">
            <label className="studio-label" htmlFor="math-voltage-input">
              {copy.voltageInput}
              <input
                id="math-voltage-input"
                type="number"
                step="any"
                className="studio-num-input studio-num-full"
                value={voltageInput}
                onChange={(event) => setVoltageInput(event.target.value)}
              />
            </label>
            <label className="studio-label" htmlFor="math-resistance-input">
              {copy.resistanceInput}
              <input
                id="math-resistance-input"
                type="number"
                step="any"
                className="studio-num-input studio-num-full"
                value={resistanceInput}
                onChange={(event) => setResistanceInput(event.target.value)}
              />
            </label>
          </div>
          <div className="button-row">
            <button type="submit" className="btn btn-primary">
              {copy.calculateBtn}
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleResetCalc}>
              {copy.resetCalcBtn}
            </button>
          </div>
        </form>
        <p
          className={calcResult.ok ? "math-calc-result" : "error-card studio-alert"}
          role={calcResult.ok ? undefined : "alert"}
        >
          {uiLang === "hi" ? calcResult.messageHi : calcResult.messageEn}
        </p>
      </div>

      <div className="detail-box">
        <h3 className="math-sub-heading">{copy.glossaryHeading}</h3>
        <dl className="math-glossary">
          {SYMBOL_GLOSSARY.map((entry) => (
            <div key={entry.symbol} className="math-glossary-row">
              <dt>
                <span className="math-glossary-sym" lang="en">
                  {entry.symbol}
                </span>{" "}
                — {uiLang === "hi" ? entry.nameHi : entry.nameEn}
              </dt>
              <dd>
                {uiLang === "hi" ? entry.meaningHi : entry.meaningEn}{" "}
                <span className="math-glossary-unit">
                  ({copy.unitPrefix}: {uiLang === "hi" ? entry.unitHi : entry.unitEn})
                </span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function indexHasChildren(index, nodeId) {
  return Boolean(index && nodeId && (index.childrenById.get(nodeId)?.length ?? 0) > 0);
}
