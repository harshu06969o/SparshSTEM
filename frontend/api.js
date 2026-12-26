// Small fetch helpers for talking to the local SparshSTEM FastAPI endpoints via /api.

async function requestJson(url, signal) {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal,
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
  return requestJson("/api/packs", signal);
}

export function fetchPackById(packId, signal) {
  return requestJson(`/api/packs/${encodeURIComponent(packId)}`, signal);
}
