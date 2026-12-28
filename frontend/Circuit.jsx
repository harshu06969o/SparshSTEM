// Accessible circuit explorer: semantic HTML list as primary path plus optional spatial mode.
import { useEffect, useRef, useState } from "react";
import { ALLOWED_RATES, getAudioCoverageSummary } from "./audio.js";
import {
  SCHEMATIC_VIEW_H,
  SCHEMATIC_VIEW_W,
  buildCircuitModel,
  buildOriginalTeachingVariantPack,
  createSpatialEventGuard,
  describeBoxLocation,
  describeDirectionBetweenParts,
  evaluateSeriesSwitchExperiment,
  getNeighbors,
  getUnexploredPartIds,
  hitTestSpatialPoint,
  isValidNormalizedBox,
  isValidPolyline,
  normalizeContentRectPoint,
} from "./circuitLogic.js";

function getPartName(part, uiLang) {
  return uiLang === "hi" ? part.nameHi : part.nameEn;
}

function renderComponentSymbol(node, isSelected, switchState = "closed", lampState = null) {
  const { part, rect, terminals } = node;
  const strokeClass = isSelected ? "sym-stroke sym-stroke-active" : "sym-stroke";

  if (part.kind === "cell") {
    const negX = terminals.left.x;
    const posX = terminals.right.x;
    return (
      <g>
        {/* Negative plate (short, thick) and positive plate (long, thin) with a true wire gap. */}
        <line
          x1={negX}
          y1={rect.cy - 12}
          x2={negX}
          y2={rect.cy + 12}
          className={`${strokeClass} sym-cell-neg`}
        />
        <line
          x1={posX}
          y1={rect.cy - 22}
          x2={posX}
          y2={rect.cy + 22}
          className={`${strokeClass} sym-cell-pos`}
        />
        <text x={negX - 10} y={rect.cy - 14} textAnchor="middle" className="sym-polarity">
          −
        </text>
        <text x={posX + 10} y={rect.cy - 14} textAnchor="middle" className="sym-polarity">
          +
        </text>
      </g>
    );
  }

  if (part.kind === "switch") {
    const left = terminals.left.x;
    const right = terminals.right.x;
    const isOpen = switchState === "open";
    return (
      <g>
        {/* NCERT plug-key symbol: solid plug when closed, empty gap + break mark when open. */}
        <path
          d={`M ${left + 7} ${rect.cy - 14} Q ${left - 1} ${rect.cy} ${left + 7} ${rect.cy + 14}`}
          className={`${strokeClass} sym-open-path`}
        />
        <path
          d={`M ${right - 7} ${rect.cy - 14} Q ${right + 1} ${rect.cy} ${right - 7} ${rect.cy + 14}`}
          className={`${strokeClass} sym-open-path`}
        />
        {isOpen ? (
          <line
            x1={rect.cx - 5}
            y1={rect.cy - 10}
            x2={rect.cx + 5}
            y2={rect.cy + 10}
            className="sym-open-break"
          />
        ) : (
          <circle cx={rect.cx} cy={rect.cy} r="5.5" className="sym-key-plug" />
        )}
      </g>
    );
  }

  if (part.kind === "bulb") {
    const isLit = lampState === "lit";
    return (
      <g>
        {isLit && (
          <g className="sym-bulb-rays">
            <line x1={rect.cx} y1={rect.cy - 30} x2={rect.cx} y2={rect.cy - 25} />
            <line x1={rect.cx + 21} y1={rect.cy - 21} x2={rect.cx + 18} y2={rect.cy - 18} />
            <line x1={rect.cx - 21} y1={rect.cy - 21} x2={rect.cx - 18} y2={rect.cy - 18} />
            <line x1={rect.cx + 30} y1={rect.cy} x2={rect.cx + 25} y2={rect.cy} />
            <line x1={rect.cx - 30} y1={rect.cy} x2={rect.cx - 25} y2={rect.cy} />
          </g>
        )}
        <circle
          cx={rect.cx}
          cy={rect.cy}
          r="22"
          className={
            isLit
              ? "sym-circle sym-circle-lit"
              : isSelected
              ? "sym-circle sym-circle-active"
              : "sym-circle"
          }
        />
        <path
          d={`M ${terminals.left.x} ${rect.cy} L ${rect.cx - 12} ${rect.cy} C ${rect.cx - 9} ${rect.cy - 13}, ${rect.cx - 3} ${rect.cy - 13}, ${rect.cx} ${rect.cy - 6} C ${rect.cx + 3} ${rect.cy - 13}, ${rect.cx + 9} ${rect.cy - 13}, ${rect.cx + 12} ${rect.cy} L ${terminals.right.x} ${rect.cy}`}
          className={`${strokeClass} sym-open-path`}
        />
      </g>
    );
  }

  if (part.kind === "ammeter") {
    return (
      <g>
        <circle
          cx={rect.cx}
          cy={rect.cy}
          r="22"
          className={isSelected ? "sym-circle sym-circle-active" : "sym-circle"}
        />
        <text x={rect.cx} y={rect.cy + 6} textAnchor="middle" className="sym-letter">
          A
        </text>
        {/* Conventional current enters + from the bulb side (right) and leaves − to the cell (left). */}
        <text
          x={terminals.right.x + 9}
          y={rect.cy - 12}
          textAnchor="middle"
          className="sym-polarity"
        >
          +
        </text>
        <text
          x={terminals.left.x - 9}
          y={rect.cy - 12}
          textAnchor="middle"
          className="sym-polarity"
        >
          −
        </text>
      </g>
    );
  }

  return null;
}

