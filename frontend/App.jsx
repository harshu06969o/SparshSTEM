// Accessible Hindi-first learner screen for exploring a validated SparshSTEM lesson pack.
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPackById, fetchPackList } from "./api.js";

const PROVENANCE_LABELS = {
  hi: {
    original_demo: "मूल डेमो",
    live_ai_draft: "लाइव AI ड्राफ्ट",
    previously_generated_draft: "पुराना AI ड्राफ्ट",
    reviewed_pack: "समीक्षित पाठ",
    simulated_test_data: "सिमुलेटेड परीक्षण डेटा",
  },
  en: {
    original_demo: "Original demo",
    live_ai_draft: "Live AI draft",
    previously_generated_draft: "Previously generated draft",
    reviewed_pack: "Reviewed pack",
    simulated_test_data: "Simulated test data",
  },
};

const UI_COPY = {
  hi: {
    pageTitle: "SparshSTEM — विद्युत पाठ",
    skipLink: "मुख्य अध्ययन क्षेत्र पर जाएँ",
    languageGroupLabel: "इंटरफ़ेस भाषा",
    chapterMetaLabel: "अध्याय और स्रोत जानकारी",
    chapterLine: "कक्षा 10 विज्ञान · अध्याय 11: विद्युत",
    sourcePrefix: "स्रोत",
    provenancePrefix: "स्थिति",
    loadingTitle: "पाठ लोड हो रहा है",
    loadingBody: "स्थानीय SparshSTEM API से पाठ पैक मँगवाया जा रहा है।",
    errorTitle: "पाठ लोड नहीं हो सका",
    errorHint: "कृपया जाँचें कि स्थानीय API 127.0.0.1:8000 पर चल रहा है, फिर दोबारा प्रयास करें।",
    emptyTitle: "कोई पाठ उपलब्ध नहीं है",
    emptyBody: "API से जवाब मिला, लेकिन दिखाने के लिए कोई पाठ पैक नहीं मिला।",
    retry: "दोबारा प्रयास करें",
    startLesson: "पाठ शुरू करें",
    overviewHeading: "पाठ परिचय",
    overviewButton: "पाठ परिचय पर लौटें",
    overviewHint: "नीचे से सीधे किसी भाग को चुनें या पहले भाग से क्रमवार शुरू करें।",
    progressLabel: "अध्ययन प्रगति",
    progressNotStarted: (total) => `अभी शुरू नहीं हुआ · कुल ${total} भाग`,
    progressAt: (step, total, name) => `भाग ${step} का ${total} · ${name}`,
    partPickerLabel: "परिपथ के भाग चुनें",
    partSelectedBadge: "चुना गया",
    connectionsHeading: "तार संयोजन",
    connectionsAria: "इस भाग से जुड़े तार",
    showExplanation: "व्याख्या दिखाएँ",
    hideExplanation: "व्याख्या छिपाएँ",
    previousPart: "पिछला भाग",
    nextPart: "अगला भाग",
    boundaryStart: "यह पहला भाग है।",
    boundaryEnd: "यह अंतिम भाग है।",
    versionLabel: "संस्करण",
    schemaLabel: "स्कीमा",
    announceLang: "इंटरफ़ेस भाषा हिन्दी चुनी गई।",
    announceStart: (step, total, name) => `पाठ शुरू हुआ। भाग ${step} का ${total}: ${name}`,
    announcePart: (step, total, name) => `भाग ${step} का ${total}: ${name}`,
    announceExplanationShown: (text) => `व्याख्या खुल गई। ${text}`,
    announceExplanationHidden: "व्याख्या छिपाई गई।",
    announceOverview: "पाठ परिचय खुल गया।",
    announceRetrying: "पाठ दोबारा लोड किया जा रहा है।",
    secondaryPackLabel: "English title",
  },
  en: {
    pageTitle: "SparshSTEM — Vidyut Lesson",
    skipLink: "Skip to main study area",
    languageGroupLabel: "Interface language",
    chapterMetaLabel: "Chapter and source details",
    chapterLine: "Class 10 Science · Chapter 11: Electricity (Vidyut)",
    sourcePrefix: "Source",
    provenancePrefix: "Provenance",
    loadingTitle: "Loading lesson",
    loadingBody: "Fetching the local lesson pack from the SparshSTEM API.",
    errorTitle: "Could not load lesson",
    errorHint: "Make sure the local API is running on 127.0.0.1:8000, then retry.",
    emptyTitle: "No lessons available",
    emptyBody: "The API responded, but no lesson packs were found to display.",
    retry: "Retry",
    startLesson: "Start lesson",
    overviewHeading: "Lesson overview",
    overviewButton: "Back to overview",
    overviewHint: "Choose any part below or start in order from the first part.",
    progressLabel: "Lesson progress",
    progressNotStarted: (total) => `Not started · ${total} parts total`,
    progressAt: (step, total, name) => `Part ${step} of ${total} · ${name}`,
    partPickerLabel: "Choose circuit part",
    partSelectedBadge: "Selected",
    connectionsHeading: "Wire connections",
    connectionsAria: "Wires connected to this part",
    showExplanation: "Show explanation",
    hideExplanation: "Hide explanation",
    previousPart: "Previous part",
    nextPart: "Next part",
    boundaryStart: "This is the first part.",
    boundaryEnd: "This is the last part.",
    versionLabel: "Version",
    schemaLabel: "Schema",
    announceLang: "Interface language set to English.",
    announceStart: (step, total, name) => `Lesson started. Part ${step} of ${total}: ${name}`,
    announcePart: (step, total, name) => `Part ${step} of ${total}: ${name}`,
    announceExplanationShown: (text) => `Explanation shown. ${text}`,
    announceExplanationHidden: "Explanation hidden.",
    announceOverview: "Lesson overview opened.",
    announceRetrying: "Reloading lesson pack.",
    secondaryPackLabel: "Hindi title",
  },
};

