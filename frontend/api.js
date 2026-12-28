// Fetch helpers for public lesson pack endpoints and Bearer-protected local studio routes.

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.headers || {}),
    },
  });

  if (!response.ok) {
    // Surface FastAPI's JSON detail when available so failures are easy to diagnose.
    let detail = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (body && typeof body.detail === "string") {
        detail = `${body.detail} (${response.status})`;
      }
    } catch {
      // Proxy errors (for example when the API is stopped) often return plain text or HTML.
    }
    throw new Error(detail);
  }

  return response.json();
}

export function fetchPackList(signal) {
  return requestJson("/api/packs", { signal });
}

export function fetchPackById(packId, signal) {
  return requestJson(`/api/packs/${encodeURIComponent(packId)}`, { signal });
}

export function fetchPackVersions(packId, signal) {
  return requestJson(`/api/packs/${encodeURIComponent(packId)}/versions`, { signal });
}

export function fetchPackByIdAndVersion(packId, version, signal) {
  return requestJson(
    `/api/packs/${encodeURIComponent(packId)}/versions/${encodeURIComponent(version)}`,
    { signal }
  );
}

function bearerHeader(token) {
  // Pass studio token exclusively via Authorization header — never in query strings or storage.
  return { Authorization: `Bearer ${token}` };
}

export function uploadStudioPdf(file, token) {
  const formData = new FormData();
  formData.append("file", file);
  return requestJson("/api/studio/documents", {
    method: "POST",
    headers: bearerHeader(token),
    body: formData,
  });
}

export function fetchStudioPage(docId, pageNumber, token) {
  return requestJson(
    `/api/studio/documents/${encodeURIComponent(docId)}/pages/${encodeURIComponent(pageNumber)}`,
    { headers: bearerHeader(token) }
  );
}

export function cropStudioPage(docId, pageNumber, box, token) {
  return requestJson(`/api/studio/documents/${encodeURIComponent(docId)}/crop`, {
    method: "POST",
    headers: {
      ...bearerHeader(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ pageNumber, box }),
  });
}

export function runStudioOcr(docId, pageNumber, token) {
  return requestJson(`/api/studio/documents/${encodeURIComponent(docId)}/ocr`, {
    method: "POST",
    headers: {
      ...bearerHeader(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ pageNumber }),
  });
}

export function deleteStudioPdf(docId, token) {
  return requestJson(`/api/studio/documents/${encodeURIComponent(docId)}`, {
    method: "DELETE",
    headers: bearerHeader(token),
  });
}