function SchematicDiagram({
  schematic,
  selectedPartId,
  visitedIds,
  uiLang,
  copy,
  onSelectPartId,
  switchState = "closed",
  lampState = null,
}) {
  return (
    <figure className="diagram-card">
      <figcaption className="diagram-caption">{copy.visualCaption}</figcaption>
      {/* Marked aria-hidden so the semantic HTML list below remains the single screen-reader path. */}
      <svg
        className="diagram-svg"
        viewBox={`0 0 ${schematic.viewWidth ?? SCHEMATIC_VIEW_W} ${schematic.viewHeight ?? SCHEMATIC_VIEW_H}`}
        aria-hidden="true"
        focusable="false"
      >
        {schematic.wires.map((wire) => {
          const isConnected =
            selectedPartId === wire.fromId || selectedPartId === wire.toId;
          const wireClass =
            switchState === "open"
              ? "wire wire-broken"
              : isConnected
              ? "wire wire-active"
              : "wire";
          return <path key={wire.link.id} d={wire.pathD} className={wireClass} />;
        })}

        {schematic.orderedNodeIds.map((partId) => {
          const node = schematic.nodes[partId];
          if (!node) {
            return null;
          }
          const { rect, labelPos, part } = node;
          const isSelected = partId === selectedPartId;
          const isVisited = visitedIds.has(partId);
          const displayName = getPartName(part, uiLang);
          const markerX = rect.x + rect.width - 10;
          const markerY = rect.y + 10;

          return (
            <g
              key={partId}
              className="svg-hit-group"
              onClick={() => onSelectPartId(partId)}
            >
              <rect
                x={rect.x}
                y={rect.y}
                width={rect.width}
                height={rect.height}
                rx="8"
                className={
                  isSelected
                    ? "part-box part-box-active"
                    : isVisited
                    ? "part-box part-box-visited"
                    : "part-box"
                }
              />
              {isSelected && (
                <rect
                  x={rect.x - 4}
                  y={rect.y - 4}
                  width={rect.width + 8}
                  height={rect.height + 8}
                  rx="11"
                  className="part-outer-outline"
                />
              )}
              {renderComponentSymbol(node, isSelected, switchState, lampState)}

              {/* Highlight shape distinguishes selected (diamond) vs visited (circle). */}
              {isSelected ? (
                <polygon
                  points={`${markerX},${markerY - 6} ${markerX + 6},${markerY} ${markerX},${markerY + 6} ${markerX - 6},${markerY}`}
                  className="shape-selected"
                />
              ) : isVisited ? (
                <circle cx={markerX} cy={markerY} r="4.5" className="shape-visited" />
              ) : null}

              <text
                x={labelPos.x}
                y={labelPos.y}
                textAnchor="middle"
                className={isSelected ? "part-label part-label-active" : "part-label"}
              >
                {displayName}
              </text>
              {isSelected && (
                <text
                  x={rect.cx}
                  y={
                    labelPos.y < rect.y
                      ? rect.y + rect.height + 18
                      : rect.y - 10
                  }
                  textAnchor="middle"
                  className="svg-state-text"
                >
                  ◆ {copy.partSelectedBadge}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

function AuthorisedRasterDiagram({
  rasterAsset,
  model,
  selectedPartId,
  visitedIds,
  uiLang,
  copy,
  onSelectPartId,
  spatialEnabled = false,
  spatialHandlers = null,
  contentRef = null,
}) {
  const approvedPolylines = (model.validLinks ?? []).filter(
    (link) => link.pathApproved && isValidPolyline(link.polyline)
  );

  return (
    <figure className="diagram-card">
      <figcaption className="diagram-caption">{copy.rasterCaption}</figcaption>
      <div
        ref={contentRef}
        className={spatialEnabled ? "draft-overlay-wrap spatial-surface-active" : "draft-overlay-wrap"}
        {...(spatialEnabled && spatialHandlers ? spatialHandlers : {})}
      >
        <img
          className="studio-crop-img"
          src={rasterAsset.path}
          alt={rasterAsset.altHi}
          draggable={false}
        />
        {approvedPolylines.length > 0 && (
          <svg
            className="spatial-polyline-overlay"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            focusable="false"
          >
            {approvedPolylines.map((link) => (
              <polyline
                key={link.id}
                points={link.polyline.map(([x, y]) => `${x * 100},${y * 100}`).join(" ")}
                className="approved-wire-path"
              />
            ))}
          </svg>
        )}
        {model.route.map((partId) => {
          const part = model.partsById.get(partId);
          if (!part || !isValidNormalizedBox(part.box)) {
            return null;
          }
          const [x, y, w, h] = part.box;
          const isSelected = partId === selectedPartId;
          const isVisited = visitedIds.has(partId);
          const displayName = getPartName(part, uiLang);
          const statusGlyph = isSelected ? "◆" : isVisited ? "✓" : "";

          return (
            <button
              key={partId}
              type="button"
              className={
                isSelected
                  ? "draft-box-btn draft-box-btn-active"
                  : isVisited
                  ? "draft-box-btn draft-box-btn-visited"
                  : "draft-box-btn"
              }
              style={{
                left: `${x * 100}%`,
                top: `${y * 100}%`,
                width: `${w * 100}%`,
                height: `${h * 100}%`,
              }}
              aria-pressed={isSelected}
              aria-label={`${displayName}${isSelected ? ` — ${copy.partSelectedBadge}` : ""}`}
              onClick={() => onSelectPartId(partId)}
            >
              <span className="draft-box-tag">
                {statusGlyph ? `${statusGlyph} ` : ""}
                {displayName}
              </span>
            </button>
          );
        })}
      </div>
      <p className="hint raster-note">{copy.rasterNoInventedWires}</p>
    </figure>
  );
}

export default function Circuit({
  model,
  diagram,
  pack = null,
  started,
  stepIndex,
  loopCompleted,
  visitedIds,
  showExplanation,
  uiLang,
  copy,
  partHeadingRef,
  audioState,
  activeAudioAsset,
  onSelectPartId,
  onMove,
  onToggleExplanation,
  onReplayText,
  onReturnToOverview,
  onToggleNarration,
  onAudioPlayPause,
  onAudioStop,
  onAudioReplay,
  onAudioRateChange,
  onAnnounce,
  onStopAudio,
  onSpeakText,
}) {
  const { route, partsById, topology, omittedLinkCount, schematic, rasterAsset, viewMode } = model;
  const [spatialEnabled, setSpatialEnabled] = useState(false);
  const [vibrationEnabled, setVibrationEnabled] = useState(false);
  const [spatialReadout, setSpatialReadout] = useState("");
  const [whereAmIMessage, setWhereAmIMessage] = useState("");
  // Offline "Predict and try" switch experiment state (never mutates approved source pack).
  const [prediction, setPrediction] = useState(null); // null | "go_out" | "stay_lit" | "skip"
  const [switchState, setSwitchState] = useState("closed"); // "closed" | "open"
  const [traceMessage, setTraceMessage] = useState("");
  const [useTeachingVariant, setUseTeachingVariant] = useState(false);

  const spatialContentRef = useRef(null);
  const activePointerIdRef = useRef(null);
  const spatialGuardRef = useRef(createSpatialEventGuard(450));

  const supportsVibration =
    typeof navigator !== "undefined" && typeof navigator.vibrate === "function";

  useEffect(() => {
    return () => {
      if (supportsVibration) {
        try {
          navigator.vibrate(0);
        } catch {
          // Ignore browsers blocking vibrate cancellation on unmount.
        }
      }
    };
  }, [supportsVibration]);

  function stopVibration() {
    if (supportsVibration) {
      try {
        navigator.vibrate(0);
      } catch {
        // Ignore restricted vibration calls.
      }
    }
  }

  function pulseVibration(pattern) {
    if (!vibrationEnabled || !supportsVibration) {
      return;
    }
    try {
      navigator.vibrate(pattern);
    } catch {
      // Fail silently when device policy blocks haptics; text/audio alternatives stay active.
    }
  }

  function formatPartGuidance(part) {
    const name = getPartName(part, uiLang);
    const location = describeBoxLocation(part.box, uiLang);
    const partNeighbors = getNeighbors(model, part.id);
    const nextText = partNeighbors
      .map(({ part: nbr }) => {
        const dir = describeDirectionBetweenParts(part, nbr, uiLang);
        return `${getPartName(nbr, uiLang)}${dir ? ` (${dir})` : ""}`;
      })
      .join(", ");
    const partsOut = [name];
    if (location) partsOut.push(`${copy.locationPrefix}: ${location}`);
    partsOut.push(part.explanationHi);
    if (nextText) partsOut.push(`${copy.neighborsHeading}: ${nextText}`);
    return partsOut.join("। ");
  }

  function handleSpatialProbe(event) {
    if (!spatialEnabled || !spatialContentRef.current) {
      return;
    }
    if (event.type === "pointermove" && activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) {
      return;
    }
    const rect = spatialContentRef.current.getBoundingClientRect();
    const style =
      typeof window !== "undefined" ? window.getComputedStyle(spatialContentRef.current) : null;
    const pt = normalizeContentRectPoint(event.clientX, event.clientY, rect, style);
    if (!pt.inside) {
      return;
    }

    const hit = hitTestSpatialPoint(model, pt.x, pt.y);
    if (!hit) {
      return;
    }
    const targetKey = hit.type === "part" ? `part:${hit.part.id}` : `wire:${hit.link.id}`;
    const gate = spatialGuardRef.current.evaluate(targetKey, Date.now());
    if (!gate.shouldAnnounce) {
      return;
    }

    if (hit.type === "part") {
      const text = formatPartGuidance(hit.part);
      setSpatialReadout(text);
      onAnnounce?.(text);
      if (gate.shouldVibrate) {
        pulseVibration(25);
      }
      onSelectPartId(hit.part.id);
    } else if (hit.type === "wire") {
      const endpoints = [hit.fromPart, hit.toPart]
        .filter(Boolean)
        .map((p) => getPartName(p, uiLang))
        .join(" ↔ ");
      const text = `${copy.spatialWireLabel}: ${hit.link.labelHi}${endpoints ? ` (${endpoints})` : ""}`;
      setSpatialReadout(text);
      onAnnounce?.(text);
      if (gate.shouldVibrate) {
        pulseVibration([15, 25, 15]);
      }
    }
  }

  function cancelSpatialPointer() {
    activePointerIdRef.current = null;
    spatialGuardRef.current.reset();
    stopVibration();
  }

  const spatialHandlers = {
    onPointerDown: (event) => {
      activePointerIdRef.current = event.pointerId;
      handleSpatialProbe(event);
    },
    onPointerMove: (event) => {
      handleSpatialProbe(event);
    },
    onPointerUp: () => {
      activePointerIdRef.current = null;
    },
    onPointerCancel: () => {
      cancelSpatialPointer();
    },
    onPointerLeave: () => {
      cancelSpatialPointer();
    },
  };

  function handleWhereAmI() {
    const unexplored = getUnexploredPartIds(model, visitedIds);
    const activePart = started ? partsById.get(route[stepIndex]) : null;
    const summaryParts = [];
    if (activePart) {
      summaryParts.push(
        copy.progressAt(stepIndex + 1, route.length, getPartName(activePart, uiLang))
      );
      const loc = describeBoxLocation(activePart.box, uiLang);
      if (loc) summaryParts.push(`${copy.locationPrefix}: ${loc}`);
      const nbrs = getNeighbors(model, activePart.id);
      if (nbrs.length > 0) {
        const names = nbrs
          .map(({ part: nbr }) => {
            const dir = describeDirectionBetweenParts(activePart, nbr, uiLang);
            return `${getPartName(nbr, uiLang)}${dir ? ` (${dir})` : ""}`;
          })
          .join(", ");
        summaryParts.push(`${copy.neighborsHeading}: ${names}`);
      }
    } else {
      summaryParts.push(copy.progressNotStarted(route.length));
    }
    summaryParts.push(
      unexplored.length > 0
        ? `${copy.unexploredHeading}: ${unexplored.map((id) => getPartName(partsById.get(id), uiLang)).join(", ")}`
        : copy.allPartsExplored
    );
    const message = summaryParts.join(" · ");
    setWhereAmIMessage(message);
    onAnnounce?.(message);
  }

  const unexploredIds = getUnexploredPartIds(model, visitedIds);
  const sourceExperimentCheck = evaluateSeriesSwitchExperiment(model, switchState);
  const teachingVariantPack = useTeachingVariant ? buildOriginalTeachingVariantPack() : null;
  const teachingVariantModel = teachingVariantPack
    ? buildCircuitModel(teachingVariantPack.diagram, teachingVariantPack)
    : null;
  const experiment =
    !sourceExperimentCheck.eligible &&
    sourceExperimentCheck.reason === "missing_switch" &&
    teachingVariantModel
      ? {
          ...evaluateSeriesSwitchExperiment(teachingVariantModel, switchState),
          usesTeachingVariant: true,
          variantSource: teachingVariantPack.source,
        }
      : { ...sourceExperimentCheck, usesTeachingVariant: false };
  const activeExpModel = experiment.usesTeachingVariant ? teachingVariantModel : model;
  const outcomeRevealed = prediction !== null;
  const diagramSwitchState =
    experiment.eligible && !experiment.usesTeachingVariant && outcomeRevealed
      ? switchState
      : "closed";
  const diagramLampState =
    experiment.eligible && !experiment.usesTeachingVariant && outcomeRevealed
      ? experiment.lampState
      : null;

  function announceExperiment(message) {
    // Cancel any active speech before announcing experiment state so audio never overlaps.
    onStopAudio?.();
    onAnnounce?.(message);
  }

  function handleChoosePrediction(choice) {
    setPrediction(choice);
    setTraceMessage("");
    const msg =
      choice === "skip"
        ? uiLang === "hi"
          ? "अनुमान छोड़ा गया। अब कुंजी खोलकर या बंद करके परिणाम देखें।"
          : "Prediction skipped. Open or close the key to test the outcome."
        : uiLang === "hi"
        ? "आपका अनुमान दर्ज हुआ। अब कुंजी खोलकर देखें और बल्ब की स्थिति जाँचें।"
        : "Prediction saved. Now open the key to test what happens to the bulb.";
    announceExperiment(msg);
  }

  function handleSetSwitchState(nextState) {
    const nextEval = evaluateSeriesSwitchExperiment(activeExpModel, nextState);
    setSwitchState(nextState);
    setTraceMessage("");
    const explanation = uiLang === "hi" ? nextEval.explanationHi : nextEval.explanationEn;
    announceExperiment(explanation);
  }

  function handleTraceExperimentPath() {
    if (!experiment.eligible) {
      return;
    }
    const labels = (experiment.traceOrder ?? []).map((id) => {
      const part = activeExpModel.partsById.get(id);
      return part ? getPartName(part, uiLang) : id;
    });
    const text = experiment.stoppedAtBreak
      ? uiLang === "hi"
        ? `पथ जांच: ${labels.join(" → ")}। खुली कुंजी पर पथ रुक गया — इस आदर्श श्रेणी लूप में कोई स्थिर विद्युत धारा नहीं है।`
        : `Path trace: ${labels.join(" → ")}. Stopped at the open key break — no steady current in the ideal series loop.`
      : uiLang === "hi"
      ? `पथ जांच: ${labels.join(" → ")} → वापस सेल तक। बंद लूप पूरा है — स्थिर धारा बहती है और बल्ब जलता है।`
      : `Path trace: ${labels.join(" → ")} → back to cell. Loop is complete — steady current flows and the bulb lights up.`;
    setTraceMessage(text);
    announceExperiment(text);
  }

  function handleResetExperiment() {
    onStopAudio?.();
    setPrediction(null);
    setSwitchState("closed");
    setTraceMessage("");
    setUseTeachingVariant(false);
    onAnnounce?.(
      uiLang === "hi"
        ? "प्रयोग रीसेट हो गया। कुंजी बंद है और मूल स्वीकृत आरेख अपरिवर्तित है।"
        : "Experiment reset. Key is closed and the approved source diagram is unchanged."
    );
  }
  const selectedPartId = started ? route[stepIndex] : null;
  const selectedPart = selectedPartId ? partsById.get(selectedPartId) : null;
  const neighbors = selectedPartId ? getNeighbors(model, selectedPartId) : [];
  const nextDisabled =
    !started || (!model.isClosedLoop && stepIndex === route.length - 1) || loopCompleted;
  const prevDisabled = !started || (!loopCompleted && stepIndex === 0);
  const hasReviewedAudio = Boolean(activeAudioAsset);
  const audioCoverage = getAudioCoverageSummary(pack);
  const audioAvailable = hasReviewedAudio || audioState.voiceStatus === "ready";
  const isPlayingThisPart =
    audioState.mode === "playing" && audioState.activeClipId === selectedPartId;
  const isPausedThisPart =
    audioState.mode === "paused" && audioState.activeClipId === selectedPartId;
  const canStartAudio = audioState.narrationEnabled && audioAvailable;
  const voiceStatusMessage = hasReviewedAudio
    ? copy.audioSourceReviewed
    : audioState.voiceStatus === "ready"
    ? copy.audioSourceSpeech(audioState.voiceName)
    : audioState.voiceStatus === "missing_engine"
    ? copy.audioMissingEngine
    : audioState.voiceStatus === "wrong_language"
    ? copy.audioWrongLanguage(audioState.availableLangs)
    : audioState.voiceStatus === "no_voices"
    ? copy.audioNoVoices
    : copy.audioChecking;

  const explanationChapter = pack?.chapter ?? copy.chapterLine;
  const explanationPage = pack?.sourcePage
    ? `${copy.pdfPageLabel} ${pack.sourcePage}${pack.printedPage ? ` · ${copy.printedPageLabel} ${pack.printedPage}` : ""}${pack.figureRef ? ` · ${copy.figureLabel} ${pack.figureRef}` : ""}`
    : copy.noPdfPageDemo;
  const explanationReviewStatus =
    pack?.provenance === "reviewed_pack"
      ? copy.reviewStatusHuman
      : copy.reviewStatusDemo;
  const explanationSource = pack?.source ?? "";

  return (
    <div className="circuit-workspace">
      {viewMode === "accessible_list_only" && (
        <section className="card warning-card" role="note">
          <h2 className="section-heading">{copy.spatialUnavailableTitle}</h2>
          <p className="warning-text">{copy.spatialUnavailableBody}</p>
          {topology === "unknown_layout" && (
            <p className="warning-text">{copy.unknownLayoutBody}</p>
          )}
          {omittedLinkCount > 0 && (
            <p className="warning-text">
              {copy.omittedLinksNote(omittedLinkCount)}
            </p>
          )}
        </section>
      )}

      {/* Primary screen-reader and keyboard path kept outside the SVG using the exact same data. */}
      <nav className="card picker-card" aria-label={copy.partPickerLabel}>
        <div className="picker-header">
          <div className="module-header-stack">
            <p className="module-kicker">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
                <circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="1.6" />
                <path d="M1 8H3M13 8H15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
              {uiLang === "hi" ? "परिपथ अन्वेषक" : "Circuit Explorer"}
            </p>
            <h2 className="section-heading">{copy.partPickerLabel}</h2>
          </div>
          <p className="visited-summary">
            {copy.visitedSummary(visitedIds.size, route.length)}
          </p>
        </div>
        <p className="honesty-note">{copy.visitedDisclaimer}</p>
        <div className="studio-inline-row">
          <button
            type="button"
            className="btn btn-quiet"
            onClick={handleWhereAmI}
          >
            {copy.whereAmI}
          </button>
          <p className="hint">
            {unexploredIds.length > 0
              ? `${copy.unexploredHeading}: ${unexploredIds
                  .map((id) => getPartName(partsById.get(id), uiLang))
                  .join(", ")}`
              : copy.allPartsExplored}
          </p>
        </div>
        {whereAmIMessage && (
          <p className="audio-active-line">{whereAmIMessage}</p>
        )}

        <ol className="part-picker-list">
          {route.map((partId, index) => {
            const part = partsById.get(partId);
            if (!part) {
              return null;
            }
            const isSelected = started && index === stepIndex;
            const isVisited = visitedIds.has(partId);
            const displayName = getPartName(part, uiLang);
            const statusText = isSelected
              ? copy.partSelectedBadge
              : isVisited
              ? copy.partVisitedBadge
              : copy.partNotVisitedBadge;
            const shapeGlyph = isSelected ? "◆" : isVisited ? "✓" : "○";

            return (
              <li key={part.id}>
                <button
                  type="button"
                  className={
                    isSelected
                      ? "picker-btn picker-btn-active"
                      : isVisited
                      ? "picker-btn picker-btn-visited"
                      : "picker-btn"
                  }
                  aria-current={isSelected ? "step" : undefined}
                  onClick={() => onSelectPartId(part.id)}
                >
                  <span className="picker-index" aria-hidden="true">
                    {shapeGlyph}
                  </span>
                  <span className="sr-only">{index + 1}. </span>
                  <span
                    className="picker-name"
                    lang={uiLang === "hi" ? "hi" : "en"}
                  >
                    {displayName}
                  </span>
                  <span className="sr-only"> — </span>
                  <span
                    className={
                      isSelected
                        ? "picker-state picker-state-active"
                        : isVisited
                        ? "picker-state picker-state-visited"
                        : "picker-state"
                    }
                  >
                    {statusText}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {started && selectedPart && (
        <section
          className="card study-card"
          aria-labelledby="active-part-heading"
        >
          <div className="study-header">
            <p className="step-kicker">
              {loopCompleted
                ? copy.loopCompleteBadge
                : copy.progressAt(
                    stepIndex + 1,
                    route.length,
                    getPartName(selectedPart, uiLang)
                  )}
            </p>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={onReturnToOverview}
            >
              {copy.overviewButton}
            </button>
          </div>

          {loopCompleted && (
            <p className="loop-banner">
              {copy.loopCompleteText(
                getPartName(selectedPart, uiLang),
                model.closingLink?.labelHi
              )}
            </p>
          )}

          <h2
            id="active-part-heading"
            ref={partHeadingRef}
            tabIndex={-1}
            className="part-heading"
            lang={uiLang === "hi" ? "hi" : "en"}
          >
            {getPartName(selectedPart, uiLang)}
          </h2>
          <p
            className="part-secondary"
            lang={uiLang === "hi" ? "en" : "hi"}
          >
            {uiLang === "hi" ? selectedPart.nameEn : selectedPart.nameHi}
          </p>

          <div className="connections-box">
            <h3 className="subsection-heading">{copy.neighborsHeading}</h3>
            {neighbors.length === 0 ? (
              <p className="hint">{copy.noVerifiedNeighbors}</p>
            ) : (
              <ul className="neighbors-list" aria-label={copy.connectionsAria}>
                {neighbors.map(({ part: neighbor, link }) => {
                  const neighborName = getPartName(neighbor, uiLang);
                  const dirHint = describeDirectionBetweenParts(selectedPart, neighbor, uiLang);
                  return (
                    <li key={link.id} className="neighbor-item">
                      <button
                        type="button"
                        className="btn neighbor-btn"
                        onClick={() => onSelectPartId(neighbor.id)}
                      >
                        <span
                          className="neighbor-name"
                          lang={uiLang === "hi" ? "hi" : "en"}
                        >
                          {neighborName}
                          {dirHint ? ` (${dirHint})` : ""}
                        </span>
                        <span className="neighbor-wire" lang="hi">
                          {link.labelHi}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="audio-panel" aria-label={copy.audioSectionHeading}>
            <div className="audio-header-row">
              <h3 className="subsection-heading">{copy.audioSectionHeading}</h3>
              <button
                type="button"
                role="switch"
                aria-checked={audioState.narrationEnabled}
                className={
                  audioState.narrationEnabled
                    ? "btn audio-switch audio-switch-on"
                    : "btn audio-switch"
                }
                onClick={() => onToggleNarration(!audioState.narrationEnabled)}
              >
                {audioState.narrationEnabled
                  ? copy.narrationToggleOn
                  : copy.narrationToggleOff}
              </button>
            </div>

            <p className="audio-note">{copy.narrationTalkBackNote}</p>
            {audioCoverage.hasReviewedAudio && !audioCoverage.completeOfflineNarration && (
              <p className="audio-warning-line">
                {copy.audioIncompleteNotice(audioCoverage.missingEssentialClipIds.length)}
              </p>
            )}
            {audioCoverage.completeOfflineNarration && (
              <p className="audio-source-line">{copy.audioCompleteNotice}</p>
            )}
            <p
              className={
                audioAvailable ? "audio-source-line" : "audio-warning-line"
              }
            >
              {voiceStatusMessage}
            </p>

            {(audioState.errorCode === "audio_error" ||
              audioState.errorCode === "speech_error") && (
              <p className="audio-warning-line" role="alert">
                {copy.audioPlaybackError}
              </p>
            )}

            {(isPlayingThisPart || isPausedThisPart) && (
              <p className="audio-active-line">
                {isPlayingThisPart
                  ? copy.audioPlayingClip(getPartName(selectedPart, uiLang))
                  : copy.audioPausedClip(getPartName(selectedPart, uiLang))}
              </p>
            )}

            <div className="audio-controls-row">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!canStartAudio && !isPlayingThisPart && !isPausedThisPart}
                onClick={() => onAudioPlayPause(selectedPart, neighbors)}
              >
                {isPlayingThisPart
                  ? copy.audioPause
                  : isPausedThisPart
                  ? copy.audioResume
                  : copy.audioPlay}
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                disabled={!isPlayingThisPart && !isPausedThisPart}
                onClick={onAudioStop}
              >
                {copy.audioStop}
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                disabled={!canStartAudio}
                onClick={() => onAudioReplay(selectedPart, neighbors)}
              >
                {copy.audioReplay}
              </button>
            </div>

            <div className="audio-speed-row">
              <label htmlFor="audio-speed-select" className="audio-speed-label">
                {copy.audioSpeedLabel}
              </label>
              <select
                id="audio-speed-select"
                className="audio-speed-select"
                value={audioState.rate}
                onChange={(event) => onAudioRateChange(Number(event.target.value))}
              >
                {ALLOWED_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}×
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="study-action-row">
            <button
              type="button"
              className="btn btn-secondary"
              aria-expanded={showExplanation}
              aria-controls="part-explanation"
              onClick={() => onToggleExplanation(selectedPart)}
            >
              {showExplanation ? copy.hideExplanation : copy.showExplanation}
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => onReplayText(selectedPart, neighbors)}
            >
              {copy.replayText}
            </button>
          </div>

          {showExplanation && (
            <div className="explanation-panel">
              <p id="part-explanation" className="explanation" lang="hi">
                {selectedPart.explanationHi}
              </p>
              <dl className="explanation-meta" aria-label={copy.explanationMetaAria}>
                <div>
                  <dt>{copy.metaChapter}</dt>
                  <dd lang={uiLang === "hi" ? "hi" : "en"}>{explanationChapter}</dd>
                </div>
                <div>
                  <dt>{copy.metaPdfPage}</dt>
                  <dd>{explanationPage}</dd>
                </div>
                <div>
                  <dt>{copy.metaReviewStatus}</dt>
                  <dd>{explanationReviewStatus}</dd>
                </div>
                <div>
                  <dt>{copy.sourcePrefix}</dt>
                  <dd lang="en">{explanationSource}</dd>
                </div>
              </dl>
            </div>
          )}

          <div className="nav-row">
            <button
              type="button"
              className="btn btn-nav"
              onClick={() => onMove(-1)}
              disabled={prevDisabled}
            >
              {copy.previousPart}
            </button>
            <button
              type="button"
              className="btn btn-nav"
              onClick={() => onMove(1)}
              disabled={nextDisabled}
              aria-label={
                stepIndex === route.length - 1 && model.isClosedLoop && !loopCompleted
                  ? copy.nextCloseLoopAria
                  : undefined
              }
            >
              {stepIndex === route.length - 1 && model.isClosedLoop && !loopCompleted
                ? copy.nextCloseLoop
                : copy.nextPart}
            </button>
          </div>

          {prevDisabled && !loopCompleted && (
            <p className="boundary-note">{copy.boundaryStart}</p>
          )}
          {loopCompleted ? (
            <p className="boundary-note">{copy.boundaryLoopStopped}</p>
          ) : (
            !model.isClosedLoop &&
            stepIndex === route.length - 1 && (
              <p className="boundary-note">{copy.boundaryEnd}</p>
            )
          )}
        </section>
      )}

      <section className="card experiment-card" aria-labelledby="predict-try-heading">
        <div className="studio-top-row">
          <div className="module-header-stack">
            <p className="module-kicker module-kicker-amber">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
                <path d="M6 2H10M7 2V6L3.5 12.2A1.2 1.2 0 0 0 4.55 14H11.45A1.2 1.2 0 0 0 12.5 12.2L9 6V2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {uiLang === "hi" ? "त्वरित प्रयोग" : "Quick Experiment"}
            </p>
            <h2 id="predict-try-heading" className="section-heading">
              {uiLang === "hi" ? "अनुमान लगाएँ और आज़माएँ (ऑफ़लाइन)" : "Predict and try (offline)"}
            </h2>
          </div>
          {experiment.usesTeachingVariant && (
            <span className="provenance-badge">
              {uiLang === "hi" ? "मूल शिक्षण रूपांतरण (पाठ्यपुस्तक नहीं)" : "Original teaching variant"}
            </span>
          )}
        </div>

        {!experiment.eligible ? (
          <div className="experiment-unavailable">
            <p className="hint">
              {experiment.reason === "short_circuit_refused"
                ? uiLang === "hi"
                  ? "शॉर्ट सर्किट का सिमुलेशन नहीं किया जाता। कृपया सुरक्षित श्रेणी लूप का उपयोग करें।"
                  : "Short circuits are not simulated. Use a safe series loop."
                : experiment.reason === "missing_switch"
                ? uiLang === "hi"
                  ? "इस स्वीकृत आरेख में कुंजी (स्विच) नहीं है। मूल आरेख को बदले बिना आप अलग शिक्षण रूपांतरण आज़मा सकते हैं।"
                  : "This approved diagram has no key/switch. You can open a separate original teaching variant without changing the source."
                : uiLang === "hi"
                ? "यह स्विच प्रयोग केवल सत्यापित एक-सेल श्रेणी लूप के लिए है। शाखित या टूटे हुए आरेख को सिमुलेट नहीं किया जाता।"
                : "This switch experiment is only for validated one-cell series loops. Branched or broken graphs are not simulated."}
            </p>
            {experiment.reason === "missing_switch" && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  onStopAudio?.();
                  setUseTeachingVariant(true);
                  setPrediction(null);
                  setSwitchState("closed");
                }}
              >
                {uiLang === "hi"
                  ? "अलग शिक्षण रूपांतरण खोलें (कुंजी सहित)"
                  : "Open separate teaching variant (with key)"}
              </button>
            )}
          </div>
        ) : (
          <div className="experiment-body">
            <div className="experiment-prompt-box">
              <p className="experiment-prompt" lang="hi">
                स्विच खोलने पर बल्ब का क्या होगा?
              </p>
            </div>

            {!outcomeRevealed ? (
              <div className="study-action-row" role="group" aria-label={uiLang === "hi" ? "अनुमान चुनें" : "Choose a prediction"}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handleChoosePrediction("go_out")}
                >
                  {uiLang === "hi" ? "बल्ब बुझ जाएगा" : "Bulb will go out"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => handleChoosePrediction("stay_lit")}
                >
                  {uiLang === "hi" ? "बल्ब जलता रहेगा" : "Bulb will stay lit"}
                </button>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => handleChoosePrediction("skip")}
                >
                  {uiLang === "hi" ? "पता नहीं / छोड़ें" : "Skip prediction"}
                </button>
              </div>
            ) : (
              <>
                <div className="experiment-status-box">
                  <p className="experiment-lamp-line">
                    <strong>
                      {experiment.lampState === "lit"
                        ? uiLang === "hi"
                          ? "◉ बल्ब की स्थिति: जल रहा है (गुणात्मक)"
                          : "◉ Lamp state: Lit (qualitative)"
                        : uiLang === "hi"
                        ? "○ बल्ब की स्थिति: बुझा हुआ है"
                        : "○ Lamp state: Off"}
                    </strong>{" "}
                    ·{" "}
                    {switchState === "open"
                      ? uiLang === "hi"
                        ? "कुंजी: खुली (परिपथ टूटा)"
                        : "Key: Open (path broken)"
                      : uiLang === "hi"
                      ? "कुंजी: बंद (लूप पूरा)"
                      : "Key: Closed (loop complete)"}
                  </p>
                  <p className="hint">
                    {prediction === "go_out"
                      ? uiLang === "hi"
                        ? "आपका अनुमान था: बल्ब बुझ जाएगा — अब कुंजी खोलकर जाँचें।"
                        : "Your prediction: Bulb will go out — open the key to verify."
                      : prediction === "stay_lit"
                      ? uiLang === "hi"
                        ? "आपका अनुमान था: बल्ब जलता रहेगा — कुंजी खोलकर देखें कि पथ टूटने पर क्या होता है।"
                        : "Your prediction: Bulb will stay lit — open the key to see what breaks."
                      : uiLang === "hi"
                      ? "अनुमान छोड़ा गया था — दोनों स्थितियाँ आज़माकर देखें।"
                      : "Prediction skipped — try both switch positions."}
                  </p>
                  <p className="explanation" lang="hi">
                    {experiment.explanationHi}
                  </p>
                  {uiLang === "en" && <p className="hint">{experiment.explanationEn}</p>}
                  {traceMessage && <p className="audio-active-line">{traceMessage}</p>}
                </div>

                <div className="study-action-row">
                  <button
                    type="button"
                    className="btn btn-primary"
                    aria-pressed={switchState === "open"}
                    onClick={() => handleSetSwitchState("open")}
                    disabled={switchState === "open"}
                  >
                    {uiLang === "hi" ? "कुंजी खोलें" : "Open key"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    aria-pressed={switchState === "closed"}
                    onClick={() => handleSetSwitchState("closed")}
                    disabled={switchState === "closed"}
                  >
                    {uiLang === "hi" ? "कुंजी बंद करें" : "Close key"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={handleTraceExperimentPath}
                  >
                    {uiLang === "hi" ? "पथ जांचें" : "Trace path"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={!audioState.narrationEnabled || audioState.voiceStatus !== "ready"}
                    onClick={() => onSpeakText?.(`exp_${switchState}`, experiment.explanationHi)}
                  >
                    {uiLang === "hi" ? "परिणाम सुनें" : "Hear outcome"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={handleResetExperiment}
                  >
                    {uiLang === "hi" ? "रीसेट करें" : "Reset"}
                  </button>
                </div>

                <p className="hint">
                  {uiLang === "hi" ? "स्रोत प्रमाण: " : "Source evidence: "}
                  <span lang="en">
                    {experiment.usesTeachingVariant ? experiment.variantSource : explanationSource}
                  </span>
                  {pack?.sourcePage ? ` · ${copy.pdfPageLabel} ${pack.sourcePage}` : ""} ·{" "}
                  {uiLang === "hi"
                    ? "यह प्रयोग मूल स्वीकृत पैक को कभी नहीं बदलता। कोई लाइव AI कॉल नहीं होती।"
                    : "Never modifies the approved pack. Fully offline with zero live model calls."}
                </p>
              </>
            )}
          </div>
        )}
      </section>

      {(viewMode === "authorised_raster" || viewMode === "simple_series_loop") && (
        <section className="card spatial-controls-card" aria-label={copy.spatialSectionTitle}>
          <div className="studio-top-row">
            <h2 className="section-heading">{copy.spatialSectionTitle}</h2>
            <div className="studio-inline-row">
              <button
                type="button"
                role="switch"
                aria-checked={spatialEnabled}
                className={spatialEnabled ? "btn audio-switch audio-switch-on" : "btn audio-switch"}
                onClick={() => {
                  const next = !spatialEnabled;
                  setSpatialEnabled(next);
                  if (!next) {
                    cancelSpatialPointer();
                    setSpatialReadout("");
                  } else {
                    setSpatialReadout(copy.spatialReadoutIdle);
                  }
                }}
              >
                {spatialEnabled ? copy.spatialToggleOn : copy.spatialToggleOff}
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={vibrationEnabled}
                disabled={!supportsVibration}
                className={vibrationEnabled ? "btn audio-switch audio-switch-on" : "btn audio-switch"}
                onClick={() => {
                  const next = !vibrationEnabled;
                  setVibrationEnabled(next);
                  if (!next) {
                    stopVibration();
                  }
                }}
              >
                {vibrationEnabled ? copy.vibrationToggleOn : copy.vibrationToggleOff}
              </button>
            </div>
          </div>
          <p className="hint">{copy.spatialHonestyNote}</p>
          {!supportsVibration && <p className="hint">{copy.vibrationUnsupported}</p>}
          {spatialEnabled && spatialReadout && (
            <p className="audio-active-line">{spatialReadout}</p>
          )}
        </section>
      )}

      {viewMode === "authorised_raster" && rasterAsset && (
        <AuthorisedRasterDiagram
          rasterAsset={rasterAsset}
          model={model}
          selectedPartId={selectedPartId}
          visitedIds={visitedIds}
          uiLang={uiLang}
          copy={copy}
          onSelectPartId={onSelectPartId}
          spatialEnabled={spatialEnabled}
          spatialHandlers={spatialHandlers}
          contentRef={spatialContentRef}
        />
      )}

      {viewMode === "simple_series_loop" && schematic && (
        <div
          ref={spatialContentRef}
          className={spatialEnabled ? "spatial-surface-active" : undefined}
          {...(spatialEnabled ? spatialHandlers : {})}
        >
          <SchematicDiagram
            schematic={schematic}
            selectedPartId={selectedPartId}
            visitedIds={visitedIds}
            uiLang={uiLang}
            copy={copy}
            onSelectPartId={onSelectPartId}
            switchState={diagramSwitchState}
            lampState={diagramLampState}
          />
        </div>
      )}
    </div>
  );
}
