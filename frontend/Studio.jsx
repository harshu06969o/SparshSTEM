// Local teacher authoring workspace for approved PDF uploads, page previews, cropping, and text review.
import { useRef, useState } from "react";
import {
  cropStudioPage,
  deleteStudioPdf,
  fetchStudioPage,
  uploadStudioPdf,
} from "./api.js";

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

export default function Studio({ onBackToLesson }) {
  // Token stays strictly in React session memory — never localStorage, URL, or logs.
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

  const previewImgRef = useRef(null);
  const dragStartRef = useRef(null);

  const hasToken = token.trim().length > 0;
  const cropError = validateCropValues(crop);
  const isManualCorrection = pageData !== null && editedText !== pageData.extractedText;

  async function loadPage(targetDocId, targetPage) {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    setCropResult(null);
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

    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    setPageData(null);
    setCropResult(null);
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
    setBusy(true);
    setErrorMessage("");
    try {
      await deleteStudioPdf(docMeta.docId, token.trim());
      setDocMeta(null);
      setPageData(null);
      setCropResult(null);
      setEditedText("");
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
              disabled={busy || !hasToken || !selectedFile}
            >
              {busy ? "Working..." : "Upload PDF"}
            </button>
            {docMeta && (
              <button
                type="button"
                className="btn btn-quiet"
                disabled={busy}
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
              disabled={busy || pageNumber <= 1}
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
              disabled={busy}
              onClick={() => loadPage(docMeta.docId, pageNumber)}
            >
              Load page
            </button>
            <button
              type="button"
              className="btn btn-nav"
              disabled={busy || pageNumber >= docMeta.pageCount}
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
            disabled={busy || Boolean(cropError)}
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
    </main>
  );
}
