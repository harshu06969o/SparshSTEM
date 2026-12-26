// Local teacher authoring workspace for approved PDF uploads, cropping, and strict AI drafts.
import { useRef, useState } from "react";
import {
  createReviewFromDraft,
  cropStudioPage,
  deleteStudioPdf,
  fetchStudioPage,
  fetchStudioReview,
  generateStudioDraft,
  listStudioReviews,
  seedFaultDemoReview,
  uploadStudioPdf,
} from "./api.js";
import Review from "./Review.jsx";

const NCERT_CHAPTER_URL = "https://www.ncert.nic.in/textbook/pdf/jhsc111.pdf";
const DEFAULT_CROP = { x: 0.1, y: 0.1, width: 0.5, height: 0.3 };

function clampUnit(value) {
  return Math.max(0, Math.min(1, value));
}

function roundBoxValue(value) {
  return Math.round(value * 1000) / 1000;
}

function validateCropValues(crop) {
  const { x, y, width, height } = crop;
  if (![x, y, width, height].every((v) => typeof v === "number" && Number.isFinite(v))) {
    return "Crop coordinates must be finite numbers.";
  }
  if (x < 0 || y < 0 || x > 1 || y > 1) {
    return "Origin x and y must stay between 0 and 1.";
  }
  if (width <= 0 || height <= 0) {
    return "Width and height must be greater than 0.";
  }
  if (x + width > 1.0001 || y + height > 1.0001) {
    return "Crop box must stay inside the page bounds (x + width <= 1, y + height <= 1).";
  }
  return null;
}

function normalizedPointFromPointer(event, imgElement) {
  // Measure against the rendered <img> rect directly so padding or letterboxing is excluded.
  const rect = imgElement.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  return {
    x: clampUnit((event.clientX - rect.left) / rect.width),
    y: clampUnit((event.clientY - rect.top) / rect.height),
  };
}

function draftStatusLabel(status) {
  if (status === "generating") {
    return "Generating draft (exact percentage unavailable)";
  }
  if (status === "ready_for_review") {
    return "Ready for review · Live AI draft";
  }
  if (status === "cached") {
    return "Cached · Previously generated draft";
  }
  if (status === "unsupported") {
    return "Unsupported (no circuit visible)";
  }
  if (status === "failed") {
    return "Failed — previous draft kept if available";
  }
  return "Not generated yet";
}

