// Human review workspace for editing drafts, resolving issues, revision locking, and gated publish.
import { useState } from "react";
import {
  clonePackToDraft,
  fetchAudioTargets,
  fetchReviewEvidence,
  fetchStudioReview,
  generatePracticeDraft,
  importHumanAudioClip,
  importPracticeQuestions,
  publishStudioReview,
  revertPublishedPackLatest,
  reviewStagedAudioClip,
  saveStudioReview,
} from "./api.js";

const PART_KINDS = ["cell", "switch", "bulb", "ammeter", "wire", "resistor", "voltmeter", "other"];
const CERTAINTIES = ["observed", "inferred", "uncertain"];
const ROLES = ["teacher_reviewer", "content_author", "presenter"];

const EMPTY_CHECKLIST = {
  confirmedLabels: false,
  confirmedRelationships: false,
  confirmedWirePaths: false,
  confirmedExplanations: false,
  confirmedPractice: false,
};

function focusAnchor(fieldId) {
  const el = document.getElementById(fieldId);
  if (el) {
    el.scrollIntoView({ block: "center" });
    el.focus();
  }
}

export default function Review({ initialReview, token, onBack, onReviewUpdated }) {
  const [review, setReview] = useState(initialReview);
  const [draftContent, setDraftContent] = useState(() => structuredClone(initialReview.content));
  const [selectedPartId, setSelectedPartId] = useState(
    initialReview.content?.parts?.[0]?.id ?? null
  );
  const [actorRole, setActorRole] = useState("teacher_reviewer");
  const [editSummary, setEditSummary] = useState("");
  const [checklist, setChecklist] = useState(EMPTY_CHECKLIST);
  const [allowDisplayArtwork, setAllowDisplayArtwork] = useState(false);
  const [publishNote, setPublishNote] = useState("");
  const [newUnresolved, setNewUnresolved] = useState("");
  const [audioData, setAudioData] = useState(null);
  const [polyDrafts, setPolyDrafts] = useState({});
  const [practiceDraftRecord, setPracticeDraftRecord] = useState(null);
  const [practiceImportText, setPracticeImportText] = useState("");
  const [practiceStatus, setPracticeStatus] = useState("");
  const [evidenceReport, setEvidenceReport] = useState(null);
  const [costInputs, setCostInputs] = useState({
    ocrInr: "",
    generationInr: "",
    speechInr: "",
    computeInr: "",
    reuseCount: "",
  });
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  const parts = draftContent.parts ?? [];
  const connections = draftContent.connections ?? [];
  const unresolvedItems = draftContent.unresolvedItems ?? [];
  const validation = review.validation ?? {
    issues: [],
    blockingCount: 0,
    warningCount: 0,
    canPublish: false,
    simpleLoop: { simulationEligible: false, viewMode: "accessible_list_only", reasons: [], ruleNote: "" },
  };
  const hasPracticeItems = Array.isArray(draftContent.practice) && draftContent.practice.length > 0;
  const allConfirmed =
    checklist.confirmedLabels &&
    checklist.confirmedRelationships &&
    checklist.confirmedWirePaths &&
    checklist.confirmedExplanations &&
    (!hasPracticeItems || checklist.confirmedPractice);
  const isDirty = JSON.stringify(draftContent) !== JSON.stringify(review.content);

  function updatePart(index, patch) {
    setDraftContent((prev) => ({
      ...prev,
      parts: prev.parts.map((part, idx) => (idx === index ? { ...part, ...patch } : part)),
    }));
  }

  function updatePartBox(index, coordIndex, rawValue) {
    const num = Number(rawValue);
    setDraftContent((prev) => ({
      ...prev,
      parts: prev.parts.map((part, idx) => {
        if (idx !== index) {
          return part;
        }
        const nextBox = [...part.box];
        nextBox[coordIndex] = Number.isFinite(num) ? num : 0;
        return { ...part, box: nextBox };
      }),
    }));
  }

  function addPart() {
    const nextNum = parts.length + 1;
    const newId = `part_${nextNum}`;
    const defaultRef = review.source?.allowedEvidenceRefs?.[0] ?? "manual:teacher";
    setDraftContent((prev) => ({
      ...prev,
      parts: [
        ...prev.parts,
        {
          id: newId,
          nameHi: "नया भाग",
          nameEn: `New part ${nextNum}`,
          kind: "other",
          observedAppearance: "",
          inferredPurposeHi: "",
          box: [0.1, 0.1, 0.2, 0.2],
          evidenceRefs: [defaultRef],
        },
      ],
    }));
    setSelectedPartId(newId);
  }

  function removePart(index) {
    const removed = parts[index];
    setDraftContent((prev) => ({
      ...prev,
      parts: prev.parts.filter((_, idx) => idx !== index),
    }));
    if (removed && selectedPartId === removed.id) {
      setSelectedPartId(null);
    }
  }

  function updateConnection(index, patch) {
    setDraftContent((prev) => ({
      ...prev,
      connections: prev.connections.map((conn, idx) =>
        idx === index ? { ...conn, ...patch } : conn
      ),
    }));
  }

  function addConnection() {
    const firstId = parts[0]?.id ?? "";
    const secondId = parts[1]?.id ?? firstId;
    const defaultRef = review.source?.allowedEvidenceRefs?.[0] ?? "manual:teacher";
    setDraftContent((prev) => ({
      ...prev,
      connections: [
        ...prev.connections,
        {
          id: `wire_${prev.connections.length + 1}`,
          fromId: firstId,
          toId: secondId,
          descriptionHi: "",
          certainty: "uncertain",
          evidenceRefs: [defaultRef],
        },
      ],
    }));
  }

  function removeConnection(index) {
    setDraftContent((prev) => ({
      ...prev,
      connections: prev.connections.filter((_, idx) => idx !== index),
    }));
  }

  function addUnresolved() {
    const trimmed = newUnresolved.trim();
    if (!trimmed) {
      return;
    }
    setDraftContent((prev) => ({
      ...prev,
      unresolvedItems: [...(prev.unresolvedItems ?? []), trimmed],
    }));
    setNewUnresolved("");
  }

  function removeUnresolved(index) {
    setDraftContent((prev) => ({
      ...prev,
      unresolvedItems: prev.unresolvedItems.filter((_, idx) => idx !== index),
    }));
  }

  function applyServerReview(updated, message) {
    setReview(updated);
    setDraftContent(structuredClone(updated.content));
    setChecklist(EMPTY_CHECKLIST);
    setEditSummary("");
    setStatusMessage(message);
    onReviewUpdated?.(updated);
  }

  async function handleReloadLatest() {
    setBusy(true);
    setErrorMessage("");
    try {
      const fresh = await fetchStudioReview(review.draftId, token.trim());
      applyServerReview(fresh, `Reloaded revision ${fresh.revision} from SQLite.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not reload review.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRevision() {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const updated = await saveStudioReview(
        review.draftId,
        {
          expectedRevision: review.revision,
          actorRole,
          summary: editSummary.trim() || "Reviewer edited draft content.",
          content: draftContent,
        },
        token.trim()
      );
      applyServerReview(
        updated,
        `Saved revision ${updated.revision}. Previous approval, audio, and questions invalidated.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish() {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const published = await publishStudioReview(
        review.draftId,
        {
          expectedRevision: review.revision,
          actorRole,
          note: publishNote.trim(),
          checklist,
          allowDisplayArtwork: Boolean(review.source?.cropImageBase64 && allowDisplayArtwork),
        },
        token.trim()
      );
      const pubMeta = published.publication;
      const pubNote = pubMeta
        ? `Published immutable pack ${pubMeta.packId} v${pubMeta.latestVersion}.`
        : `Published revision ${published.revision} as a reviewed pack.`;
      applyServerReview(published, pubNote);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Publish blocked.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevertLatest(targetVersion) {
    if (!review.publication?.packId) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const updatedPub = await revertPublishedPackLatest(
        review.publication.packId,
        {
          targetVersion,
          actorRole,
          note: `Reverted latest pointer to v${targetVersion} from Studio.`,
        },
        token.trim()
      );
      const nextReview = { ...review, publication: updatedPub };
      setReview(nextReview);
      onReviewUpdated?.(nextReview);
      setStatusMessage(
        `Reverted latest pointer for ${updatedPub.packId} to v${updatedPub.latestVersion}. All immutable versions remain intact.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not revert latest pointer.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadAudioTargets() {
    setBusy(true);
    setErrorMessage("");
    try {
      const data = await fetchAudioTargets(review.draftId, token.trim());
      setAudioData(data);
      setStatusMessage(
        `Loaded ${data.targets.length} audio clip target(s) and ${data.stagedClips.length} staged clip(s).`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not load audio targets.");
    } finally {
      setBusy(false);
    }
  }

  async function handleImportClip(clipId, file) {
    if (!file) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      await importHumanAudioClip(review.draftId, clipId, file, actorRole, token.trim());
      const data = await fetchAudioTargets(review.draftId, token.trim());
      setAudioData(data);
      setStatusMessage(`Imported human recording for '${clipId}' (pending pronunciation review).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not import recording.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewAudioClip(clipRecordId, decision, permitted) {
    setBusy(true);
    setErrorMessage("");
    try {
      await reviewStagedAudioClip(
        clipRecordId,
        { decision, permitted, actorRole, note: `Pronunciation QA: ${decision}` },
        token.trim()
      );
      const data = await fetchAudioTargets(review.draftId, token.trim());
      setAudioData(data);
      setStatusMessage(`Marked clip ${clipRecordId} as ${decision}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not review clip.");
    } finally {
      setBusy(false);
    }
  }

  async function handleClonePublishedToDraft(sourceVersion) {
    if (!review.publication?.packId) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const cloned = await clonePackToDraft(
        review.publication.packId,
        { sourceVersion, actorRole },
        token.trim()
      );
      setAudioData(null);
      applyServerReview(
        cloned,
        `Cloned ${review.publication.packId} v${sourceVersion} into draft ${cloned.draftId}. Existing versions stay immutable.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not clone published version.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGeneratePracticeDraft() {
    setBusy(true);
    setErrorMessage("");
    setPracticeStatus("Generating local practice draft (requires local Ollama)...");
    try {
      const record = await generatePracticeDraft(review.draftId, {}, token.trim());
      setPracticeDraftRecord(record);
      setPracticeStatus(
        `Draft origin: ${record.provenance} (${record.modelTag}, ${record.elapsedSeconds}s, ${record.arithmeticChecksPassed} arithmetic check(s) passed). Review and edit before saving.`
      );
    } catch (err) {
      setPracticeStatus("Generation failed — edit or import original teacher questions below.");
      setErrorMessage(err instanceof Error ? err.message : "Practice generation failed.");
    } finally {
      setBusy(false);
    }
  }

  function handleAdoptGeneratedPractice() {
    const qs = practiceDraftRecord?.draft?.questions;
    if (!Array.isArray(qs) || qs.length === 0) {
      return;
    }
    const mapped = qs.map((q) => ({
      id: q.id,
      concept: q.concept,
      promptHi: q.questionHi,
      answerHi:
        q.options?.find((opt) => opt.id === q.correctOptionId)?.textHi ?? q.explanationHi,
      explanationHi: q.explanationHi,
      simpleExplanationHi: q.simpleExplanationHi,
      hintHi: q.hintHi,
      options: q.options,
      correctOptionId: q.correctOptionId,
      sourceRefs: q.sourceRefs,
      remediation: q.remediation ?? undefined,
      equivalentItemId: q.equivalentItemId ?? undefined,
      arithmeticCheck: q.arithmeticCheck ?? undefined,
      provenance: practiceDraftRecord.provenance,
      bank: "practice",
    }));
    setDraftContent((prev) => ({ ...prev, practice: mapped }));
    setPracticeStatus(
      "Copied live AI practice draft into Teacher edit workspace (save revision and sign off before publishing)."
    );
  }

  async function handleImportTeacherPractice() {
    setBusy(true);
    setErrorMessage("");
    try {
      const parsed = JSON.parse(practiceImportText);
      const list = Array.isArray(parsed) ? parsed : parsed?.questions;
      if (!Array.isArray(list) || list.length === 0) {
        throw new Error("Provide a JSON array of practice questions (or { questions: [...] }).");
      }
      const updated = await importPracticeQuestions(
        review.draftId,
        {
          expectedRevision: review.revision,
          actorRole,
          summary: "Imported original teacher practice questions.",
          questions: list,
        },
        token.trim()
      );
      setPracticeImportText("");
      setPracticeStatus(
        `Imported ${list.length} teacher practice question(s) into revision ${updated.revision}.`
      );
      applyServerReview(
        updated,
        `Imported ${list.length} teacher practice question(s). Sign off before publishing.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not import practice JSON.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadEvidence() {
    setBusy(true);
    setErrorMessage("");
    try {
      const report = await fetchReviewEvidence(review.draftId, costInputs, token.trim());
      setEvidenceReport(report);
      setStatusMessage("Loaded sanitized teacher-only evidence snapshot.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not load evidence view.");
    } finally {
      setBusy(false);
    }
  }

  function handleExportEvidenceJson() {
    if (!evidenceReport) {
      return;
    }
    const blob = new Blob([JSON.stringify(evidenceReport, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `sparshstem-evidence-${review.draftId}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  function fmtMetric(val, suffix = "") {
    return val === null || val === undefined ? "Pending / not measured" : `${val}${suffix}`;
  }

  return (
    <section className="card studio-section review-workspace">
      <div className="studio-top-row">
        <div>
          <h2 className="section-heading">
            Human Review Workspace · <code>{review.draftId}</code>
          </h2>
          <p className="hint">
            Revision <strong>{review.revision}</strong> · Status: <strong>{review.status}</strong> ·
            Provenance: <strong>{review.provenance}</strong>
          </p>
        </div>
        <div className="studio-inline-row">
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={handleReloadLatest}>
            Reload latest
          </button>
          <button type="button" className="btn btn-quiet" onClick={onBack}>
            Back to Studio
          </button>
        </div>
      </div>

      <p className="hint">
        Approval valid: <strong>{review.approval ? `Yes (rev ${review.approval.approvedRevision})` : "No / invalidated"}</strong> ·
        Audio valid: <strong>{review.audioValid ? "Yes" : "No (re-check after edits)"}</strong> ·
        Questions valid: <strong>{review.questionsValid ? "Yes" : "No (re-check after edits)"}</strong>
      </p>

      {errorMessage && (
        <p className="error-card studio-alert" role="alert">
          {errorMessage}
        </p>
      )}
      {statusMessage && (
        <p className="audio-active-line" role="status" aria-live="polite">
          {statusMessage}
        </p>
      )}

      <div className="review-grid">
        {/* Left pane: source crop or honest schematic placeholder with highlighted normalized boxes */}
        <div className="review-image-pane">
          <h3 className="subsection-heading">
            Source Region ({review.source?.figureRef || `Page ${review.source?.sourcePage}`})
          </h3>
          <div className="draft-overlay-wrap review-region-box">
            {review.source?.cropImageBase64 ? (
              <img
                className="studio-crop-img"
                src={`data:image/png;base64,${review.source.cropImageBase64}`}
                alt={`Source crop for review ${review.draftId}`}
              />
            ) : (
              <div className="review-placeholder-canvas" aria-label="Synthetic coordinate canvas">
                <span>Synthetic test fixture ({review.source?.edition})</span>
              </div>
            )}
            {parts.map((part) => {
              const [x, y, w, h] = Array.isArray(part.box) ? part.box : [0, 0, 0.1, 0.1];
              const isSelected = part.id === selectedPartId;
              return (
                <button
                  key={part.id}
                  type="button"
                  className={isSelected ? "draft-box-btn draft-box-btn-active" : "draft-box-btn"}
                  style={{
                    left: `${Math.max(0, Math.min(1, x)) * 100}%`,
                    top: `${Math.max(0, Math.min(1, y)) * 100}%`,
                    width: `${Math.max(0.02, Math.min(1, w)) * 100}%`,
                    height: `${Math.max(0.02, Math.min(1, h)) * 100}%`,
                  }}
                  aria-pressed={isSelected}
                  aria-label={`Highlight ${part.id}`}
                  onClick={() => setSelectedPartId(part.id)}
                >
                  <span className="draft-box-tag">{part.id}</span>
                </button>
              );
            })}
          </div>

          <div className="review-loop-card">
            <h3 className="subsection-heading">Simulation Eligibility Check</h3>
            <p className={validation.simpleLoop?.simulationEligible ? "audio-active-line" : "audio-warning-line"}>
              {validation.simpleLoop?.simulationEligible
                ? "Eligible: verified 4-part simple series loop (1 cell, closed key, bulb, series ammeter)."
                : "Viewable without simulation (unsupported layout or faulty link)."}
            </p>
            {validation.simpleLoop?.reasons?.length > 0 && (
              <ul className="links-list">
                {validation.simpleLoop.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            )}
            <p className="hint">{validation.simpleLoop?.ruleNote}</p>
          </div>
        </div>

        {/* Right pane: accessible editable fields linked directly from plain-language issues */}
        <div className="review-editor-pane">
          <div className="review-issues-box">
            <h3 className="subsection-heading">
              Validation Issues ({validation.blockingCount} blocking, {validation.warningCount} warnings)
            </h3>
            {validation.issues.length === 0 ? (
              <p className="audio-source-line">No rule errors detected — human visual comparison is still required.</p>
            ) : (
              <ul className="draft-list">
                {validation.issues.map((issue, idx) => (
                  <li key={`${issue.code}-${idx}`} className={issue.severity === "error" ? "audio-warning-line" : "hint"}>
                    <button
                      type="button"
                      className="btn-link review-issue-link"
                      onClick={() => focusAnchor(issue.field)}
                    >
                      [{issue.severity}] {issue.message}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <label htmlFor="overviewHi" className="studio-label">
            Hindi overview
          </label>
          <textarea
            id="overviewHi"
            rows={3}
            className="studio-textarea"
            lang="hi"
            value={draftContent.overviewHi ?? ""}
            onChange={(e) => setDraftContent((prev) => ({ ...prev, overviewHi: e.target.value }))}
          />

          <div id="parts-section" className="studio-top-row">
            <h3 className="subsection-heading">Parts ({parts.length})</h3>
            <button type="button" className="btn btn-quiet" onClick={addPart}>
              Add part
            </button>
          </div>

          {parts.map((part, idx) => {
            const isSelected = part.id === selectedPartId;
            return (
              <fieldset
                key={`${part.id}-${idx}`}
                className={isSelected ? "review-fieldset review-fieldset-active" : "review-fieldset"}
                onFocus={() => setSelectedPartId(part.id)}
              >
                <legend>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => setSelectedPartId(part.id)}
                  >
                    {part.id} ({part.kind}) {isSelected ? "— Selected" : ""}
                  </button>
                </legend>
                <div className="studio-meta-grid">
                  <div>
                    <label htmlFor={`part:${part.id}:id`} className="studio-label">ID</label>
                    <input
                      id={`part:${part.id}:id`}
                      className="studio-input studio-num-full"
                      value={part.id}
                      onChange={(e) => updatePart(idx, { id: e.target.value })}
                    />
                  </div>
                  <div>
                    <label htmlFor={`part:${part.id}:kind`} className="studio-label">Kind</label>
                    <select
                      id={`part:${part.id}:kind`}
                      className="studio-input studio-num-full"
                      value={part.kind}
                      onChange={(e) => updatePart(idx, { kind: e.target.value })}
                    >
                      {PART_KINDS.map((k) => (
                        <option key={k} value={k}>{k}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor={`part:${part.id}:nameHi`} className="studio-label">Hindi name</label>
                    <input
                      id={`part:${part.id}:nameHi`}
                      className="studio-input studio-num-full"
                      lang="hi"
                      value={part.nameHi ?? ""}
                      onChange={(e) => updatePart(idx, { nameHi: e.target.value })}
                    />
                  </div>
                  <div>
                    <label htmlFor={`part:${part.id}:nameEn`} className="studio-label">English name</label>
                    <input
                      id={`part:${part.id}:nameEn`}
                      className="studio-input studio-num-full"
                      value={part.nameEn ?? ""}
                      onChange={(e) => updatePart(idx, { nameEn: e.target.value })}
                    />
                  </div>
                </div>
                <label htmlFor={`part:${part.id}:inferredPurposeHi`} className="studio-label">
                  Hindi explanation
                </label>
                <textarea
                  id={`part:${part.id}:inferredPurposeHi`}
                  rows={2}
                  className="studio-textarea"
                  lang="hi"
                  value={part.inferredPurposeHi ?? ""}
                  onChange={(e) => updatePart(idx, { inferredPurposeHi: e.target.value })}
                />
                <div id={`part:${part.id}:box`} className="studio-crop-grid">
                  {["x", "y", "w", "h"].map((axis, coordIdx) => (
                    <div key={axis}>
                      <label htmlFor={`part:${part.id}:box:${axis}`} className="studio-label">
                        {axis}
                      </label>
                      <input
                        id={`part:${part.id}:box:${axis}`}
                        type="number"
                        step="0.01"
                        min="0"
                        max="1"
                        className="studio-num-input studio-num-full"
                        value={part.box?.[coordIdx] ?? 0}
                        onChange={(e) => updatePartBox(idx, coordIdx, e.target.value)}
                      />
                    </div>
                  ))}
                  <div>
                    <label htmlFor={`part:${part.id}:priority`} className="studio-label">
                      priority (0–100)
                    </label>
                    <input
                      id={`part:${part.id}:priority`}
                      type="number"
                      step="1"
                      min="0"
                      max="100"
                      className="studio-num-input studio-num-full"
                      value={part.priority ?? 0}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updatePart(idx, {
                          priority: Number.isFinite(val) ? Math.max(0, Math.min(100, Math.round(val))) : 0,
                        });
                      }}
                    />
                  </div>
                </div>
                <button type="button" className="btn btn-quiet" onClick={() => removePart(idx)}>
                  Remove part {part.id}
                </button>
              </fieldset>
            );
          })}

          <div className="studio-top-row">
            <h3 className="subsection-heading">Connections ({connections.length})</h3>
            <button type="button" className="btn btn-quiet" onClick={addConnection}>
              Add connection
            </button>
          </div>

          {connections.map((conn, idx) => (
            <fieldset key={`${conn.id}-${idx}`} className="review-fieldset">
              <legend>{conn.id}</legend>
              <div className="studio-meta-grid">
                <div>
                  <label htmlFor={`conn:${conn.id}:fromId`} className="studio-label">From</label>
                  <select
                    id={`conn:${conn.id}:fromId`}
                    className="studio-input studio-num-full"
                    value={conn.fromId}
                    onChange={(e) => updateConnection(idx, { fromId: e.target.value })}
                  >
                    {parts.map((p) => (
                      <option key={p.id} value={p.id}>{p.id}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`conn:${conn.id}:toId`} className="studio-label">To</label>
                  <select
                    id={`conn:${conn.id}:toId`}
                    className="studio-input studio-num-full"
                    value={conn.toId}
                    onChange={(e) => updateConnection(idx, { toId: e.target.value })}
                  >
                    {parts.map((p) => (
                      <option key={p.id} value={p.id}>{p.id}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`conn:${conn.id}:certainty`} className="studio-label">Certainty</label>
                  <select
                    id={`conn:${conn.id}:certainty`}
                    className="studio-input studio-num-full"
                    value={conn.certainty}
                    onChange={(e) => updateConnection(idx, { certainty: e.target.value })}
                  >
                    {CERTAINTIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>
              <label htmlFor={`conn:${conn.id}:descriptionHi`} className="studio-label">
                Hindi wire description
              </label>
              <input
                id={`conn:${conn.id}:descriptionHi`}
                className="studio-input studio-num-full"
                lang="hi"
                value={conn.descriptionHi ?? ""}
                onChange={(e) => updateConnection(idx, { descriptionHi: e.target.value })}
              />
              <div className="draft-detail-card">
                <p className="hint">
                  Reviewed wire polyline points ({(conn.polyline ?? []).length}):{" "}
                  {(conn.polyline ?? []).length > 0
                    ? (conn.polyline ?? []).map(([px, py]) => `(${px}, ${py})`).join(" → ")
                    : "none (named neighbours only)"}
                </p>
                <div className="studio-crop-grid">
                  <div>
                    <label htmlFor={`conn:${conn.id}:polyX`} className="studio-label">point x</label>
                    <input
                      id={`conn:${conn.id}:polyX`}
                      type="number"
                      step="0.01"
                      min="0"
                      max="1"
                      className="studio-num-input studio-num-full"
                      value={polyDrafts[conn.id]?.x ?? "0.5"}
                      onChange={(e) =>
                        setPolyDrafts((prev) => ({
                          ...prev,
                          [conn.id]: { x: e.target.value, y: prev[conn.id]?.y ?? "0.5" },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label htmlFor={`conn:${conn.id}:polyY`} className="studio-label">point y</label>
                    <input
                      id={`conn:${conn.id}:polyY`}
                      type="number"
                      step="0.01"
                      min="0"
                      max="1"
                      className="studio-num-input studio-num-full"
                      value={polyDrafts[conn.id]?.y ?? "0.5"}
                      onChange={(e) =>
                        setPolyDrafts((prev) => ({
                          ...prev,
                          [conn.id]: { x: prev[conn.id]?.x ?? "0.5", y: e.target.value },
                        }))
                      }
                    />
                  </div>
                </div>
                <div className="studio-inline-row">
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={() => {
                      const rawX = Number(polyDrafts[conn.id]?.x ?? 0.5);
                      const rawY = Number(polyDrafts[conn.id]?.y ?? 0.5);
                      if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return;
                      const nx = Math.max(0, Math.min(1, Math.round(rawX * 1000) / 1000));
                      const ny = Math.max(0, Math.min(1, Math.round(rawY * 1000) / 1000));
                      updateConnection(idx, {
                        polyline: [...(conn.polyline ?? []), [nx, ny]],
                      });
                    }}
                  >
                    Add point
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={!(conn.polyline?.length > 0)}
                    onClick={() => {
                      const next = (conn.polyline ?? []).slice(0, -1);
                      updateConnection(idx, {
                        polyline: next.length > 0 ? next : undefined,
                        pathApproved: next.length >= 2 ? conn.pathApproved : false,
                      });
                    }}
                  >
                    Undo last point
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={!(conn.polyline?.length > 0)}
                    onClick={() =>
                      updateConnection(idx, { polyline: undefined, pathApproved: false })
                    }
                  >
                    Clear path
                  </button>
                </div>
                <label className="review-checkbox-row">
                  <input
                    type="checkbox"
                    disabled={(conn.polyline?.length ?? 0) < 2}
                    checked={Boolean(conn.pathApproved)}
                    onChange={(e) => updateConnection(idx, { pathApproved: e.target.checked })}
                  />
                  <span>Approve wire path for precise spatial tracing (requires ≥ 2 points).</span>
                </label>
              </div>
              <button type="button" className="btn btn-quiet" onClick={() => removeConnection(idx)}>
                Remove connection {conn.id}
              </button>
            </fieldset>
          ))}

          <div id="unresolvedItems" className="review-fieldset">
            <h3 className="subsection-heading">Unresolved items ({unresolvedItems.length})</h3>
            <ul className="draft-list">
              {unresolvedItems.map((item, idx) => (
                <li key={`${idx}-${item}`} className="studio-inline-row">
                  <span>{item}</span>
                  <button type="button" className="btn btn-quiet" onClick={() => removeUnresolved(idx)}>
                    Mark resolved
                  </button>
                </li>
              ))}
            </ul>
            <div className="studio-inline-row">
              <input
                aria-label="Flag new unresolved item"
                className="studio-input"
                value={newUnresolved}
                onChange={(e) => setNewUnresolved(e.target.value)}
                placeholder="Flag an unknown or unclear detail"
              />
              <button type="button" className="btn btn-quiet" onClick={addUnresolved}>
                Flag unknown
              </button>
            </div>
          </div>

          <div className="review-fieldset">
            <h3 className="subsection-heading">Save New Revision</h3>
            <label htmlFor="review-role-select" className="studio-label">Actor role (no learner identity stored)</label>
            <select
              id="review-role-select"
              className="studio-input studio-num-full"
              value={actorRole}
              onChange={(e) => setActorRole(e.target.value)}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <label htmlFor="review-summary-input" className="studio-label">Edit summary</label>
            <input
              id="review-summary-input"
              className="studio-input studio-num-full"
              value={editSummary}
              onChange={(e) => setEditSummary(e.target.value)}
              placeholder="e.g. Fixed wire_2 to connect key_1 to bulb_1"
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={handleSaveRevision}
            >
              Save revision (rev {review.revision + 1})
            </button>
          </div>

          <div className="review-fieldset">
            <div className="studio-top-row">
              <h3 className="subsection-heading">Audio Clips & Pronunciation Review</h3>
              <button
                type="button"
                className="btn btn-quiet"
                disabled={busy}
                onClick={handleLoadAudioTargets}
              >
                Load audio targets
              </button>
            </div>
            <p className="hint">
              Import approved human Hindi recordings first. Optional Sarvam Bulbul synthesis stays
              server-side only (never sends student data; requires explicit billable approval).
            </p>
            {audioData && (
              <>
                <p className="hint">
                  Sarvam key configured on backend:{" "}
                  <strong>{audioData.sarvamKeyConfigured ? "Yes" : "No (human recordings / local voice only)"}</strong>{" "}
                  · Dry-run estimate: <strong>{audioData.dryRun.charactersToBill}</strong> chars (
                  {audioData.dryRun.billableCallsRequired} call(s), ~INR{" "}
                  {audioData.dryRun.estimatedCostInr})
                </p>
                <p className="hint">{audioData.dryRun.rateNote}</p>
                <ul className="draft-list">
                  {audioData.targets.map((target) => {
                    const stagedForTarget = audioData.stagedClips.filter(
                      (clip) => clip.clipId === target.clipId
                    );
                    return (
                      <li key={target.clipId} className="draft-detail-card">
                        <p>
                          <code>{target.clipId}</code> · {target.section} ·{" "}
                          {target.essential ? "Essential" : "Optional"} · {target.charCount} chars
                        </p>
                        <p lang="hi">{target.text}</p>
                        {target.technicalTerms?.length > 0 && (
                          <p className="hint">
                            Review words/units: {target.technicalTerms.join(", ")}
                          </p>
                        )}
                        <label className="studio-label">
                          Import human recording ({target.clipId})
                          <input
                            type="file"
                            accept="audio/wav,audio/mpeg,audio/ogg,audio/flac"
                            className="studio-input studio-num-full"
                            onChange={(e) => {
                              handleImportClip(target.clipId, e.target.files?.[0] ?? null);
                              e.target.value = "";
                            }}
                          />
                        </label>
                        {stagedForTarget.map((clip) => (
                          <div key={clip.clipRecordId} className="studio-inline-row">
                            <span className="hint">
                              {clip.sourceType} · {clip.reviewStatus} · {clip.byteLength} B ·{" "}
                              {clip.mediaType}
                            </span>
                            <div className="studio-inline-row">
                              <button
                                type="button"
                                className="btn btn-quiet"
                                disabled={busy || clip.reviewStatus === "invalidated"}
                                onClick={() => handleReviewAudioClip(clip.clipRecordId, "approved", true)}
                              >
                                Approve & permit
                              </button>
                              <button
                                type="button"
                                className="btn btn-quiet"
                                disabled={busy}
                                onClick={() => handleReviewAudioClip(clip.clipRecordId, "rejected", false)}
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        ))}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>

          <div id="practice-section" className="review-fieldset">
            <div className="studio-top-row">
              <h3 className="subsection-heading">
                Practice Questions ({draftContent.practice?.length ?? 0})
              </h3>
              <span className="status-chip status-chip-teacher">Teacher edit</span>
            </div>
            <p className="hint">
              Generation uses the same local model and reviewed evidence IDs only. If generation is
              unavailable, edit or import original teacher questions below.
            </p>
            <div className="button-row">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={handleGeneratePracticeDraft}
              >
                Generate practice draft (local AI)
              </button>
              {practiceDraftRecord && (
                <button
                  type="button"
                  className="btn btn-quiet"
                  disabled={busy}
                  onClick={handleAdoptGeneratedPractice}
                >
                  Copy draft into review editor
                </button>
              )}
            </div>
            {practiceDraftRecord && (
              <p className="hint">
                <span className="status-chip status-chip-generation">
                  Generation: {practiceDraftRecord.provenance}
                </span>{" "}
                Model: <code>{practiceDraftRecord.modelTag}</code> · Arithmetic checks passed:{" "}
                <strong>{practiceDraftRecord.arithmeticChecksPassed}</strong>
              </p>
            )}
            {practiceStatus && (
              <p className="audio-active-line" role="status" aria-live="polite">
                {practiceStatus}
              </p>
            )}

            <label htmlFor="practice-import-json" className="studio-label">
              Import original teacher questions (JSON)
            </label>
            <textarea
              id="practice-import-json"
              rows={4}
              className="studio-textarea"
              value={practiceImportText}
              onChange={(e) => setPracticeImportText(e.target.value)}
              placeholder='[{"id":"q1","concept":"ammeter","promptHi":"...","answerHi":"...","options":[{"id":"a","textHi":"..."},{"id":"b","textHi":"..."}],"correctOptionId":"a","sourceRefs":["cell_1"],"provenance":"original_demo"}]'
            />
            <button
              type="button"
              className="btn btn-quiet"
              disabled={busy || !practiceImportText.trim()}
              onClick={handleImportTeacherPractice}
            >
              Validate &amp; import teacher questions
            </button>

            {(draftContent.practice ?? []).map((item, idx) => (
              <div key={`${item.id}-${idx}`} id={`practice:${item.id}`} className="draft-detail-card">
                <p>
                  <strong>{item.id}</strong> · Origin:{" "}
                  <code>{item.provenance ?? "original_demo"}</code> · Bank:{" "}
                  <code>{item.bank ?? "practice"}</code>
                </p>
                <label className="studio-label">
                  Question (Hindi)
                  <input
                    className="studio-input studio-num-full"
                    value={item.promptHi ?? ""}
                    onChange={(e) =>
                      setDraftContent((prev) => ({
                        ...prev,
                        practice: prev.practice.map((p, i) =>
                          i === idx ? { ...p, promptHi: e.target.value } : p
                        ),
                      }))
                    }
                  />
                </label>
                <label className="studio-label">
                  Answer / Explanation (Hindi)
                  <input
                    className="studio-input studio-num-full"
                    value={item.explanationHi ?? item.answerHi ?? ""}
                    onChange={(e) =>
                      setDraftContent((prev) => ({
                        ...prev,
                        practice: prev.practice.map((p, i) =>
                          i === idx ? { ...p, explanationHi: e.target.value } : p
                        ),
                      }))
                    }
                  />
                </label>
              </div>
            ))}
          </div>

          <div className="review-fieldset publish-gate-card">
            <h3 className="subsection-heading">Publication Gate (Human Visual Sign-Off)</h3>
            <p className="hint">
              Save pending edits before publishing. Rule checks alone cannot prove visual truth.
            </p>
            {[
              ["confirmedLabels", "I compared every Hindi & English label against the source."],
              ["confirmedRelationships", "I compared every component relationship against the source."],
              ["confirmedWirePaths", "I traced every wire path and junction visually on the source."],
              ["confirmedExplanations", "I checked every Hindi explanation for scientific accuracy."],
            ].map(([key, label]) => (
              <label key={key} className="review-checkbox-row">
                <input
                  type="checkbox"
                  checked={checklist[key]}
                  onChange={(e) => setChecklist((prev) => ({ ...prev, [key]: e.target.checked }))}
                />
                <span>{label}</span>
              </label>
            ))}
            {hasPracticeItems && (
              <label className="review-checkbox-row">
                <input
                  type="checkbox"
                  checked={checklist.confirmedPractice}
                  onChange={(e) =>
                    setChecklist((prev) => ({ ...prev, confirmedPractice: e.target.checked }))
                  }
                />
                <span>
                  I signed off on every practice question, option, answer key, arithmetic check, and
                  Hindi explanation.
                </span>
              </label>
            )}
            {review.source?.cropImageBase64 && (
              <label className="review-checkbox-row">
                <input
                  type="checkbox"
                  checked={allowDisplayArtwork}
                  onChange={(e) => setAllowDisplayArtwork(e.target.checked)}
                />
                <span>
                  Permit this cropped image as display artwork in the published learner pack
                  (otherwise spatial view will be marked unavailable for unfamiliar layouts).
                </span>
              </label>
            )}
            <input
              aria-label="Approval note"
              className="studio-input studio-num-full"
              value={publishNote}
              onChange={(e) => setPublishNote(e.target.value)}
              placeholder="Optional human approval note"
            />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || isDirty || !validation.canPublish || !allConfirmed}
              onClick={handlePublish}
            >
              Publish as reviewed pack
            </button>
          </div>

          {review.publication && (
            <div className="review-fieldset review-published-card">
              <div className="studio-top-row">
                <div>
                  <h3 className="subsection-heading">Published Immutable Pack</h3>
                  <p className="hint">
                    Opaque ID: <code>{review.publication.packId}</code> · Latest pointer:{" "}
                    <strong>v{review.publication.latestVersion}</strong>
                  </p>
                </div>
                <a
                  className="btn btn-primary open-learner-link"
                  href={`/?pack=${encodeURIComponent(review.publication.packId)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open as learner
                </a>
              </div>
              <p className="hint">
                This link contains only the opaque public pack ID — never your Studio token.
              </p>
              <ul className="draft-list">
                {(review.publication.versions ?? []).map((ver) => (
                  <li key={ver.version} className="draft-detail-card studio-inline-row">
                    <div>
                      <p>
                        <strong>v{ver.version}</strong> ({ver.versionTag}){" "}
                        {ver.isLatest ? "· Latest" : ""}
                      </p>
                      <p className="hint">
                        Parts: {ver.partCount} · Assets: {ver.assetCount} · {ver.createdAt}
                      </p>
                    </div>
                    <div className="studio-inline-row">
                      <a
                        className="btn btn-quiet open-learner-link"
                        href={`/?pack=${encodeURIComponent(review.publication.packId)}&version=${encodeURIComponent(ver.version)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open v{ver.version}
                      </a>
                      <button
                        type="button"
                        className="btn btn-quiet"
                        disabled={busy || ver.isLatest}
                        onClick={() => handleRevertLatest(ver.version)}
                      >
                        Revert latest to v{ver.version}
                      </button>
                      <button
                        type="button"
                        className="btn btn-quiet"
                        disabled={busy}
                        onClick={() => handleClonePublishedToDraft(ver.version)}
                      >
                        Clone v{ver.version} to draft
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      <div className="review-fieldset">
        <div className="studio-top-row">
          <h3 className="subsection-heading">Teacher-Only Evidence View &amp; Export</h3>
          <div className="studio-inline-row">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={handleLoadEvidence}
            >
              Load teacher evidence view
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={!evidenceReport}
              onClick={handleExportEvidenceJson}
            >
              Export safe JSON
            </button>
          </div>
        </div>
        <p className="hint">
          Anonymous snapshot using recorded fields only — no tokens, raw PDFs, unauthorised clips,
          file paths, or personal identifiers. Unrecorded telemetry stays{" "}
          <strong>Pending / not measured</strong> (never defaulted to zero).
        </p>

        <div className="studio-meta-grid">
          <label className="studio-label">
            Metered OCR (INR, optional)
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="unknown"
              className="studio-num-input studio-num-full"
              value={costInputs.ocrInr}
              onChange={(e) => setCostInputs((p) => ({ ...p, ocrInr: e.target.value }))}
            />
          </label>
          <label className="studio-label">
            Metered generation (INR)
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="unknown"
              className="studio-num-input studio-num-full"
              value={costInputs.generationInr}
              onChange={(e) => setCostInputs((p) => ({ ...p, generationInr: e.target.value }))}
            />
          </label>
          <label className="studio-label">
            Metered speech (INR)
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="unknown"
              className="studio-num-input studio-num-full"
              value={costInputs.speechInr}
              onChange={(e) => setCostInputs((p) => ({ ...p, speechInr: e.target.value }))}
            />
          </label>
          <label className="studio-label">
            Known compute (INR)
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="unknown"
              className="studio-num-input studio-num-full"
              value={costInputs.computeInr}
              onChange={(e) => setCostInputs((p) => ({ ...p, computeInr: e.target.value }))}
            />
          </label>
          <label className="studio-label">
            Actual reuse count
            <input
              type="number"
              min="1"
              step="1"
              placeholder="unknown"
              className="studio-num-input studio-num-full"
              value={costInputs.reuseCount}
              onChange={(e) => setCostInputs((p) => ({ ...p, reuseCount: e.target.value }))}
            />
          </label>
        </div>

        {evidenceReport && (
          <div id="teacher-evidence-panel" className="draft-detail-card">
            <p className="hint">
              <strong>Region:</strong> page {fmtMetric(evidenceReport.inputRegion?.sourcePage)} ·{" "}
              fig {fmtMetric(evidenceReport.inputRegion?.figureRef)} ·{" "}
              <strong>Model:</strong> {fmtMetric(evidenceReport.modelAndOrigin?.modelTag)} ·{" "}
              <strong>Origin:</strong> {evidenceReport.modelAndOrigin?.operationOrigin}
            </p>
            <div className="coverage-grid">
              <div className="coverage-stat">
                <span className="hint">Preparation (s)</span>
                <strong>{fmtMetric(evidenceReport.measuredTelemetry?.preparationSeconds, " s")}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Inference (s)</span>
                <strong>{fmtMetric(evidenceReport.measuredTelemetry?.inferenceSeconds, " s")}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Review time (min)</span>
                <strong>{fmtMetric(evidenceReport.measuredTelemetry?.reviewMinutes, " min")}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Pack bytes</span>
                <strong>{fmtMetric(evidenceReport.measuredTelemetry?.packBytes, " B")}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Device startup</span>
                <strong>{fmtMetric(evidenceReport.measuredTelemetry?.deviceStartupMs, " ms")}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Offline tasks</span>
                <strong>{fmtMetric(evidenceReport.measuredTelemetry?.successfulOfflineTasks)}</strong>
              </div>
            </div>

            <p>
              <strong>Manual work:</strong> {evidenceReport.manualWork?.reviewEditCount} edit(s) ·
              Approved: {evidenceReport.manualWork?.humanApprovalRecorded ? "Yes" : "No"} ·
              Approved clips: {evidenceReport.manualWork?.approvedClipCount}
            </p>
            <p>
              <strong>Automated checks:</strong> {evidenceReport.automatedChecks?.blockingIssueCount}{" "}
              blocking, {evidenceReport.automatedChecks?.warningIssueCount} warnings · Simple loop:{" "}
              {evidenceReport.automatedChecks?.simpleLoopSimulationEligible ? "Yes" : "No"}
            </p>
            <p>
              <strong>Learner outcomes:</strong> {evidenceReport.learnerOutcomes?.summaryLabel}
            </p>
            <p className="hint">
              <strong>Cost summary:</strong> Known subtotal:{" "}
              {fmtMetric(evidenceReport.costSummary?.knownMeteredSubtotalInr, " INR")} · Unknown:{" "}
              {evidenceReport.costSummary?.unknownCategories?.join(", ") || "None"} ·{" "}
              {evidenceReport.costSummary?.illustrationOnly?.note}
            </p>
            <p className="hint">
              <strong>Reuse &amp; partnerships:</strong>{" "}
              {evidenceReport.reuseAndPartnerships?.crossSchoolReuseNote}{" "}
              {evidenceReport.reuseAndPartnerships?.externalPartnerships}
            </p>
          </div>
        )}
      </div>

      <div className="review-fieldset">
        <h3 className="subsection-heading">Edit History ({review.history?.length ?? 0})</h3>
        <ul className="draft-list">
          {(review.history ?? []).map((entry) => (
            <li key={entry.historyId} className="draft-detail-card">
              <p>
                <strong>Rev {entry.revision}</strong> · {entry.action} ·{" "}
                <code>{entry.actorRole}</code> · {entry.timestamp}
              </p>
              <p>{entry.summary}</p>
              <details>
                <summary>Before / after JSON snapshot</summary>
                <pre className="review-json">{JSON.stringify({ before: entry.before, after: entry.after }, null, 2)}</pre>
              </details>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