function getCenter(box) {
  // Normalized [x, y, width, height] scales directly onto the 0..100 SVG viewBox.
  const [x, y, width, height] = box;
  return {
    cx: (x + width / 2) * 100,
    cy: (y + height / 2) * 100,
  };
}

function splitLabelLines(label) {
  // Splitting two-word Hindi labels keeps Devanagari matras readable inside narrow boxes.
  const words = label.trim().split(/\s+/);
  if (words.length <= 1) {
    return [label];
  }
  return [words[0], words.slice(1).join(" ")];
}

function getPartDisplayName(part, uiLang) {
  return uiLang === "hi" ? part.nameHi : part.nameEn;
}

function CircuitPreview({ diagram, selectedPartId, uiLang }) {
  const partsById = new Map(diagram.parts.map((part) => [part.id, part]));

  return (
    <figure className="diagram-card">
      <figcaption className="diagram-caption" lang="hi">
        {diagram.titleHi}
      </figcaption>
      <svg
        className="diagram-svg"
        viewBox="0 0 100 100"
        role="img"
        lang="hi"
        aria-label={diagram.altHi}
      >
        {diagram.links.map((link) => {
          const fromPart = partsById.get(link.fromId);
          const toPart = partsById.get(link.toId);
          if (!fromPart || !toPart) {
            return null;
          }
          const start = getCenter(fromPart.box);
          const end = getCenter(toPart.box);
          const isConnected =
            selectedPartId === link.fromId || selectedPartId === link.toId;
          return (
            <line
              key={link.id}
              x1={start.cx}
              y1={start.cy}
              x2={end.cx}
              y2={end.cy}
              className={isConnected ? "wire wire-active" : "wire"}
            />
          );
        })}

        {diagram.parts.map((part) => {
          const [x, y, width, height] = part.box;
          const isSelected = part.id === selectedPartId;
          const center = getCenter(part.box);
          const lines = splitLabelLines(getPartDisplayName(part, uiLang));
          const firstLineY = lines.length === 2 ? center.cy - 1.6 : center.cy + 1.4;
          return (
            <g key={part.id} aria-hidden="true">
              <rect
                x={x * 100}
                y={y * 100}
                width={width * 100}
                height={height * 100}
                rx="3"
                className={isSelected ? "part-box part-box-active" : "part-box"}
              />
              {isSelected && (
                <text
                  x={(x + width) * 100 - 2.6}
                  y={y * 100 + 4.4}
                  textAnchor="end"
                  className="part-check"
                >
                  ✓
                </text>
              )}
              <text
                x={center.cx}
                y={firstLineY}
                textAnchor="middle"
                className={isSelected ? "part-label part-label-active" : "part-label"}
              >
                {lines.map((line, index) => (
                  <tspan
                    key={`${part.id}-${index}`}
                    x={center.cx}
                    dy={index === 0 ? 0 : 4.8}
                  >
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

export default function App() {
  const [uiLang, setUiLang] = useState("hi");
  const [status, setStatus] = useState("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [pack, setPack] = useState(null);
  const [started, setStarted] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [showExplanation, setShowExplanation] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [announcement, setAnnouncement] = useState("");

  const partHeadingRef = useRef(null);
  const startButtonRef = useRef(null);
  const pendingFocusRef = useRef(null);

  const copy = UI_COPY[uiLang];

  // Keep <html lang> and page title synchronized with the active interface language.
  useEffect(() => {
    document.documentElement.lang = uiLang;
    document.title = copy.pageTitle;
  }, [uiLang, copy.pageTitle]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadFirstPack() {
      setStatus("loading");
      setErrorMessage("");
      setPack(null);
      setStarted(false);
      setStepIndex(0);
      setShowExplanation(false);

      try {
        const summaries = await fetchPackList(controller.signal);
        if (!Array.isArray(summaries) || summaries.length === 0) {
          setStatus("empty");
          return;
        }

        const fullPack = await fetchPackById(summaries[0].id, controller.signal);
        if (!fullPack?.diagram?.parts?.length || !fullPack?.diagram?.traversal?.length) {
          setStatus("empty");
          return;
        }

        setPack(fullPack);
        setStatus("ready");
      } catch (err) {
        // React StrictMode aborts the first mount fetch in dev; ignore intentional cancellation.
        if (err.name === "AbortError") {
          return;
        }
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Could not reach the local SparshSTEM API."
        );
        setStatus("error");
      }
    }

    loadFirstPack();
    return () => controller.abort();
  }, [reloadCount]);

  // Apply deferred focus only after React commits the updated view or disabled boundary.
  useEffect(() => {
    if (pendingFocusRef.current === "partHeading" && started) {
      partHeadingRef.current?.focus();
      pendingFocusRef.current = null;
    } else if (pendingFocusRef.current === "startButton" && !started) {
      startButtonRef.current?.focus();
      pendingFocusRef.current = null;
    }
  }, [started, stepIndex]);

  const handleRetry = useCallback(() => {
    setAnnouncement(UI_COPY[uiLang].announceRetrying);
    setReloadCount((count) => count + 1);
  }, [uiLang]);

  function handleLanguageChange(nextLang) {
    if (nextLang === uiLang) {
      return;
    }
    setUiLang(nextLang);
    setAnnouncement(UI_COPY[nextLang].announceLang);
  }

  function handleStart() {
    if (!pack) {
      return;
    }
    const firstPart = pack.diagram.parts.find(
      (part) => part.id === pack.diagram.traversal[0]
    );
    pendingFocusRef.current = "partHeading";
    setStarted(true);
    setStepIndex(0);
    setShowExplanation(false);
    if (firstPart) {
      setAnnouncement(
        copy.announceStart(1, pack.diagram.traversal.length, getPartDisplayName(firstPart, uiLang))
      );
    }
  }

  function handleSelectPart(targetIndex) {
    if (!pack) {
      return;
    }
    const targetId = pack.diagram.traversal[targetIndex];
    const targetPart = pack.diagram.parts.find((part) => part.id === targetId);
    if (!targetPart) {
      return;
    }
    if (!started) {
      // Jumping from overview moves focus into the newly revealed active study heading.
      pendingFocusRef.current = "partHeading";
    }
    setStarted(true);
    setStepIndex(targetIndex);
    setShowExplanation(false);
    setAnnouncement(
      copy.announcePart(
        targetIndex + 1,
        pack.diagram.traversal.length,
        getPartDisplayName(targetPart, uiLang)
      )
    );
  }

  function handleMove(delta) {
    if (!pack) {
      return;
    }
    const maxIndex = pack.diagram.traversal.length - 1;
    const nextIndex = Math.max(0, Math.min(maxIndex, stepIndex + delta));
    if (nextIndex === stepIndex) {
      return;
    }

    // If the clicked button becomes disabled at a boundary, shift focus to the part heading
    // instead of letting the browser drop keyboard focus back to <body>.
    const hitsBoundary =
      (delta < 0 && nextIndex === 0) || (delta > 0 && nextIndex === maxIndex);
    if (hitsBoundary) {
      pendingFocusRef.current = "partHeading";
    }

    const nextId = pack.diagram.traversal[nextIndex];
    const nextPart = pack.diagram.parts.find((part) => part.id === nextId);
    setStepIndex(nextIndex);
    // Collapse the previous part's text so learners hear the new part name first.
    setShowExplanation(false);
    if (nextPart) {
      setAnnouncement(
        copy.announcePart(
          nextIndex + 1,
          pack.diagram.traversal.length,
          getPartDisplayName(nextPart, uiLang)
        )
      );
    }
  }

  function handleToggleExplanation(selectedPart) {
    const nextOpen = !showExplanation;
    setShowExplanation(nextOpen);
    if (nextOpen && selectedPart) {
      setAnnouncement(copy.announceExplanationShown(selectedPart.explanationHi));
    } else {
      setAnnouncement(copy.announceExplanationHidden);
    }
  }

  function handleReturnToOverview() {
    pendingFocusRef.current = "startButton";
    setStarted(false);
    setShowExplanation(false);
    setAnnouncement(copy.announceOverview);
  }

  const traversal = pack?.diagram.traversal ?? [];
  const partsById = new Map(
    (pack?.diagram.parts ?? []).map((part) => [part.id, part])
  );
  const selectedPartId = started ? traversal[stepIndex] : null;
  const selectedPart = selectedPartId ? partsById.get(selectedPartId) : null;
  const connectedLinks = selectedPartId
    ? pack.diagram.links.filter(
        (link) => link.fromId === selectedPartId || link.toId === selectedPartId
      )
    : [];
  const provenanceText = pack
    ? PROVENANCE_LABELS[uiLang][pack.provenance] ?? pack.provenance
    : "";
  const progressText = pack
    ? started && selectedPart
      ? copy.progressAt(
          stepIndex + 1,
          traversal.length,
          getPartDisplayName(selectedPart, uiLang)
        )
      : copy.progressNotStarted(traversal.length)
    : "";
  const progressRatio =
    pack && started ? ((stepIndex + 1) / traversal.length) * 100 : 0;

  return (
    <div className="page">
      <a className="skip-link" href="#main-content">
        {copy.skipLink}
      </a>

      {/* Dedicated polite live region updated strictly by intentional user actions. */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <header className="top-bar">
        <p className="brand" lang="en">
          SparshSTEM
        </p>
        <div
          className="lang-switch"
          role="group"
          aria-label={copy.languageGroupLabel}
        >
          <button
            type="button"
            lang="hi"
            className={uiLang === "hi" ? "lang-btn lang-btn-active" : "lang-btn"}
            aria-pressed={uiLang === "hi"}
            onClick={() => handleLanguageChange("hi")}
          >
            {uiLang === "hi" ? "✓ हिन्दी" : "हिन्दी"}
          </button>
          <button
            type="button"
            lang="en"
            className={uiLang === "en" ? "lang-btn lang-btn-active" : "lang-btn"}
            aria-pressed={uiLang === "en"}
            onClick={() => handleLanguageChange("en")}
          >
            {uiLang === "en" ? "✓ English" : "English"}
          </button>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="study-main">
        {status === "loading" && (
          <section className="card state-card" aria-busy="true">
            <h1>{copy.loadingTitle}</h1>
            <p>{copy.loadingBody}</p>
          </section>
        )}

        {status === "error" && (
          <section className="card state-card error-card" role="alert">
            <h1>{copy.errorTitle}</h1>
            <p className="error-detail" lang="en">
              {errorMessage}
            </p>
            <p className="hint">{copy.errorHint}</p>
            <button type="button" className="btn btn-primary" onClick={handleRetry}>
              {copy.retry}
            </button>
          </section>
        )}

        {status === "empty" && (
          <section className="card state-card">
            <h1>{copy.emptyTitle}</h1>
            <p>{copy.emptyBody}</p>
            <button type="button" className="btn btn-primary" onClick={handleRetry}>
              {copy.retry}
            </button>
          </section>
        )}

        {status === "ready" && pack && (
          <>
            <section
              className="chapter-bar"
              aria-label={copy.chapterMetaLabel}
            >
              <div className="chapter-top-row">
                <p className="chapter-line">{copy.chapterLine}</p>
                <p className="provenance-badge">
                  <span className="sr-only">{copy.provenancePrefix}: </span>
                  {provenanceText}
                </p>
              </div>
              <p className="source-line">
                <span>{copy.sourcePrefix}: </span>
                <span lang="en">{pack.source}</span>
              </p>
            </section>

            <section className="card hero-card">
              <h1
                className="lesson-title"
                lang={uiLang === "hi" ? "hi" : "en"}
              >
                {uiLang === "hi" ? pack.titleHi : pack.titleEn}
              </h1>
              <p
                className="lesson-subtitle"
                lang={uiLang === "hi" ? "en" : "hi"}
                aria-label={copy.secondaryPackLabel}
              >
                {uiLang === "hi" ? pack.titleEn : pack.titleHi}
              </p>

              <div className="progress-block">
                <p className="progress-text">{progressText}</p>
                <div
                  className="progress-track"
                  role="progressbar"
                  aria-label={copy.progressLabel}
                  aria-valuemin={0}
                  aria-valuemax={traversal.length}
                  aria-valuenow={started ? stepIndex + 1 : 0}
                  aria-valuetext={progressText}
                >
                  <div
                    className="progress-fill"
                    style={{ width: `${progressRatio}%` }}
                  />
                </div>
              </div>

              {!started && (
                <>
                  <p className="overview-text" lang="hi">
                    {pack.overviewHi}
                  </p>
                  <button
                    ref={startButtonRef}
                    type="button"
                    className="btn btn-primary btn-cta"
                    onClick={handleStart}
                  >
                    {copy.startLesson}
                  </button>
                  <p className="hint">{copy.overviewHint}</p>
                </>
              )}
            </section>

            <nav className="card picker-card" aria-label={copy.partPickerLabel}>
              <h2 className="section-heading">{copy.partPickerLabel}</h2>
              <ul className="part-picker-list">
                {traversal.map((partId, index) => {
                  const part = partsById.get(partId);
                  if (!part) {
                    return null;
                  }
                  const isSelected = started && index === stepIndex;
                  const displayName = getPartDisplayName(part, uiLang);
                  return (
                    <li key={part.id}>
                      <button
                        type="button"
                        className={
                          isSelected ? "picker-btn picker-btn-active" : "picker-btn"
                        }
                        aria-current={isSelected ? "step" : undefined}
                        aria-label={`${index + 1}. ${displayName}${
                          isSelected ? ` — ${copy.partSelectedBadge}` : ""
                        }`}
                        onClick={() => handleSelectPart(index)}
                      >
                        <span className="picker-index" aria-hidden="true">
                          {index + 1}
                        </span>
                        <span
                          className="picker-name"
                          lang={uiLang === "hi" ? "hi" : "en"}
                        >
                          {displayName}
                        </span>
                        {isSelected && (
                          <span className="picker-state">
                            ✓ {copy.partSelectedBadge}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>

            {started && selectedPart && (
              <section
                className="card study-card"
                aria-labelledby="active-part-heading"
              >
                <div className="study-header">
                  <p className="step-kicker">
                    {copy.progressAt(
                      stepIndex + 1,
                      traversal.length,
                      getPartDisplayName(selectedPart, uiLang)
                    )}
                  </p>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={handleReturnToOverview}
                  >
                    {copy.overviewButton}
                  </button>
                </div>

                <h2
                  id="active-part-heading"
                  ref={partHeadingRef}
                  tabIndex={-1}
                  className="part-heading"
                  lang={uiLang === "hi" ? "hi" : "en"}
                >
                  {getPartDisplayName(selectedPart, uiLang)}
                </h2>
                <p
                  className="part-secondary"
                  lang={uiLang === "hi" ? "en" : "hi"}
                >
                  {uiLang === "hi" ? selectedPart.nameEn : selectedPart.nameHi}
                </p>

                {connectedLinks.length > 0 && (
                  <div className="connections-box">
                    <h3 className="subsection-heading">
                      {copy.connectionsHeading}
                    </h3>
                    <ul className="links-list" aria-label={copy.connectionsAria}>
                      {connectedLinks.map((link) => (
                        <li key={link.id} lang="hi">
                          {link.labelHi}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <button
                  type="button"
                  className="btn btn-secondary btn-full"
                  aria-expanded={showExplanation}
                  aria-controls="part-explanation"
                  onClick={() => handleToggleExplanation(selectedPart)}
                >
                  {showExplanation ? copy.hideExplanation : copy.showExplanation}
                </button>

                {showExplanation && (
                  <p id="part-explanation" className="explanation" lang="hi">
                    {selectedPart.explanationHi}
                  </p>
                )}

                <div className="nav-row">
                  <button
                    type="button"
                    className="btn btn-nav"
                    onClick={() => handleMove(-1)}
                    disabled={stepIndex === 0}
                  >
                    {copy.previousPart}
                  </button>
                  <button
                    type="button"
                    className="btn btn-nav"
                    onClick={() => handleMove(1)}
                    disabled={stepIndex === traversal.length - 1}
                  >
                    {copy.nextPart}
                  </button>
                </div>

                {stepIndex === 0 && (
                  <p className="boundary-note">{copy.boundaryStart}</p>
                )}
                {stepIndex === traversal.length - 1 && (
                  <p className="boundary-note">{copy.boundaryEnd}</p>
                )}
              </section>
            )}

            <CircuitPreview
              diagram={pack.diagram}
              selectedPartId={selectedPartId}
              uiLang={uiLang}
            />

            <footer className="page-footer">
              <p>
                {copy.versionLabel} <span lang="en">{pack.version}</span> ·{" "}
                {copy.schemaLabel} <span lang="en">{pack.schemaVersion}</span>
              </p>
            </footer>
          </>
        )}
      </main>
    </div>
  );
}
