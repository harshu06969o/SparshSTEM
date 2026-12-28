// Accessible offline practice view: one question at a time, native radios, hints, and separate retry scoring.
import { useEffect, useMemo, useRef, useState } from "react";
import { findReviewedAudioAsset } from "./audio.js";
import {
  CHAPTER_11_PRACTICE_SET,
  getPracticeScoreSummary,
  getRemediationAnchorId,
  loadPracticeProgress,
  recordPracticeAttempt,
  resetPracticeProgress,
  savePracticeProgress,
  validatePracticeItem,
} from "./practiceLogic.js";

const COPY = {
  hi: {
    heading: "अभ्यास प्रश्न (Practice)",
    studentStatus: "छात्र दृश्य",
    demoBadge: "मूल डेमो अभ्यास",
    reviewedBadge: "समीक्षित पाठ अभ्यास",
    bankNote: "यह अभ्यास प्रश्न बैंक मूल्यांकन प्रश्न बैंक से पूरी तरह अलग है। कोई खाता, रैंकिंग या समय-सीमा नहीं है।",
    overviewHeading: "संक्षिप्त परिचय और व्याख्या स्तर",
    levelStandard: "मानक व्याख्या",
    levelSimple: "सरल व्याख्या",
    workedHeading: "हल उदाहरण",
    progressHeading: "आपकी स्वैच्छिक स्थानीय प्रगति",
    firstScore: (ok, total) => `पहली बार सही: ${ok} / ${total}`,
    retryScore: (retries, ok) => `दोबारा प्रयास: ${retries} (सही: ${ok})`,
    resetBtn: "प्रगति रीसेट करें (साझा फ़ोन)",
    progressNote: "प्रगति केवल इस डिवाइस के स्थानीय स्टोरेज में सहेजी जाती है; कोई नाम या खाता नहीं रखा जाता।",
    questionProgress: (idx, total) => `प्रश्न ${idx + 1} / ${total}`,
    selectPrompt: "एक विकल्प चुनें और फिर 'उत्तर जाँचें' दबाएँ।",
    checkBtn: "उत्तर जाँचें",
    hintBtn: "संकेत लें",
    replayBtn: "अवधारणा दोहराएँ",
    prevBtn: "पिछला प्रश्न",
    nextBtn: "अगला प्रश्न",
    chooseFirstAlert: "कृपया जाँचने से पहले एक विकल्प चुनें।",
    correctMsg: (first) =>
      first ? "सही उत्तर! (पहली बार के स्कोर में जोड़ा गया।)" : "सही उत्तर! (दोबारा प्रयास में गिना गया; पहली बार का स्कोर अलग रहता है।)",
    wrongMsg: (first) =>
      first ? "यह सही नहीं है। (पहली बार के स्कोर में दर्ज।) नीचे संकेत और संबंधित भाग देखें।" : "यह अभी सही नहीं है। (दोबारा प्रयास में गिना गया।) संबंधित भाग दोबारा देखें।",
    revisitBtn: "संबंधित भाग देखें",
    equivalentBtn: "समतुल्य अभ्यास प्रश्न आज़माएँ",
    reviewedClipYes: "समीक्षित हिन्दी ऑडियो क्लिप संलग्न है।",
    reviewedClipNo: "इस प्रश्न के लिए पूरा हिन्दी पाठ ऑफ़लाइन उपलब्ध है (ऑडियो क्लिप अलग से संलग्न नहीं)।",
    narrationOffNote: "ऐप वाचन बंद है; पूरा हिन्दी पाठ नीचे उपलब्ध है।",
    noVoiceNote: "इस डिवाइस पर hi-IN आवाज़ उपलब्ध नहीं है; पूरा हिन्दी पाठ यहाँ उपलब्ध है।",
    resetDone: "स्थानीय अभ्यास प्रगति रीसेट कर दी गई।",
    sourcePrefix: "स्रोत ID",
  },
  en: {
    heading: "Practice Questions",
    studentStatus: "Student view",
    demoBadge: "Original demo practice",
    reviewedBadge: "Reviewed pack practice",
    bankNote: "This practice bank is kept strictly separate from evaluation question banks. No accounts, ranking, or countdown timer.",
    overviewHeading: "Overview and Explanation Levels",
    levelStandard: "Standard explanation",
    levelSimple: "Simple explanation",
    workedHeading: "Worked example",
    progressHeading: "Your voluntary local progress",
    firstScore: (ok, total) => `First-attempt correct: ${ok} / ${total}`,
    retryScore: (retries, ok) => `Retries: ${retries} (correct: ${ok})`,
    resetBtn: "Reset progress (shared phone)",
    progressNote: "Saved voluntarily on this device only — no accounts, ranking, or diagnostic labels.",
    questionProgress: (idx, total) => `Question ${idx + 1} of ${total}`,
    selectPrompt: "Select one option, then click Check answer.",
    checkBtn: "Check answer",
    hintBtn: "Request hint",
    replayBtn: "Replay concept",
    prevBtn: "Previous question",
    nextBtn: "Next question",
    chooseFirstAlert: "Please select an option before checking.",
    correctMsg: (first) =>
      first ? "Correct! Recorded in first-attempt score." : "Correct! Recorded under retries (first-attempt score stays separate).",
    wrongMsg: (first) =>
      first ? "Not quite. Recorded in first-attempt score. See the hint and linked concept below." : "Not quite. Recorded under retries. Revisit the linked concept below.",
    revisitBtn: "Go to linked concept",
    equivalentBtn: "Try equivalent practice item",
    reviewedClipYes: "Reviewed Hindi audio clip attached.",
    reviewedClipNo: "Complete Hindi text is available offline (no separate audio clip attached).",
    narrationOffNote: "App narration is off; full Hindi text stays visible.",
    noVoiceNote: "No hi-IN voice is available on this device; full Hindi text stays visible.",
    resetDone: "Local practice progress cleared.",
    sourcePrefix: "Source IDs",
  },
};

