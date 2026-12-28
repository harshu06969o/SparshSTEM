// Local teacher authoring workspace for approved PDF uploads, cropping, and strict AI drafts.
import { useRef, useState } from "react";
import {
  addChapterRegion,
  createChapterJob,
  createReviewFromDraft,
  cropStudioPage,
  deleteStudioPdf,
  discoverChapterPage,
  fetchPackList,
  fetchStudioPage,
  fetchStudioReview,
  generateStudioDraft,
  listChapterJobs,
  listStudioReviews,
  processNextChapterItem,
  publishChapterPack,
  retryChapterRegion,
  runStudioOcr,
  seedFaultDemoReview,
  updateChapterLedger,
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

function draftStatusLabel(status, record) {
  if (status === "generating") {
    return "Generating draft (exact percentage unavailable)";
  }
  if (status === "failed") {
    return "Failed — previous draft kept if available";
  }
  const origTime = record?.generatedAt ? ` · ${record.generatedAt}` : "";
  if (status === "cached" || record?.cacheHit) {
    return `Previously generated${origTime} · Previously generated draft`;
  }
  if (status === "unsupported") {
    return `Live generation${origTime} · Unsupported (no circuit visible)`;
  }
  if (status === "ready_for_review") {
    return `Live generation${origTime} · Ready for review`;
  }
  return "Not generated yet";
}

function buildSafeJudgeExcerpt(draftRecord, isManualCorrection, activeReview, extractionMethod) {
  if (!draftRecord) {
    return null;
  }
  const parts = draftRecord.draft?.parts ?? [];
  const connections = draftRecord.draft?.connections ?? [];
  const unresolved = draftRecord.draft?.unresolvedItems ?? [];
  const graphErrors = draftRecord.graphErrors ?? [];
  // Keep excerpt strictly free of credentials, tokens, doc IDs, filenames, and file paths.
  return {
    origin: draftRecord.cacheHit ? "Previously generated" : "Live generation",
    provenance: draftRecord.provenance,
    originalGeneratedAt: draftRecord.generatedAt || "unknown",
    elapsedSeconds: draftRecord.elapsedSeconds,
    modelTag: draftRecord.modelTag,
    modelDigestSource: draftRecord.modelDigestSource ?? "tag_only",
    language: draftRecord.language ?? "hi",
    promptVersion: draftRecord.promptVersion ?? "studio-draft-v1",
    schemaVersion: draftRecord.schemaVersion ?? "draft-1.0",
    edition: draftRecord.edition,
    sourcePage: draftRecord.sourcePage,
    cropBoxNormalized: draftRecord.cropBox ?? [],
    cropPixels:
      draftRecord.cropWidth && draftRecord.cropHeight
        ? [draftRecord.cropWidth, draftRecord.cropHeight]
        : null,
    repairAttempted: Boolean(draftRecord.repairAttempted),
    counts: {
      detectedParts: parts.length,
      proposedConnections: connections.length,
      unresolvedItems: unresolved.length,
      validationIssues: graphErrors.length,
      cacheEntriesStored: draftRecord.cacheEntryCount ?? null,
    },
    teacherChanges: {
      extractionMethod,
      manualContextEdited: Boolean(isManualCorrection),
      reviewRevision: activeReview?.revision ?? null,
      reviewHistoryEntries: activeReview?.history?.length ?? 0,
    },
    detectedParts: parts.map((p) => ({ id: p.id, kind: p.kind, nameHi: p.nameHi, box: p.box })),
    proposedConnections: connections.map((c) => ({
      id: c.id,
      fromId: c.fromId,
      toId: c.toId,
      certainty: c.certainty,
    })),
    validationIssues: graphErrors,
  };
}

export default function Studio({ onBackToLesson, onOpenReleasedLesson }) {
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
  const [extractionMethod, setExtractionMethod] = useState("native_pdf");
  const [ocrResult, setOcrResult] = useState(null);
  const [ocrBusy, setOcrBusy] = useState(false);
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

  const [chapterJobs, setChapterJobs] = useState([]);
  const [activeChapter, setActiveChapter] = useState(null);
  const [chapTitleHi, setChapTitleHi] = useState("अध्याय 11: विद्युत (चयनित गतिविधियाँ)");
  const [chapTitleEn, setChapTitleEn] = useState("Chapter 11: Vidyut (Selected activities)");
  const [chapTotalPages, setChapTotalPages] = useState(2);
  const [chapExpectedCount, setChapExpectedCount] = useState(3);
  const [chapCandidates, setChapCandidates] = useState([]);
  const [chapReviewMinutes, setChapReviewMinutes] = useState(0);
  const [chapMissingNote, setChapMissingNote] = useState("");
  const [chapOverviewHi, setChapOverviewHi] = useState("");
  const [chapApproveChecked, setChapApproveChecked] = useState(false);

  const previewImgRef = useRef(null);
  const dragStartRef = useRef(null);
  const draftRequestSeqRef = useRef(0);

  const hasToken = token.trim().length > 0;
  const cropError = validateCropValues(crop);
  const isManualCorrection = pageData !== null && editedText !== pageData.extractedText;
  const isGeneratingDraft = draftStatus === "generating";

  async function handleRefreshChapters() {
    if (!hasToken) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const jobs = await listChapterJobs(token.trim());
      setChapterJobs(jobs);
      if (activeChapter) {
        const match = jobs.find((j) => j.jobId === activeChapter.jobId);
        if (match) {
          setActiveChapter(match);
        }
      }
      setStatusMessage(`Loaded ${jobs.length} chapter index job(s) from SQLite.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not load chapter jobs.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateChapter() {
    if (!hasToken) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const created = await createChapterJob(
        {
          docId: docMeta?.docId || "manual_chapter_index",
          titleHi: chapTitleHi.trim() || "अध्याय 11: विद्युत",
          titleEn: chapTitleEn.trim() || "Chapter 11: Vidyut",
          totalPages: Number(docMeta?.pageCount || chapTotalPages) || 1,
          educatorExpectedElements: Number(chapExpectedCount) || 0,
        },
        token.trim()
      );
      setActiveChapter(created);
      setChapterJobs((prev) => [created, ...prev]);
      setChapReviewMinutes(created.reviewMinutes || 0);
      setChapExpectedCount(created.educatorExpectedElements || 0);
      setStatusMessage(`Created chapter job ${created.jobId} (resumable in SQLite).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not create chapter job.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDiscoverCandidates() {
    if (!activeChapter || !hasToken) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const res = await discoverChapterPage(
        activeChapter.jobId,
        { pageNumber: Number(pageNumber) || 1, extractedText: editedText || "" },
        token.trim()
      );
      setChapCandidates(res.candidates || []);
      setActiveChapter(res.job);
      setStatusMessage(`Found ${(res.candidates || []).length} candidate region(s) on page ${pageNumber}. Confirm before queuing.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Candidate discovery failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleQueueCandidate(cand, order) {
    if (!activeChapter || !hasToken) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const updated = await addChapterRegion(
        activeChapter.jobId,
        {
          pageNumber: cand.pageNumber,
          kind: cand.kind,
          titleHi: cand.titleHi,
          box: cand.box,
          readingOrder: order,
          extractedHint: cand.extractedHint || "",
        },
        token.trim()
      );
      setActiveChapter(updated);
      setStatusMessage(`Queued ${cand.kind} region on page ${cand.pageNumber} (order ${order}).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not queue region.");
    } finally {
      setBusy(false);
    }
  }

  async function handleProcessNextChapter() {
    if (!activeChapter || !hasToken) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const res = await processNextChapterItem(activeChapter.jobId, token.trim());
      setActiveChapter(res.job);
      setStatusMessage(
        res.processed
          ? `Processed ${res.processed.regionId} (${res.processed.status}${res.reused ? ", reused reviewed item" : ""}).`
          : "No queued items remaining."
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Process next failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryChapterRegion(regionId) {
    if (!activeChapter || !hasToken) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const updated = await retryChapterRegion(activeChapter.jobId, regionId, token.trim());
      setActiveChapter(updated);
      setStatusMessage(`Re-queued failed region ${regionId}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Retry failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveChapterLedger() {
    if (!activeChapter || !hasToken) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const notes = chapMissingNote
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await updateChapterLedger(
        activeChapter.jobId,
        {
          educatorExpectedElements: Number(chapExpectedCount) || 0,
          reviewMinutes: Number(chapReviewMinutes) || 0,
          missingNotes: notes.length > 0 ? notes : activeChapter.missingNotes || [],
        },
        token.trim()
      );
      setActiveChapter(updated);
      setChapMissingNote("");
      setStatusMessage("Updated educator-defined coverage ledger.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not update ledger.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishChapter() {
    if (!activeChapter || !hasToken) {
      return;
    }
    setBusy(true);
    setErrorMessage("");
    try {
      const res = await publishChapterPack(
        activeChapter.jobId,
        {
          overviewHi: chapOverviewHi.trim() || `${activeChapter.titleHi} — ${activeChapter.coverage.scopeLabelHi}`,
          approvalConfirmed: chapApproveChecked,
          actorRole: "teacher_reviewer",
        },
        token.trim()
      );
      setActiveChapter(res.job);
      setChapApproveChecked(false);
      setStatusMessage(
        `Published chapter pack ${res.packId} v${res.version} (${res.coverage.packageBytes} B, ${res.coverage.scopeLabelEn}).`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Chapter publish blocked.");
    } finally {
      setBusy(false);
    }
  }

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
      setExtractionMethod("native_pdf");
      setOcrResult(null);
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
      setExtractionMethod("native_pdf");
      setOcrResult(null);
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

  async function handleImproveExtraction() {
    if (!docMeta || !pageData || !hasToken || ocrBusy) {
      return;
    }
    setOcrBusy(true);
    setErrorMessage("");
    try {
      const result = await runStudioOcr(docMeta.docId, pageData.pageNumber, token.trim());
      setOcrResult(result);
      if (result.status === "ok") {
        setStatusMessage(
          `Optional Marker + Surya extraction completed in ${result.elapsedSeconds}s (${result.blocks.length} block(s)). Compare side by side before choosing.`
        );
      } else {
        setStatusMessage(
          result.message ||
            "Optional OCR is unavailable. Use confirmed manual transcription; original crop is still sent to vision."
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Optional OCR request failed.");
    } finally {
      setOcrBusy(false);
    }
  }

  function handleKeepNativeText() {
    if (!pageData) {
      return;
    }
    setEditedText(pageData.extractedText);
    setExtractionMethod("native_pdf");
    setStatusMessage("Kept native PDF text (extractionMethod: native_pdf).");
  }

  function handleUseOcrText() {
    if (!ocrResult || ocrResult.status !== "ok") {
      return;
    }
    setEditedText(ocrResult.combinedText);
    setExtractionMethod("marker_surya_local");
    setStatusMessage(
      "Selected Marker + Surya OCR text (extractionMethod: marker_surya_local). Verify decimals, powers, Ω, and Hindi labels."
    );
  }

  function handleConfirmManualTranscription() {
    setExtractionMethod("manual_transcription");
    setStatusMessage(
      "Confirmed manual transcription (extractionMethod: manual_transcription). Original crop will still be sent to local vision."
    );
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
            extractionMethod,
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
  const linkedReview =
    activeReview && draftRecord && activeReview.draftId === `draft_${draftRecord.draftId}`
      ? activeReview
      : null;
  const judgeExcerpt = buildSafeJudgeExcerpt(
    draftRecord,
    isManualCorrection,
    linkedReview,
    extractionMethod
  );

  async function handleOpenReleasedFallback() {
    setBusy(true);
    setErrorMessage("");
    try {
      const packs = await fetchPackList();
      if (!Array.isArray(packs) || packs.length === 0) {
        setErrorMessage("No previously released lesson is currently available.");
        return;
      }
      // Prefer a human-reviewed pack when present; otherwise open original_demo honestly.
      const reviewed = packs.find((item) => !item.isOriginalDemo && item.provenance === "reviewed_pack");
      const target = reviewed ?? packs[0];
      onOpenReleasedLesson?.(target.id);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not load previously released lesson list."
      );
    } finally {
      setBusy(false);
    }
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

          <p className="hint">
            Active extraction method for this region: <code>{extractionMethod}</code>
          </p>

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

          <div className="studio-inline-row">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || ocrBusy || isGeneratingDraft || !hasToken}
              onClick={handleImproveExtraction}
            >
              {ocrBusy ? "Running optional OCR..." : "Improve extraction"}
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={busy || ocrBusy}
              onClick={handleConfirmManualTranscription}
            >
              Confirm manual transcription
            </button>
          </div>
          <p className="hint">
            Optional Marker + Surya runs locally only if installed in <code>backend/.venv-ocr</code>.
            When unavailable, confirm manual transcription below — the original crop image is still
            sent to local vision.
          </p>

          {ocrResult && (
            <div className="ocr-compare-grid">
              <div className="draft-detail-card">
                <h3 className="subsection-heading">Original native PDF text (<code>native_pdf</code>)</h3>
                <pre className="review-json" lang="hi">
                  {pageData.extractedText || "(empty)"}
                </pre>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={handleKeepNativeText}
                >
                  Keep native PDF text
                </button>
              </div>
              <div className="draft-detail-card">
                <h3 className="subsection-heading">
                  Optional Marker + Surya OCR (<code>{ocrResult.status}</code>)
                </h3>
                {ocrResult.status === "ok" ? (
                  <>
                    <p className="hint">
                      {ocrResult.blocks.length} layout block(s) · {ocrResult.elapsedSeconds}s ·
                      page {ocrResult.pageNumber}
                    </p>
                    <pre className="review-json" lang="hi">
                      {ocrResult.combinedText || "(empty)"}
                    </pre>
                    {ocrResult.flags?.length > 0 && (
                      <ul className="links-list">
                        {ocrResult.flags.map((flag, idx) => (
                          <li key={`${flag.code}-${idx}`} className="audio-warning-line">
                            [{flag.severity}] {flag.message}
                            {flag.sample ? ` (${flag.sample})` : ""}
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="hint">{ocrResult.heuristicNote}</p>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={handleUseOcrText}
                    >
                      Use OCR text
                    </button>
                  </>
                ) : (
                  <p className="audio-warning-line">
                    {ocrResult.message ||
                      "Marker + Surya OCR is unavailable. Keep native text or confirm manual transcription."}
                  </p>
                )}
              </div>
            </div>
          )}

          <label htmlFor="studio-text-editor" className="studio-label">
            Editable text before inference
          </label>
          <textarea
            id="studio-text-editor"
            rows={7}
            className="studio-textarea"
            lang="hi"
            value={editedText}
            onChange={(event) => {
              setEditedText(event.target.value);
              if (extractionMethod === "native_pdf" && event.target.value !== pageData.extractedText) {
                setExtractionMethod("manual_transcription");
              }
            }}
          />
          {isManualCorrection && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={handleKeepNativeText}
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
            <span className="provenance-badge">{draftStatusLabel(draftStatus, draftRecord)}</span>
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
              <div className="studio-inline-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || isGeneratingDraft}
                  onClick={() => handleGenerateDraft(false)}
                >
                  Retry
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={handleOpenReleasedFallback}
                >
                  Open previously released lesson
                </button>
              </div>
            </div>
          )}

          {draftRecord && (
            <div className="studio-draft-view">
              <p className="hint">
                Status: <strong>{draftRecord.cacheHit ? "Previously generated" : "Live generation"}</strong>
                {draftRecord.generatedAt ? ` (${draftRecord.generatedAt})` : ""} · Model:{" "}
                <code>{draftRecord.modelTag}</code> ({draftRecord.modelDigestSource ?? "tag_only"}) ·
                Elapsed: {draftRecord.elapsedSeconds}s · Page {draftRecord.sourcePage} · Edition:{" "}
                <code>{draftRecord.edition}</code> · Prompt:{" "}
                <code>{draftRecord.promptVersion ?? "studio-draft-v1"}</code> · Schema:{" "}
                <code>{draftRecord.schemaVersion ?? "draft-1.0"}</code> · Crop SHA-256:{" "}
                <code>{draftRecord.cropHashSha256.slice(0, 12)}…</code>
                {draftRecord.repairAttempted ? " · 1 structure repair used" : ""}
              </p>
              <p className="hint">
                Allowed evidence refs: {draftRecord.evidenceRefsAllowed.join(", ")}
              </p>

              {judgeExcerpt && (
                <details className="judge-disclosure">
                  <summary>Details for judges (safe structured excerpt)</summary>
                  <div className="judge-grid">
                    <p>
                      <strong>Source page & crop:</strong> Page {judgeExcerpt.sourcePage}, box{" "}
                      <code>{JSON.stringify(judgeExcerpt.cropBoxNormalized)}</code>
                      {judgeExcerpt.cropPixels
                        ? ` (${judgeExcerpt.cropPixels[0]}×${judgeExcerpt.cropPixels[1]} px)`
                        : ""}
                    </p>
                    <p>
                      <strong>Processing time:</strong> {judgeExcerpt.elapsedSeconds}s ·{" "}
                      <strong>Origin:</strong> {judgeExcerpt.origin} ({judgeExcerpt.originalGeneratedAt})
                    </p>
                    <p>
                      <strong>Counts:</strong> {judgeExcerpt.counts.detectedParts} part(s),{" "}
                      {judgeExcerpt.counts.proposedConnections} connection(s),{" "}
                      {judgeExcerpt.counts.unresolvedItems} unresolved,{" "}
                      {judgeExcerpt.counts.validationIssues} validation issue(s)
                      {judgeExcerpt.counts.cacheEntriesStored !== null
                        ? `, ${judgeExcerpt.counts.cacheEntriesStored} cached entry(s)`
                        : ""}
                    </p>
                    <p>
                      <strong>Teacher changes:</strong> Context edited:{" "}
                      {judgeExcerpt.teacherChanges.manualContextEdited ? "Yes" : "No"} · Review
                      edits:{" "}
                      {judgeExcerpt.teacherChanges.reviewRevision
                        ? `rev ${judgeExcerpt.teacherChanges.reviewRevision} (${judgeExcerpt.teacherChanges.reviewHistoryEntries} log entries)`
                        : "Not yet sent to review"}
                    </p>
                  </div>
                  <p className="hint">
                    Safe structured excerpt (contains no credentials, tokens, doc IDs, filenames, or paths):
                  </p>
                  <pre className="review-json">{JSON.stringify(judgeExcerpt, null, 2)}</pre>
                </details>
              )}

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

      <section id="chapter-index-section" className="card studio-section">
        <div className="studio-top-row">
          <h2 className="section-heading">7. Chapter Index &amp; Coverage Ledger</h2>
          <button
            type="button"
            className="btn btn-quiet"
            disabled={busy || !hasToken}
            onClick={handleRefreshChapters}
          >
            Load chapter jobs
          </button>
        </div>
        <p className="hint">
          Extends the same SQLite database and immutable pack registry with an explicit sequential
          queue (one heavy job at a time — no background queue system). Coverage denominators are
          always educator-defined, never model guesses alone.
        </p>

        <div className="studio-meta-grid">
          <label className="studio-label">
            Chapter title (Hindi)
            <input
              className="studio-input studio-num-full"
              value={chapTitleHi}
              onChange={(e) => setChapTitleHi(e.target.value)}
            />
          </label>
          <label className="studio-label">
            Chapter title (English)
            <input
              className="studio-input studio-num-full"
              value={chapTitleEn}
              onChange={(e) => setChapTitleEn(e.target.value)}
            />
          </label>
          <label className="studio-label">
            Actual pages in file
            <input
              type="number"
              min="1"
              className="studio-num-input studio-num-full"
              value={docMeta?.pageCount ?? chapTotalPages}
              onChange={(e) => setChapTotalPages(Number(e.target.value) || 1)}
            />
          </label>
          <label className="studio-label">
            Educator-defined expected elements
            <input
              type="number"
              min="0"
              className="studio-num-input studio-num-full"
              value={chapExpectedCount}
              onChange={(e) => setChapExpectedCount(Number(e.target.value) || 0)}
            />
          </label>
        </div>
        <div className="button-row">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || !hasToken}
            onClick={handleCreateChapter}
          >
            Create chapter job
          </button>
        </div>

        {chapterJobs.length > 0 && (
          <ul className="draft-list">
            {chapterJobs.map((job) => (
              <li key={job.jobId} className="draft-detail-card studio-inline-row">
                <div>
                  <p>
                    <code>{job.jobId}</code> · <strong>{job.coverage.scopeLabelEn}</strong>
                  </p>
                  <p className="hint">
                    Pages {job.coverage.pagesExamined}/{job.coverage.totalPagesInFile} · Published{" "}
                    {job.coverage.publishedObjects}/{job.coverage.educatorExpectedElements}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => {
                    setActiveChapter(job);
                    setChapExpectedCount(job.educatorExpectedElements);
                    setChapReviewMinutes(job.reviewMinutes);
                  }}
                >
                  Open chapter
                </button>
              </li>
            ))}
          </ul>
        )}

        {activeChapter && (
          <div className="draft-detail-card">
            <div className="studio-top-row">
              <h3 className="subsection-heading">
                Active Job: <code>{activeChapter.jobId}</code>
              </h3>
              <span className="status-chip status-chip-teacher">
                {activeChapter.coverage.scopeLabelEn}
              </span>
            </div>

            <div className="coverage-grid" aria-label="Coverage ledger">
              <div className="coverage-stat">
                <span className="hint">Total pages in file</span>
                <strong>{activeChapter.coverage.totalPagesInFile}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Pages examined</span>
                <strong>{activeChapter.coverage.pagesExamined}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Candidates identified</span>
                <strong>{activeChapter.coverage.candidatesIdentified}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Educator expected</span>
                <strong>{activeChapter.coverage.educatorExpectedElements}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Published objects</span>
                <strong>{activeChapter.coverage.publishedObjects}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Missing / unsupported</span>
                <strong>{activeChapter.coverage.missingOrUnsupported.length}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Review minutes</span>
                <strong>{activeChapter.coverage.reviewMinutes}</strong>
              </div>
              <div className="coverage-stat">
                <span className="hint">Package bytes</span>
                <strong>{activeChapter.coverage.packageBytes} B</strong>
              </div>
            </div>

            <div className="button-row">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy || !hasToken}
                onClick={handleDiscoverCandidates}
              >
                Discover candidates on page {pageNumber}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !hasToken}
                onClick={handleProcessNextChapter}
              >
                Process next
              </button>
            </div>

            {chapCandidates.length > 0 && (
              <ul className="draft-list">
                {chapCandidates.map((cand, idx) => (
                  <li key={`${cand.pageNumber}-${cand.kind}-${idx}`} className="draft-detail-card studio-inline-row">
                    <span>
                      p{cand.pageNumber} · <strong>{cand.kind}</strong>: {cand.titleHi}
                    </span>
                    <button
                      type="button"
                      className="btn btn-quiet"
                      onClick={() => handleQueueCandidate(cand, (activeChapter.items?.length ?? 0) + idx + 1)}
                    >
                      Queue region
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {activeChapter.items?.length > 0 && (
              <ul className="draft-list">
                {activeChapter.items.map((item) => (
                  <li key={item.regionId} className="draft-detail-card studio-inline-row">
                    <div>
                      <p>
                        #{item.readingOrder} · <code>{item.regionId}</code> (p{item.pageNumber},{" "}
                        {item.kind}) · <strong>{item.status}</strong>
                        {item.reusedFromRegionId ? ` (reused ${item.reusedFromRegionId})` : ""}
                      </p>
                      <p className="hint" lang="hi">{item.titleHi}</p>
                      {item.errorDetail && <p className="audio-warning-line">{item.errorDetail}</p>}
                    </div>
                    {item.status === "failed" && (
                      <button
                        type="button"
                        className="btn btn-quiet"
                        onClick={() => handleRetryChapterRegion(item.regionId)}
                      >
                        Retry region
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <div className="studio-meta-grid">
              <label className="studio-label">
                Review minutes
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  className="studio-num-input studio-num-full"
                  value={chapReviewMinutes}
                  onChange={(e) => setChapReviewMinutes(Number(e.target.value) || 0)}
                />
              </label>
              <label className="studio-label">
                Missing/unsupported notes (comma-separated)
                <input
                  className="studio-input studio-num-full"
                  value={chapMissingNote}
                  onChange={(e) => setChapMissingNote(e.target.value)}
                  placeholder="e.g. Fig 11.4 blurry"
                />
              </label>
            </div>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={busy}
              onClick={handleSaveChapterLedger}
            >
              Save coverage ledger
            </button>

            <label className="studio-label">
              Chapter overview (Hindi)
              <input
                className="studio-input studio-num-full"
                lang="hi"
                value={chapOverviewHi}
                onChange={(e) => setChapOverviewHi(e.target.value)}
                placeholder="अध्याय 11 की चयनित गतिविधियों का संक्षिप्त परिचय।"
              />
            </label>
            <label className="review-checkbox-row">
              <input
                type="checkbox"
                checked={chapApproveChecked}
                onChange={(e) => setChapApproveChecked(e.target.checked)}
              />
              <span>I approve all reviewed objects, page references, and the coverage scope label before release.</span>
            </label>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !chapApproveChecked}
              onClick={handlePublishChapter}
            >
              Publish chapter pack
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
