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