export default function Studio({ onBackToLesson }) {
  // Token stays strictly in React session memory — never browser storage, URL, or logs.
  const [token, setToken] = useState("");
  const [selectedFile, setSelectedFile] = useState(null);
  const [docMeta, setDocMeta] = useState(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageData, setPageData] = useState(null);
  const [printedPage, setPrintedPage] = useState("");
  const [figureRef, setFigureRef] = useState("");
  const [crop, setCrop] = useState(DEFAULT_CROP);
  const [cropResult, setCropResult] = useState(null);
  const [editedText, setEditedText] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  // Draft generation state: keeps previous draft recoverable on timeout/failure.
  const [draftStatus, setDraftStatus] = useState("idle");
  const [draftRecord, setDraftRecord] = useState(null);
  const [draftError, setDraftError] = useState("");
  const [selectedDraftPartId, setSelectedDraftPartId] = useState(null);
  const [reviewList, setReviewList] = useState([]);
  const [activeReview, setActiveReview] = useState(null);

  const previewImgRef = useRef(null);
  const dragStartRef = useRef(null);
  const draftRequestSeqRef = useRef(0);

  const hasToken = token.trim().length > 0;
  const cropError = validateCropValues(crop);
  const isManualCorrection = pageData !== null && editedText !== pageData.extractedText;
  const isGeneratingDraft = draftStatus === "generating";

  async function loadPage(targetDocId, targetPage) {
    // Invalidate any in-flight draft response from the previous page.
    draftRequestSeqRef.current += 1;
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    setCropResult(null);
    setDraftError("");
    try {
      const rendered = await fetchStudioPage(targetDocId, targetPage, token.trim());
      setPageNumber(rendered.pageNumber);
      setPageData(rendered);
      setEditedText(rendered.extractedText || "");
      setStatusMessage(`Loaded page ${rendered.pageNumber} of ${rendered.pageCount}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not render PDF page.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpload(event) {
    event.preventDefault();
    if (!hasToken) {
      setErrorMessage("Enter your local presenter Bearer token first.");
      return;
    }
    if (!selectedFile) {
      setErrorMessage("Choose an approved local PDF file first.");
      return;
    }

    draftRequestSeqRef.current += 1;
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    setPageData(null);
    setCropResult(null);
    setDraftRecord(null);
    setDraftStatus("idle");
    setDraftError("");
    setSelectedDraftPartId(null);
    try {
      const meta = await uploadStudioPdf(selectedFile, token.trim());
      setDocMeta(meta);
      setPageNumber(1);
      setStatusMessage(
        `Uploaded temporary PDF (${meta.pageCount} page(s), ${Math.round(meta.sizeBytes / 1024)} KiB).`
      );
      await loadPage(meta.docId, 1);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "PDF upload failed.");
      setBusy(false);
    }
  }

  async function handleDeleteDocument() {
    if (!docMeta || !hasToken) {
      return;
    }
    draftRequestSeqRef.current += 1;
    setBusy(true);
    setErrorMessage("");
    try {
      await deleteStudioPdf(docMeta.docId, token.trim());
      setDocMeta(null);
      setPageData(null);
      setCropResult(null);
      setEditedText("");
      setDraftRecord(null);
      setDraftStatus("idle");
      setDraftError("");
      setSelectedDraftPartId(null);
      setStatusMessage("Temporary PDF deleted from local runtime storage.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewCrop() {
    if (!docMeta || !pageData || cropError) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const box = [crop.x, crop.y, crop.width, crop.height];
      const result = await cropStudioPage(docMeta.docId, pageData.pageNumber, box, token.trim());
      setCropResult(result);
      setStatusMessage(
        `Cropped ${result.cropWidth}×${result.cropHeight} px from page ${result.pageNumber}.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Crop failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateDraft(bypassCache) {
    if (!docMeta || !pageData || cropError || !hasToken || isGeneratingDraft) {
      return;
    }
    const requestSeq = draftRequestSeqRef.current + 1;
    draftRequestSeqRef.current = requestSeq;
    setDraftStatus("generating");
    setDraftError("");

    try {
      const result = await generateStudioDraft(
        {
          docId: docMeta.docId,
          pageNumber: pageData.pageNumber,
          box: [crop.x, crop.y, crop.width, crop.height],
          nearbyContext: editedText.slice(0, 2000),
          bypassCache,
        },
        token.trim()
      );
      // Ignore stale responses if the user switched pages or triggered a newer call.
      if (draftRequestSeqRef.current !== requestSeq) {
        return;
      }
      setDraftRecord(result);
      setSelectedDraftPartId(result.draft?.parts?.[0]?.id ?? null);
      setDraftStatus(result.status);
    } catch (err) {
      if (draftRequestSeqRef.current !== requestSeq) {
        return;
      }
      // Keep any previous draftRecord intact for recovery after timeout or error.
      setDraftError(err instanceof Error ? err.message : "Draft generation failed.");
      setDraftStatus("failed");
    }
  }

  function handlePointerDown(event) {
    if (!previewImgRef.current) {
      return;
    }
    const point = normalizedPointFromPointer(event, previewImgRef.current);
    if (!point) {
      return;
    }
    dragStartRef.current = point;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setCrop({ x: roundBoxValue(point.x), y: roundBoxValue(point.y), width: 0.01, height: 0.01 });
  }

  function handlePointerMove(event) {
    if (!dragStartRef.current || !previewImgRef.current) {
      return;
    }
    const current = normalizedPointFromPointer(event, previewImgRef.current);
    if (!current) {
      return;
    }
    const start = dragStartRef.current;
    const x = Math.min(start.x, current.x);
    const y = Math.min(start.y, current.y);
    const width = Math.max(0.01, Math.abs(current.x - start.x));
    const height = Math.max(0.01, Math.abs(current.y - start.y));
    setCrop({
      x: roundBoxValue(x),
      y: roundBoxValue(y),
      width: roundBoxValue(Math.min(width, 1 - x)),
      height: roundBoxValue(Math.min(height, 1 - y)),
    });
  }

  function handlePointerUp() {
    dragStartRef.current = null;
  }

  function handleNumericCrop(field, rawValue) {
    const num = Number(rawValue);
    setCrop((prev) => ({ ...prev, [field]: Number.isFinite(num) ? num : 0 }));
  }

  async function handleRefreshReviews() {
    if (!hasToken) {
      setErrorMessage("Enter your local presenter Bearer token first.");
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const items = await listStudioReviews(token.trim());
      setReviewList(items);
      setStatusMessage(`Loaded ${items.length} saved review draft(s) from SQLite.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not load review list.");
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenFaultDemo() {
    if (!hasToken) {
      setErrorMessage("Enter your local presenter Bearer token first.");
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const seeded = await seedFaultDemoReview(token.trim());
      setActiveReview(seeded);
      setStatusMessage("Opened synthetic fault-demo fixture (simulated_test_data).");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not seed fault demo.");
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenSavedReview(draftId) {
    if (!hasToken) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const detail = await fetchStudioReview(draftId, token.trim());
      setActiveReview(detail);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not load review.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSendDraftToReview() {
    if (!draftRecord || !hasToken) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const saved = await createReviewFromDraft(
        {
          draftId: `draft_${draftRecord.draftId}`,
          provenance: draftRecord.provenance,
          source: {
            sourceDocId: draftRecord.sourceDocId,
            sourcePage: draftRecord.sourcePage,
            printedPage,
            figureRef,
            edition: draftRecord.edition,
            modelTag: draftRecord.modelTag,
            cropHashSha256: draftRecord.cropHashSha256,
            allowedEvidenceRefs: draftRecord.evidenceRefsAllowed,
            cropImageBase64: draftRecord.cropImageBase64,
          },
          content: draftRecord.draft,
          actorRole: "content_author",
          summary: "Sent unreviewed AI draft to SQLite review queue.",
        },
        token.trim()
      );
      setActiveReview(saved);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not save draft for review.");
    } finally {
      setBusy(false);
    }
  }

  const draftParts = draftRecord?.draft?.parts ?? [];
  const draftConnections = draftRecord?.draft?.connections ?? [];
  const unresolvedItems = draftRecord?.draft?.unresolvedItems ?? [];
  const activeDraftPart =
    draftParts.find((part) => part.id === selectedDraftPartId) ?? null;

  return (
    <main id="main-content" tabIndex={-1} className="study-main studio-main">
      <div className="studio-top-row">
        <h1 className="lesson-title">शिक्षक स्टूडियो · Teacher Studio</h1>
        <button type="button" className="btn btn-quiet" onClick={onBackToLesson}>
          पाठ दृश्य पर लौटें / Back to lesson
        </button>
      </div>

      <section className="card warning-card" role="note">
        <h2 className="section-heading">स्थानीय प्रस्तुतकर्ता सुरक्षा सूचना</h2>
        <p className="warning-text">
          यह कार्यक्षेत्र डिफ़ॉल्ट रूप से बंद रहता है और केवल प्रस्तुतकर्ता के विश्वसनीय
          कंप्यूटर (<code lang="en">127.0.0.1</code>) पर{" "}
          <code lang="en">STUDIO_ENABLED=1</code> और मज़बूत{" "}
          <code lang="en">STUDIO_TOKEN</code> से खुलता है।
          यह स्थानीय टोकन पूर्ण स्कूल प्रमाणीकरण नहीं है।
        </p>
        <p className="warning-text">
          NCERT PDF को पुनः वितरित नहीं किया जाता। कृपया आधिकारिक अध्याय स्थानीय रूप से खोलें:{" "}
          <a href={NCERT_CHAPTER_URL} target="_blank" rel="noopener noreferrer">
            jhsc111.pdf (NCERT)
          </a>
        </p>
      </section>

      <section className="card studio-section">
        <h2 className="section-heading">1. Session Bearer Token & PDF Upload</h2>
        <label htmlFor="studio-token-input" className="studio-label">
          Local presenter token (kept in session memory only)
        </label>
        <div className="studio-inline-row">
          <input
            id="studio-token-input"
            type="password"
            autoComplete="off"
            className="studio-input"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder="Paste local STUDIO_TOKEN"
          />
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => setToken("")}
            disabled={!hasToken}
          >
            Clear token
          </button>
        </div>

        <form className="studio-upload-form" onSubmit={handleUpload}>
          <label htmlFor="studio-pdf-file" className="studio-label">
            Select approved PDF (max 15 MiB, max 40 pages)
          </label>
          <input
            id="studio-pdf-file"
            type="file"
            accept="application/pdf,.pdf"
            className="studio-input"
            onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)}
          />
          <div className="studio-inline-row">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || isGeneratingDraft || !hasToken || !selectedFile}
            >
              {busy ? "Working..." : "Upload PDF"}
            </button>
            {docMeta && (
              <button
                type="button"
                className="btn btn-quiet"
                disabled={busy || isGeneratingDraft}
                onClick={handleDeleteDocument}
              >
                Delete temporary PDF
              </button>
            )}
          </div>
        </form>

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
      </section>

      {docMeta && (
        <section className="card studio-section">
          <h2 className="section-heading">2. Page Selector & Metadata</h2>
          <p className="hint">
            Temporary ID: <code>{docMeta.docId.slice(0, 8)}…</code> · {docMeta.pageCount} pages
          </p>
          <div className="studio-inline-row">
            <button
              type="button"
              className="btn btn-nav"
              disabled={busy || isGeneratingDraft || pageNumber <= 1}
              onClick={() => loadPage(docMeta.docId, pageNumber - 1)}
            >
              Previous page
            </button>
            <label htmlFor="studio-page-num" className="studio-label-inline">
              Page
            </label>
            <input
              id="studio-page-num"
              type="number"
              min={1}
              max={docMeta.pageCount}
              className="studio-num-input"
              value={pageNumber}
              onChange={(event) => setPageNumber(Number(event.target.value) || 1)}
            />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || isGeneratingDraft}
              onClick={() => loadPage(docMeta.docId, pageNumber)}
            >
              Load page
            </button>
            <button
              type="button"
              className="btn btn-nav"
              disabled={busy || isGeneratingDraft || pageNumber >= docMeta.pageCount}
              onClick={() => loadPage(docMeta.docId, pageNumber + 1)}
            >
              Next page
            </button>
          </div>

          <div className="studio-meta-grid">
            <div>
              <label htmlFor="studio-printed-page" className="studio-label">
                Printed page (optional)
              </label>
              <input
                id="studio-printed-page"
                type="text"
                className="studio-input"
                value={printedPage}
                onChange={(event) => setPrintedPage(event.target.value)}
                placeholder="e.g. 196"
              />
            </div>
            <div>
              <label htmlFor="studio-figure-ref" className="studio-label">
                Figure reference (optional)
              </label>
              <input
                id="studio-figure-ref"
                type="text"
                className="studio-input"
                value={figureRef}
                onChange={(event) => setFigureRef(event.target.value)}
                placeholder="e.g. 11.1"
              />
            </div>
          </div>
          <p className="hint">
            उपयोग करने से पहले वास्तविक पृष्ठ पर चित्र संख्या आँखों से अवश्य जाँचें।
            (Verify actual figure numbers visually before using them.)
          </p>
        </section>
      )}

      {pageData && (
        <section className="card studio-section">
          <h2 className="section-heading">3. Preview & Crop (Normalized 0–1)</h2>
          <p className="hint">
            Page {pageData.pageNumber} · {pageData.widthPx}×{pageData.heightPx} px · Rotation{" "}
            {pageData.rotation}°
          </p>

          {/* Tight wrapper around the <img> excludes outer padding/letterboxing from crop math. */}
          <div
            className="studio-preview-wrap"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            <img
              ref={previewImgRef}
              className="studio-preview-img"
              src={`data:image/png;base64,${pageData.imageBase64}`}
              alt={`Rendered PDF page ${pageData.pageNumber}`}
              draggable={false}
            />
            {!cropError && (
              <div
                className="studio-crop-overlay"
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.width * 100}%`,
                  height: `${crop.height * 100}%`,
                }}
              />
            )}
          </div>

          <div className="studio-crop-grid">
            {["x", "y", "width", "height"].map((field) => (
              <div key={field}>
                <label htmlFor={`crop-${field}`} className="studio-label">
                  {field}
                </label>
                <input
                  id={`crop-${field}`}
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  className="studio-num-input studio-num-full"
                  value={crop[field]}
                  onChange={(event) => handleNumericCrop(field, event.target.value)}
                />
              </div>
            ))}
          </div>

          {cropError && (
            <p className="audio-warning-line" role="alert">
              {cropError}
            </p>
          )}

          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || isGeneratingDraft || Boolean(cropError)}
            onClick={handlePreviewCrop}
          >
            Preview crop
          </button>

          {cropResult && (
            <div className="studio-crop-result">
              <p className="hint">
                Crop preview: {cropResult.cropWidth}×{cropResult.cropHeight} px
                {figureRef ? ` · Figure ${figureRef}` : ""}
                {printedPage ? ` · Printed page ${printedPage}` : ""}
              </p>
              <img
                className="studio-crop-img"
                src={`data:image/png;base64,${cropResult.imageBase64}`}
                alt={`Cropped region from PDF page ${cropResult.pageNumber}`}
              />
            </div>
          )}
        </section>
      )}

      {pageData && (
        <section className="card studio-section">
          <div className="studio-top-row">
            <h2 className="section-heading">4. Nearby Extracted Text Review</h2>
            <span className="provenance-badge">
              {isManualCorrection
                ? "शिक्षक द्वारा मैनुअल सुधार / Manual correction"
                : "कच्चा PDF पाठ / Raw PDF text"}
            </span>
          </div>

          <p
            className={
              pageData.textQuality === "text_present"
                ? "audio-source-line"
                : "audio-warning-line"
            }
          >
            {pageData.textQuality === "text_present"
              ? "Selectable text extracted — verify before using."
              : pageData.textWarning || "Text extraction needs manual review."}
          </p>

          <label htmlFor="studio-text-editor" className="studio-label">
            Editable text before inference
          </label>
          <textarea
            id="studio-text-editor"
            rows={7}
            className="studio-textarea"
            lang="hi"
            value={editedText}
            onChange={(event) => setEditedText(event.target.value)}
          />
          {isManualCorrection && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => setEditedText(pageData.extractedText)}
            >
              Reset to raw PDF text
            </button>
          )}
        </section>
      )}

      {pageData && (
        <section className="card studio-section">
          <div className="studio-top-row">
            <h2 className="section-heading">5. Generate Local AI Draft (Unreviewed)</h2>
            <span className="provenance-badge">{draftStatusLabel(draftStatus)}</span>
          </div>

          <p className="hint">
            Sends only the rendered crop, page ID, and bounded nearby Hindi text to loopback
            Ollama. Never auto-approves facts or fills missing items from sample.json.
          </p>

          <div className="studio-inline-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || isGeneratingDraft || Boolean(cropError) || !hasToken}
              onClick={() => handleGenerateDraft(false)}
            >
              {isGeneratingDraft ? "Generating..." : "Generate draft"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || isGeneratingDraft || Boolean(cropError) || !hasToken}
              onClick={() => handleGenerateDraft(true)}
            >
              Generate again
            </button>
          </div>

          {isGeneratingDraft && (
            <p className="audio-active-line" role="status" aria-live="polite">
              Waiting for local Ollama model… Please stay on this page. Exact percentage is not available.
            </p>
          )}

          {draftStatus === "failed" && draftError && (
            <div className="error-card studio-alert" role="alert">
              <p>{draftError}</p>
              {draftRecord && (
                <p className="hint">
                  The previous draft below is still available for recovery.
                </p>
              )}
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || isGeneratingDraft}
                onClick={() => handleGenerateDraft(false)}
              >
                Retry
              </button>
            </div>
          )}

          {draftRecord && (
            <div className="studio-draft-view">
              <p className="hint">
                Model: <code>{draftRecord.modelTag}</code> · Time:{" "}
                {draftRecord.elapsedSeconds}s · Page {draftRecord.sourcePage} · Edition:{" "}
                <code>{draftRecord.edition}</code> · Crop SHA-256:{" "}
                <code>{draftRecord.cropHashSha256.slice(0, 12)}…</code>
                {draftRecord.repairAttempted ? " · 1 structure repair used" : ""}
              </p>
              <p className="hint">
                Allowed evidence refs: {draftRecord.evidenceRefsAllowed.join(", ")}
              </p>

              {draftRecord.status === "unsupported" ? (
                <p className="audio-warning-line">
                  No circuit was detected in this crop — the model did not guess components.
                </p>
              ) : null}

              <div className="draft-overview">
                <h3 className="subsection-heading">Hindi overview (draft)</h3>
                <p lang="hi">{draftRecord.draft.overviewHi}</p>
              </div>

              {draftRecord.cropImageBase64 && (
                <div className="draft-overlay-wrap">
                  <img
                    className="studio-crop-img"
                    src={`data:image/png;base64,${draftRecord.cropImageBase64}`}
                    alt={`Draft crop preview for page ${draftRecord.sourcePage}`}
                  />
                  {draftParts.map((part) => {
                    const [x, y, w, h] = part.box;
                    const isSelected = part.id === selectedDraftPartId;
                    return (
                      <button
                        key={part.id}
                        type="button"
                        className={
                          isSelected
                            ? "draft-box-btn draft-box-btn-active"
                            : "draft-box-btn"
                        }
                        style={{
                          left: `${x * 100}%`,
                          top: `${y * 100}%`,
                          width: `${w * 100}%`,
                          height: `${h * 100}%`,
                        }}
                        aria-pressed={isSelected}
                        aria-label={`${part.nameHi} (${part.nameEn})`}
                        onClick={() => setSelectedDraftPartId(part.id)}
                      >
                        <span className="draft-box-tag">{part.id}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {draftParts.length > 0 && (
                <div>
                  <h3 className="subsection-heading">Draft parts (select to inspect)</h3>
                  <ul className="draft-list">
                    {draftParts.map((part) => {
                      const isSelected = part.id === selectedDraftPartId;
                      return (
                        <li key={part.id}>
                          <button
                            type="button"
                            className={
                              isSelected ? "picker-btn picker-btn-active" : "picker-btn"
                            }
                            aria-pressed={isSelected}
                            onClick={() => setSelectedDraftPartId(part.id)}
                          >
                            <span lang="hi">{part.nameHi}</span>
                            <span className="hint">
                              ({part.nameEn} · {part.kind})
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {activeDraftPart && (
                <div className="draft-detail-card">
                  <h3 className="subsection-heading" lang="hi">
                    {activeDraftPart.nameHi} ({activeDraftPart.nameEn})
                  </h3>
                  <p>
                    <strong>Observed:</strong> {activeDraftPart.observedAppearance}
                  </p>
                  <p lang="hi">
                    <strong>Inferred function:</strong> {activeDraftPart.inferredPurposeHi}
                  </p>
                  <p className="hint">
                    Evidence: {activeDraftPart.evidenceRefs.join(", ")} · Box:{" "}
                    {activeDraftPart.box.join(", ")}
                  </p>
                </div>
              )}

              {draftConnections.length > 0 && (
                <div>
                  <h3 className="subsection-heading">Connections & evidence</h3>
                  <ul className="draft-list">
                    {draftConnections.map((conn) => (
                      <li key={conn.id} className="draft-detail-card">
                        <p>
                          <code>{conn.fromId}</code> ↔ <code>{conn.toId}</code> ·{" "}
                          <strong>{conn.certainty}</strong>
                        </p>
                        <p lang="hi">{conn.descriptionHi}</p>
                        <p className="hint">Evidence: {conn.evidenceRefs.join(", ")}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <h3 className="subsection-heading">Unresolved items</h3>
                {unresolvedItems.length === 0 ? (
                  <p className="hint">None reported by model (human review still required).</p>
                ) : (
                  <ul className="links-list">
                    {unresolvedItems.map((item, idx) => (
                      <li key={`${idx}-${item}`}>{item}</li>
                    ))}
                  </ul>
                )}
              </div>

              {draftRecord.graphErrors?.length > 0 && (
                <p className="audio-warning-line">
                  Graph checks flagged: {draftRecord.graphErrors.join(" | ")}
                </p>
              )}

              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !hasToken}
                onClick={handleSendDraftToReview}
              >
                Open draft in Human Review
              </button>
            </div>
          )}
        </section>
      )}

      <section className="card studio-section">
        <div className="studio-top-row">
          <h2 className="section-heading">6. Human Review Queue (SQLite)</h2>
          <div className="studio-inline-row">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || !hasToken}
              onClick={handleRefreshReviews}
            >
              Load saved reviews
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={busy || !hasToken}
              onClick={handleOpenFaultDemo}
            >
              Open fault demo (wrong link)
            </button>
          </div>
        </div>
        <p className="hint">
          Fault demo is clearly labelled <code>simulated_test_data</code> and kept separate from
          <code>sample.json</code> and live drafts.
        </p>
        {reviewList.length > 0 && (
          <ul className="draft-list">
            {reviewList.map((item) => (
              <li key={item.draftId} className="draft-detail-card studio-inline-row">
                <div>
                  <p>
                    <code>{item.draftId}</code> · Rev {item.revision} ·{" "}
                    <strong>{item.status}</strong> ({item.provenance})
                  </p>
                  <p className="hint">
                    Parts: {item.partCount} · Unresolved: {item.unresolvedCount}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => handleOpenSavedReview(item.draftId)}
                >
                  Open review
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {activeReview && (
        <Review
          initialReview={activeReview}
          token={token}
          onBack={() => setActiveReview(null)}
          onReviewUpdated={(updated) => {
            setActiveReview(updated);
            setReviewList((prev) =>
              prev.some((r) => r.draftId === updated.draftId)
                ? prev.map((r) =>
                    r.draftId === updated.draftId
                      ? {
                          ...r,
                          revision: updated.revision,
                          status: updated.status,
                          provenance: updated.provenance,
                          partCount: updated.content.parts.length,
                          unresolvedCount: updated.content.unresolvedItems.length,
                        }
                      : r
                  )
                : prev
            );
          }}
        />
      )}
    </main>
  );
}
