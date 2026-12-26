// Accessible circuit explorer: semantic HTML list as primary path plus synchronized inline SVG.
import {
  SCHEMATIC_VIEW_H,
  SCHEMATIC_VIEW_W,
  getNeighbors,
} from "./circuitLogic.js";

function getPartName(part, uiLang) {
  return uiLang === "hi" ? part.nameHi : part.nameEn;
}

function renderComponentSymbol(node, isSelected) {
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
    return (
      <g>
        {/* NCERT closed plug-key symbol: wire stops at parentheses with a solid center plug. */}
        <path
          d={`M ${left + 7} ${rect.cy - 14} Q ${left - 1} ${rect.cy} ${left + 7} ${rect.cy + 14}`}
          className={`${strokeClass} sym-open-path`}
        />
        <path
          d={`M ${right - 7} ${rect.cy - 14} Q ${right + 1} ${rect.cy} ${right - 7} ${rect.cy + 14}`}
          className={`${strokeClass} sym-open-path`}
        />
        <circle cx={rect.cx} cy={rect.cy} r="5.5" className="sym-key-plug" />
      </g>
    );
  }

  if (part.kind === "bulb") {
    return (
      <g>
        <circle
          cx={rect.cx}
          cy={rect.cy}
          r="22"
          className={isSelected ? "sym-circle sym-circle-active" : "sym-circle"}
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

function SchematicDiagram({ schematic, selectedPartId, visitedIds, uiLang, copy, onSelectPartId }) {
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
          return (
            <path
              key={wire.link.id}
              d={wire.pathD}
              className={isConnected ? "wire wire-active" : "wire"}
            />
          );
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
              {renderComponentSymbol(node, isSelected)}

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

export default function Circuit({
  model,
  diagram,
  started,
  stepIndex,
  loopCompleted,
  visitedIds,
  showExplanation,
  uiLang,
  copy,
  partHeadingRef,
  onSelectPartId,
  onMove,
  onToggleExplanation,
  onReplayText,
  onReturnToOverview,
}) {
  const { route, partsById, topology, omittedLinkCount, schematic } = model;
  const selectedPartId = started ? route[stepIndex] : null;
  const selectedPart = selectedPartId ? partsById.get(selectedPartId) : null;
  const neighbors = selectedPartId ? getNeighbors(model, selectedPartId) : [];
  const nextDisabled =
    !started || (!model.isClosedLoop && stepIndex === route.length - 1) || loopCompleted;
  const prevDisabled = !started || (!loopCompleted && stepIndex === 0);

  return (
    <div className="circuit-workspace">
      {topology === "unknown_layout" && (
        <section className="card warning-card" role="note">
          <h2 className="section-heading">{copy.unknownLayoutTitle}</h2>
          <p className="warning-text">{copy.unknownLayoutBody}</p>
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
          <h2 className="section-heading">{copy.partPickerLabel}</h2>
          <p className="visited-summary">
            {copy.visitedSummary(visitedIds.size, route.length)}
          </p>
        </div>
        <p className="honesty-note">{copy.visitedDisclaimer}</p>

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
                  aria-label={`${index + 1}. ${displayName} — ${statusText}`}
                  onClick={() => onSelectPartId(part.id)}
                >
                  <span className="picker-index" aria-hidden="true">
                    {shapeGlyph}
                  </span>
                  <span
                    className="picker-name"
                    lang={uiLang === "hi" ? "hi" : "en"}
                  >
                    {displayName}
                  </span>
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
            <p id="part-explanation" className="explanation" lang="hi">
              {selectedPart.explanationHi}
            </p>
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

      {schematic && (
        <SchematicDiagram
          schematic={schematic}
          selectedPartId={selectedPartId}
          visitedIds={visitedIds}
          uiLang={uiLang}
          copy={copy}
          onSelectPartId={onSelectPartId}
        />
      )}
    </div>
  );
}