export default function Practice({
  pack,
  uiLang = "hi",
  audioState,
  onPlayClip,
  onReplayClip,
  onStopAudio,
  onAnnounce,
}) {
  const copy = COPY[uiLang];
  const questionHeadingRef = useRef(null);

  // Use reviewed pack practice questions when present & valid; otherwise clearly labelled original demo.
  const practiceBundle = useMemo(() => {
    const packPractice = Array.isArray(pack?.practice) ? pack.practice : [];
    const richPackItems = packPractice.filter(
      (item) => Array.isArray(item?.options) && item.options.length >= 2 && validatePracticeItem(item).valid
    );
    if (richPackItems.length > 0) {
      return {
        isOriginalDemo: false,
        provenanceLabel: pack?.provenance === "reviewed_pack" ? copy.reviewedBadge : copy.demoBadge,
        overviewHi: pack?.overviewHi ?? CHAPTER_11_PRACTICE_SET.overviewHi,
        explanationStandardHi: CHAPTER_11_PRACTICE_SET.explanationStandardHi,
        explanationSimpleHi: CHAPTER_11_PRACTICE_SET.explanationSimpleHi,
        workedExample: CHAPTER_11_PRACTICE_SET.workedExample,
        items: richPackItems,
      };
    }
    return {
      isOriginalDemo: true,
      provenanceLabel: copy.demoBadge,
      overviewHi: CHAPTER_11_PRACTICE_SET.overviewHi,
      explanationStandardHi: CHAPTER_11_PRACTICE_SET.explanationStandardHi,
      explanationSimpleHi: CHAPTER_11_PRACTICE_SET.explanationSimpleHi,
      workedExample: CHAPTER_11_PRACTICE_SET.workedExample,
      items: CHAPTER_11_PRACTICE_SET.items,
    };
  }, [pack, copy.demoBadge, copy.reviewedBadge]);

  const [questionIndex, setQuestionIndex] = useState(0);
  const [selectedOptionId, setSelectedOptionId] = useState("");
  const [explanationLevel, setExplanationLevel] = useState("standard");
  const [hintShown, setHintShown] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [progress, setProgress] = useState(() => loadPracticeProgress());
  const [statusLine, setStatusLine] = useState("");
  const [evalMode, setEvalMode] = useState(false);
  const [evalOrder, setEvalOrder] = useState("PDF A → App B");
  const [evalForm, setEvalForm] = useState("A");
  const [evalRevealUnlocked, setEvalRevealUnlocked] = useState(false);
  const [evalRecorded, setEvalRecorded] = useState({});

  useEffect(() => {
    setQuestionIndex(0);
    setSelectedOptionId("");
    setHintShown(false);
    setFeedback(null);
  }, [pack?.id]);

  const items = practiceBundle.items;
  const currentItem = items[questionIndex] ?? items[0];
  const scoreSummary = getPracticeScoreSummary(progress);
  const activeClipId = currentItem ? `practice_${currentItem.id}` : null;
  const reviewedAudioAsset = activeClipId ? findReviewedAudioAsset(pack, activeClipId) : null;
  const equivalentItem =
    currentItem?.equivalentItemId
      ? items.find((item) => item.id === currentItem.equivalentItemId)
      : null;

  function switchQuestion(nextIdx) {
    if (nextIdx < 0 || nextIdx >= items.length) {
      return;
    }
    onStopAudio?.();
    setQuestionIndex(nextIdx);
    setSelectedOptionId("");
    setHintShown(false);
    setFeedback(null);
    setStatusLine("");
    setTimeout(() => questionHeadingRef.current?.focus(), 0);
  }

  function handleCheckAnswer(event) {
    event.preventDefault();
    if (!currentItem) {
      return;
    }
    if (!selectedOptionId) {
      setFeedback({ ok: false, message: copy.chooseFirstAlert, needsSelection: true });
      onAnnounce?.(copy.chooseFirstAlert);
      return;
    }
    if (evalMode && !evalRevealUnlocked) {
      // Keep evaluation answers strictly in session memory with hints & feedback locked.
      setEvalRecorded((prev) => ({ ...prev, [currentItem.id]: selectedOptionId }));
      const lockedMsg =
        uiLang === "hi"
          ? "मूल्यांकन मोड: उत्तर केवल सत्र मेमोरी में सहेजा गया। दोनों सत्र पूरे होने तक संकेत और उत्तर बंद हैं।"
          : "Evaluation mode: answer held in session memory only. Hints and feedback stay locked until both conditions finish.";
      setStatusLine(lockedMsg);
      onAnnounce?.(lockedMsg);
      return;
    }
    const outcome = recordPracticeAttempt(progress, currentItem, selectedOptionId);
    setProgress(outcome.progress);
    savePracticeProgress(outcome.progress);

    const msg = outcome.isCorrect
      ? copy.correctMsg(outcome.isFirstAttempt)
      : copy.wrongMsg(outcome.isFirstAttempt);
    setFeedback({
      ok: outcome.isCorrect,
      message: msg,
      isFirstAttempt: outcome.isFirstAttempt,
      needsSelection: false,
    });
    onAnnounce?.(msg);
  }

  function handleRequestHint() {
    if (!currentItem || (evalMode && !evalRevealUnlocked)) {
      return;
    }
    setHintShown(true);
    const hintText = currentItem.hintHi || "";
    setStatusLine(hintText);
    onAnnounce?.(hintText);
  }

  function handleReplayConcept() {
    if (!currentItem) {
      return;
    }
    const explanationText =
      explanationLevel === "simple" && currentItem.simpleExplanationHi
        ? currentItem.simpleExplanationHi
        : currentItem.explanationHi || currentItem.answerHi;
    const spoken = `${currentItem.promptHi} ${explanationText}`;
    const req = {
      clipId: activeClipId,
      audioAsset: reviewedAudioAsset || null,
      text: spoken,
    };
    const started = onReplayClip ? onReplayClip(req) : onPlayClip?.(req);
    let note = "";
    if (!started && !reviewedAudioAsset) {
      if (!audioState?.narrationEnabled) note = copy.narrationOffNote;
      else if (audioState?.voiceStatus !== "ready") note = copy.noVoiceNote;
    }
    const fullStatus = note ? `${spoken} ${note}` : spoken;
    setStatusLine(fullStatus);
    onAnnounce?.(fullStatus);
  }

  function handleJumpToRemediation() {
    const anchorId = getRemediationAnchorId(currentItem?.remediation);
    if (!anchorId) {
      return;
    }
    const targetEl = document.getElementById(anchorId);
    if (targetEl) {
      targetEl.scrollIntoView({ block: "center" });
      if (targetEl.tabIndex < 0) {
        targetEl.tabIndex = -1;
      }
      targetEl.focus();
    }
  }

  function handleResetProgress() {
    const empty = resetPracticeProgress();
    setProgress(empty);
    setSelectedOptionId("");
    setHintShown(false);
    setFeedback(null);
    setStatusLine(copy.resetDone);
    onAnnounce?.(copy.resetDone);
  }

  return (
    <section className="card practice-card" aria-labelledby="practice-heading">
      <div className="chapter-top-row">
        <div className="module-header-stack">
          <p className="module-kicker">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
              <rect x="2.5" y="2.5" width="11" height="11" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
              <path d="M5.2 8.2L7.1 10.1L10.9 6.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {uiLang === "hi" ? "स्वयं अभ्यास" : "Guided Practice"}
          </p>
          <h2 id="practice-heading" className="section-title">
            {copy.heading}
          </h2>
        </div>
        <div className="studio-inline-row">
          <span className="status-chip status-chip-student">{copy.studentStatus}</span>
          <span className="provenance-badge">{practiceBundle.provenanceLabel}</span>
        </div>
      </div>

      <p className="hint">{copy.bankNote}</p>

      <div className="detail-box eval-mode-box">
        <label className="review-checkbox-row">
          <input
            type="checkbox"
            checked={evalMode}
            onChange={(e) => {
              const next = e.target.checked;
              setEvalMode(next);
              setEvalRevealUnlocked(false);
              setHintShown(false);
              setFeedback(null);
            }}
          />
          <span>
            {uiLang === "hi"
              ? "मूल्यांकन मोड (वैकल्पिक, स्थानीय केवल — सामान्य अभ्यास से अलग)"
              : "Evaluation mode (optional, local-only — separate from normal practice)"}
          </span>
        </label>
        {evalMode && (
          <>
            <p className="hint">
              {uiLang === "hi"
                ? "कोई प्रतिभागी परिणाम नहीं (No participant results yet)। दोनों स्थितियाँ पूरी होने तक संकेत और फ़ीडबैक बंद रहते हैं। कोई नाम या खाता सहेजा नहीं जाता।"
                : "No participant results yet. Hints and feedback stay locked until both conditions are done. No names or accounts are stored."}
            </p>
            <div className="studio-meta-grid">
              <label className="studio-label">
                {uiLang === "hi" ? "रोटेशन क्रम" : "Rotation order"}
                <select
                  className="audio-speed-select studio-num-full"
                  value={evalOrder}
                  onChange={(e) => setEvalOrder(e.target.value)}
                >
                  <option>PDF A → App B</option>
                  <option>App B → PDF A</option>
                  <option>PDF B → App A</option>
                  <option>App A → PDF B</option>
                </select>
              </label>
              <label className="studio-label">
                {uiLang === "hi" ? "समतुल्य फ़ॉर्म" : "Equivalent form"}
                <select
                  className="audio-speed-select studio-num-full"
                  value={evalForm}
                  onChange={(e) => setEvalForm(e.target.value)}
                >
                  <option value="A">Form A</option>
                  <option value="B">Form B</option>
                </select>
              </label>
            </div>
            <div className="button-row">
              <button
                type="button"
                className="btn btn-quiet"
                disabled={evalRevealUnlocked}
                onClick={() => setEvalRevealUnlocked(true)}
              >
                {evalRevealUnlocked
                  ? uiLang === "hi"
                    ? "✓ दोनों सत्र पूरे — फ़ीडबैक खुला"
                    : "✓ Both conditions done — feedback unlocked"
                  : uiLang === "hi"
                  ? "दोनों सत्र पूरे — उत्तर दिखाएँ"
                  : "Both conditions done — reveal feedback"}
              </button>
              <span className="hint">
                {uiLang === "hi" ? "दर्ज उत्तर (सत्र मेमोरी)" : "Recorded in session"}:{" "}
                {Object.keys(evalRecorded).length}
              </span>
            </div>
          </>
        )}
      </div>

      <div className="detail-box">
        <h3 className="math-sub-heading">{copy.overviewHeading}</h3>
        <p lang="hi">{practiceBundle.overviewHi}</p>
        <div className="button-row" role="group" aria-label={copy.overviewHeading}>
          <button
            type="button"
            className={explanationLevel === "standard" ? "btn btn-primary" : "btn btn-secondary"}
            aria-pressed={explanationLevel === "standard"}
            onClick={() => setExplanationLevel("standard")}
          >
            {explanationLevel === "standard" ? "✓ " : ""}
            {copy.levelStandard}
          </button>
          <button
            type="button"
            className={explanationLevel === "simple" ? "btn btn-primary" : "btn btn-secondary"}
            aria-pressed={explanationLevel === "simple"}
            onClick={() => setExplanationLevel("simple")}
          >
            {explanationLevel === "simple" ? "✓ " : ""}
            {copy.levelSimple}
          </button>
        </div>
        <p className="math-spoken-line" lang="hi">
          {explanationLevel === "simple"
            ? practiceBundle.explanationSimpleHi
            : practiceBundle.explanationStandardHi}
        </p>
      </div>

      <div className="detail-box">
        <h3 className="math-sub-heading">
          {copy.workedHeading}: {practiceBundle.workedExample.titleHi}
        </h3>
        <p lang="hi">{practiceBundle.workedExample.problemHi}</p>
        <ol className="links-list" lang="hi">
          {practiceBundle.workedExample.stepsHi.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="math-calc-result" lang="hi">
          {practiceBundle.workedExample.answerHi}
        </p>
      </div>

      <div className="detail-box practice-score-box">
        <div className="chapter-top-row">
          <h3 className="math-sub-heading">{copy.progressHeading}</h3>
          <button type="button" className="btn btn-quiet" onClick={handleResetProgress}>
            {copy.resetBtn}
          </button>
        </div>
        <p className="practice-score-grid">
          <strong className="practice-score-chip">
            {copy.firstScore(scoreSummary.firstCorrect, scoreSummary.firstAnswered)}
          </strong>
          <span className="practice-score-chip">
            {copy.retryScore(scoreSummary.totalRetries, scoreSummary.retryCorrect)}
          </span>
        </p>
        <p className="hint">{copy.progressNote}</p>
      </div>

      {currentItem && (
        <div className="detail-box practice-question-box">
          <div className="chapter-top-row">
            <h3 ref={questionHeadingRef} tabIndex={-1} className="math-term-heading">
              {copy.questionProgress(questionIndex, items.length)}
            </h3>
            <span className="math-type-chip">{currentItem.concept || "vidyut"}</span>
          </div>

          <form onSubmit={handleCheckAnswer}>
            <fieldset className="practice-fieldset">
              <legend className="practice-legend" lang="hi">
                {currentItem.promptHi}
              </legend>
              <p className="hint">{copy.selectPrompt}</p>
              <div className="practice-radio-list">
                {currentItem.options.map((opt) => (
                  <label key={opt.id} className="practice-radio-label">
                    <input
                      type="radio"
                      name={`practice-${currentItem.id}`}
                      value={opt.id}
                      checked={selectedOptionId === opt.id}
                      onChange={() => setSelectedOptionId(opt.id)}
                    />
                    <span lang="hi">{opt.textHi}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="button-row">
              <button type="submit" className="btn btn-primary">
                {copy.checkBtn}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={evalMode && !evalRevealUnlocked}
                onClick={handleRequestHint}
              >
                {copy.hintBtn}
              </button>
              <button type="button" className="btn btn-secondary" onClick={handleReplayConcept}>
                {copy.replayBtn}
              </button>
            </div>
          </form>

          {hintShown && currentItem.hintHi && (
            <p className="audio-active-line" lang="hi">
              <strong>{copy.hintBtn}:</strong> {currentItem.hintHi}
            </p>
          )}

          {feedback && (
            <div
              className={feedback.ok ? "math-calc-result" : "error-card studio-alert"}
              role={feedback.ok ? "status" : "alert"}
            >
              <p>{feedback.message}</p>
              {!feedback.needsSelection && (
                <p lang="hi">
                  {explanationLevel === "simple" && currentItem.simpleExplanationHi
                    ? currentItem.simpleExplanationHi
                    : currentItem.explanationHi || currentItem.answerHi}
                </p>
              )}
              {!feedback.ok && !feedback.needsSelection && currentItem.remediation && (
                <div className="practice-remediation-box">
                  <p lang="hi">
                    <strong>{currentItem.remediation.targetLabelHi}:</strong>{" "}
                    {currentItem.remediation.guidanceHi}
                  </p>
                  <div className="button-row">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={handleJumpToRemediation}
                    >
                      {copy.revisitBtn}
                    </button>
                    {equivalentItem && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => switchQuestion(items.indexOf(equivalentItem))}
                      >
                        {copy.equivalentBtn}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {statusLine && (
            <p className="hint" lang="hi">
              {statusLine}
            </p>
          )}

          <p className="hint">
            {reviewedAudioAsset ? copy.reviewedClipYes : copy.reviewedClipNo}
            {Array.isArray(currentItem.sourceRefs) && currentItem.sourceRefs.length > 0 && (
              <>
                {" "}
                · <strong>{copy.sourcePrefix}:</strong>{" "}
                <code>{currentItem.sourceRefs.join(", ")}</code>
              </>
            )}
          </p>

          <div className="button-row">
            <button
              type="button"
              className="btn btn-quiet"
              disabled={questionIndex === 0}
              onClick={() => switchQuestion(questionIndex - 1)}
            >
              {copy.prevBtn}
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={questionIndex >= items.length - 1}
              onClick={() => switchQuestion(questionIndex + 1)}
            >
              {copy.nextBtn}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