export function generateStudioDraft(payload, token, signal) {
  return requestJson("/api/studio/drafts", {
    method: "POST",
    headers: {
      ...bearerHeader(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal,
  });
}

export function listStudioReviews(token) {
  return requestJson("/api/studio/reviews", { headers: bearerHeader(token) });
}

export function seedFaultDemoReview(token) {
  return requestJson("/api/studio/reviews/fault-demo", {
    method: "POST",
    headers: bearerHeader(token),
  });
}

export function createReviewFromDraft(payload, token) {
  return requestJson("/api/studio/reviews/from-draft", {
    method: "POST",
    headers: {
      ...bearerHeader(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

export function fetchStudioReview(draftId, token) {
  return requestJson(`/api/studio/reviews/${encodeURIComponent(draftId)}`, {
    headers: bearerHeader(token),
  });
}

export function saveStudioReview(draftId, payload, token) {
  return requestJson(`/api/studio/reviews/${encodeURIComponent(draftId)}`, {
    method: "PUT",
    headers: {
      ...bearerHeader(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

export function publishStudioReview(draftId, payload, token) {
  return requestJson(`/api/studio/reviews/${encodeURIComponent(draftId)}/publish`, {
    method: "POST",
    headers: {
      ...bearerHeader(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

export function revertPublishedPackLatest(packId, payload, token) {
  return requestJson(`/api/studio/packs/${encodeURIComponent(packId)}/revert`, {
    method: "POST",
    headers: {
      ...bearerHeader(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

export function clonePackToDraft(packId, payload, token) {
  return requestJson(`/api/studio/packs/${encodeURIComponent(packId)}/clone-draft`, {
    method: "POST",
    headers: {
      ...bearerHeader(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

export function fetchAudioTargets(draftId, token) {
  return requestJson(`/api/studio/audio/targets/${encodeURIComponent(draftId)}`, {
    headers: bearerHeader(token),
  });
}

export function importHumanAudioClip(draftId, clipId, file, actorRole, token) {
  const formData = new FormData();
  formData.append("draftId", draftId);
  formData.append("clipId", clipId);
  formData.append("actorRole", actorRole);
  formData.append("file", file);
  return requestJson("/api/studio/audio/import", {
    method: "POST",
    headers: bearerHeader(token),
    body: formData,
  });
}

export function reviewStagedAudioClip(clipRecordId, payload, token) {
  return requestJson(`/api/studio/audio/clips/${encodeURIComponent(clipRecordId)}/review`, {
    method: "POST",
    headers: {
      ...bearerHeader(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

export function generatePracticeDraft(draftId, payload, token) {
  return requestJson(`/api/studio/reviews/${encodeURIComponent(draftId)}/practice/draft`, {
    method: "POST",
    headers: {
      ...bearerHeader(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

export function importPracticeQuestions(draftId, payload, token) {
  return requestJson(`/api/studio/reviews/${encodeURIComponent(draftId)}/practice/import`, {
    method: "POST",
    headers: {
      ...bearerHeader(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

export function askTutorQuestion(payload, signal) {
  // Public grounded tutor call sends only bounded question, packId, and integer version.
  return requestJson("/api/tutor", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      question: payload.question,
      packId: payload.packId,
      version: payload.version,
    }),
    signal,
  });
}

export function fetchPackManifest(packId, version, signal) {
  return requestJson(
    `/api/packs/${encodeURIComponent(packId)}/versions/${encodeURIComponent(version)}/manifest`,
    { signal }
  );
}

export function listChapterJobs(token) {
  return requestJson("/api/studio/chapters", { headers: bearerHeader(token) });
}

export function createChapterJob(payload, token) {
  return requestJson("/api/studio/chapters", {
    method: "POST",
    headers: { ...bearerHeader(token), "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function discoverChapterPage(jobId, payload, token) {
  return requestJson(`/api/studio/chapters/${encodeURIComponent(jobId)}/discover`, {
    method: "POST",
    headers: { ...bearerHeader(token), "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function addChapterRegion(jobId, payload, token) {
  return requestJson(`/api/studio/chapters/${encodeURIComponent(jobId)}/regions`, {
    method: "POST",
    headers: { ...bearerHeader(token), "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function processNextChapterItem(jobId, token) {
  return requestJson(`/api/studio/chapters/${encodeURIComponent(jobId)}/process-next`, {
    method: "POST",
    headers: bearerHeader(token),
  });
}

export function retryChapterRegion(jobId, regionId, token) {
  return requestJson(
    `/api/studio/chapters/${encodeURIComponent(jobId)}/regions/${encodeURIComponent(regionId)}/retry`,
    { method: "POST", headers: bearerHeader(token) }
  );
}

export function updateChapterLedger(jobId, payload, token) {
  return requestJson(`/api/studio/chapters/${encodeURIComponent(jobId)}/ledger`, {
    method: "PUT",
    headers: { ...bearerHeader(token), "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function publishChapterPack(jobId, payload, token) {
  return requestJson(`/api/studio/chapters/${encodeURIComponent(jobId)}/publish`, {
    method: "POST",
    headers: { ...bearerHeader(token), "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function fetchReviewEvidence(draftId, costParams, token) {
  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(costParams || {})) {
    if (val !== "" && val !== null && val !== undefined) {
      params.set(key, String(val));
    }
  }
  const qs = params.toString();
  return requestJson(
    `/api/studio/reviews/${encodeURIComponent(draftId)}/evidence${qs ? `?${qs}` : ""}`,
    { headers: bearerHeader(token) }
  );
}
