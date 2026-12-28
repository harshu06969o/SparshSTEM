// IndexedDB offline lesson-pack installer, SHA-256 verifier, staging swap, blob lifecycle, and SW helper.

export const OFFLINE_DB_NAME = "sparshstem_offline_v1";
export const OFFLINE_DB_VERSION = 1;
const STORE_PACKS = "installed_packs";
const STORE_ASSETS = "pack_assets";
const STORE_STAGING = "staging_meta";

const FORBIDDEN_TEACHER_KEYS = [
  "studioToken",
  "token",
  "rawPdf",
  "reviewNotes",
  "promptVersion",
  "draftId",
  "sourceDocId",
  "storage_rel",
];

export function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) {
    return "0 B";
  }
  if (num < 1024) {
    return `${Math.round(num)} B`;
  }
  if (num < 1024 * 1024) {
    return `${(num / 1024).toFixed(1)} KB`;
  }
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export async function sha256Hex(arrayBuffer) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto SHA-256 is unavailable in this browser context (use localhost or HTTPS).");
  }
  const digest = await subtle.digest("SHA-256", arrayBuffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function validateOfflinePackSchema(pack, expectedPackId) {
  if (!pack || typeof pack !== "object") {
    throw new Error("Offline pack JSON is empty or invalid.");
  }
  if (expectedPackId && pack.id !== expectedPackId) {
    throw new Error(`Pack ID mismatch: expected '${expectedPackId}', received '${pack.id}'.`);
  }
  if (!pack.schemaVersion || !pack.version || !pack.titleHi || !pack.diagram?.parts?.length) {
    throw new Error("Offline pack is missing required schema fields.");
  }
  if (pack.provenance !== "original_demo" && pack.provenance !== "reviewed_pack") {
    throw new Error(`Only approved or original demo packs can be installed offline (got '${pack.provenance}').`);
  }
  for (const key of FORBIDDEN_TEACHER_KEYS) {
    if (key in pack) {
      throw new Error(`Refusing to store private teacher field '${key}' in offline storage.`);
    }
  }
  return true;
}

export async function verifyBytesIntegrity(arrayBuffer, expectedLength, expectedSha256, label = "item") {
  if (typeof expectedLength === "number" && expectedLength >= 0 && arrayBuffer.byteLength !== expectedLength) {
    throw new Error(
      `Corrupt download for ${label}: expected ${expectedLength} bytes, got ${arrayBuffer.byteLength}.`
    );
  }
  if (typeof expectedSha256 === "string" && expectedSha256.length === 64) {
    const actualSha = await sha256Hex(arrayBuffer);
    if (actualSha !== expectedSha256.toLowerCase()) {
      throw new Error(`SHA-256 mismatch for ${label}. Previous installed copy kept intact.`);
    }
  }
  return true;
}

export async function checkBrowserStorage() {
  const hasIndexedDb = typeof globalThis.indexedDB !== "undefined";
  const hasCaches = typeof globalThis.caches !== "undefined";
  let quotaBytes = null;
  let usageBytes = null;
  let persisted = null;
  if (typeof navigator !== "undefined" && navigator.storage) {
    try {
      const estimate = await navigator.storage.estimate?.();
      if (estimate) {
        quotaBytes = typeof estimate.quota === "number" ? estimate.quota : null;
        usageBytes = typeof estimate.usage === "number" ? estimate.usage : null;
      }
      if (typeof navigator.storage.persisted === "function") {
        persisted = await navigator.storage.persisted();
      }
    } catch {
      // Storage estimate is advisory only; keep working cleanly if blocked.
    }
  }
  const availableBytes =
    quotaBytes !== null && usageBytes !== null ? Math.max(0, quotaBytes - usageBytes) : null;
  return {
    supported: hasIndexedDb,
    cacheStorageSupported: hasCaches,
    quotaBytes,
    usageBytes,
    availableBytes,
    lowQuota: availableBytes !== null && availableBytes < 5 * 1024 * 1024,
    persisted,
  };
}

function openOfflineDb() {
  return new Promise((resolve, reject) => {
    if (typeof globalThis.indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable in this browser."));
      return;
    }
    const req = globalThis.indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PACKS)) {
        db.createObjectStore(STORE_PACKS, { keyPath: "packId" });
      }
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS, { keyPath: "assetKey" });
      }
      if (!db.objectStoreNames.contains(STORE_STAGING)) {
        db.createObjectStore(STORE_STAGING, { keyPath: "stagingId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Could not open offline IndexedDB."));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed."));
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted."));
  });
}

function reqPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed."));
  });
}

function assetStorageKey(packId, version, assetId) {
  return `${packId}@${version}:${assetId}`;
}

export async function listInstalledOfflinePacks() {
  try {
    const db = await openOfflineDb();
    try {
      const tx = db.transaction(STORE_PACKS, "readonly");
      const all = await reqPromise(tx.objectStore(STORE_PACKS).getAll());
      return Array.isArray(all) ? all : [];
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

export async function getInstalledOfflinePack(packId) {
  try {
    const db = await openOfflineDb();
    try {
      const tx = db.transaction(STORE_PACKS, "readonly");
      const rec = await reqPromise(tx.objectStore(STORE_PACKS).get(packId));
      return rec || null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

async function deleteVersionAssetRecords(db, packId, version) {
  const prefix = `${packId}@${version}:`;
  const tx = db.transaction(STORE_ASSETS, "readwrite");
  const store = tx.objectStore(STORE_ASSETS);
  const allKeys = await reqPromise(store.getAllKeys());
  for (const key of allKeys) {
    if (typeof key === "string" && key.startsWith(prefix)) {
      store.delete(key);
    }
  }
  await txDone(tx);
}

async function deletePackAssetRecords(db, packId) {
  const prefix = `${packId}@`;
  const tx = db.transaction(STORE_ASSETS, "readwrite");
  const store = tx.objectStore(STORE_ASSETS);
  const allKeys = await reqPromise(store.getAllKeys());
  for (const key of allKeys) {
    if (typeof key === "string" && key.startsWith(prefix)) {
      store.delete(key);
    }
  }
  await txDone(tx);
}

export async function removeOfflinePack(packId) {
  const db = await openOfflineDb();
  try {
    await deletePackAssetRecords(db, packId);
    const tx = db.transaction([STORE_PACKS, STORE_STAGING], "readwrite");
    tx.objectStore(STORE_PACKS).delete(packId);
    const stagingStore = tx.objectStore(STORE_STAGING);
    const keys = await reqPromise(stagingStore.getAllKeys());
    for (const key of keys) {
      if (typeof key === "string" && key.startsWith(`${packId}@`)) {
        stagingStore.delete(key);
      }
    }
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function clearAllOfflineStorage() {
  // Remove all installed packs, blobs, and staging markers on shared phones (never deletes app shell).
  if (typeof globalThis.indexedDB === "undefined") {
    return;
  }
  const db = await openOfflineDb();
  try {
    const tx = db.transaction([STORE_PACKS, STORE_ASSETS, STORE_STAGING], "readwrite");
    tx.objectStore(STORE_PACKS).clear();
    tx.objectStore(STORE_ASSETS).clear();
    tx.objectStore(STORE_STAGING).clear();
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function saveLessonPackOffline(packId, version, options = {}) {
  const { onProgress, signal } = options;
  const storageInfo = await checkBrowserStorage();
  if (!storageInfo.supported) {
    throw new Error("IndexedDB is unavailable in this browser.");
  }

  onProgress?.({ stage: "manifest", completedBytes: 0, totalBytes: 0, version });
  const manifestResp = await fetch(
    `/api/packs/${encodeURIComponent(packId)}/versions/${encodeURIComponent(version)}/manifest`,
    { headers: { Accept: "application/json" }, signal }
  );
  if (!manifestResp.ok) {
    throw new Error(`Could not fetch offline manifest (${manifestResp.status}).`);
  }
  const manifest = await manifestResp.json();
  const totalBytes = Number(manifest.totalBytes) || 0;
  if (storageInfo.availableBytes !== null && totalBytes > 0 && storageInfo.availableBytes < totalBytes * 1.2) {
    throw new Error(
      `Insufficient browser storage quota: need ~${formatBytes(totalBytes * 1.2)}, have ${formatBytes(storageInfo.availableBytes)}.`
    );
  }

  const db = await openOfflineDb();
  const stagingId = `${packId}@${version}`;
  let previousVersion = null;
  let completedBytes = 0;

  try {
    // Check existing active version so an interrupted upgrade never touches it.
    const existingTx = db.transaction(STORE_PACKS, "readonly");
    const existing = await reqPromise(existingTx.objectStore(STORE_PACKS).get(packId));
    previousVersion = existing?.version ?? null;

    // Record staging metadata separately before fetching payload bytes.
    const stageTx = db.transaction(STORE_STAGING, "readwrite");
    stageTx.objectStore(STORE_STAGING).put({
      stagingId,
      packId,
      version,
      startedAt: new Date().toISOString(),
    });
    await txDone(stageTx);

    onProgress?.({ stage: "pack", completedBytes, totalBytes, version });
    const packResp = await fetch(manifest.packPath, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!packResp.ok) {
      throw new Error(`Failed to fetch approved lesson JSON (${packResp.status}).`);
    }
    const packBuf = await packResp.arrayBuffer();
    await verifyBytesIntegrity(packBuf, manifest.packByteLength, manifest.packSha256, "lesson JSON");
    const packObj = JSON.parse(new TextDecoder("utf-8").decode(packBuf));
    validateOfflinePackSchema(packObj, packId);

    completedBytes += packBuf.byteLength;
    onProgress?.({ stage: "assets", completedBytes, totalBytes, version });

    const assetList = Array.isArray(manifest.assets) ? manifest.assets : [];
    for (const asset of assetList) {
      if (signal?.aborted) {
        const abortErr = new Error("Offline installation cancelled.");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      if (!asset?.path || !asset.path.startsWith(`/api/packs/${packId}/`)) {
        throw new Error(`Disallowed asset path in manifest: ${String(asset?.path)}`);
      }
      const assetResp = await fetch(asset.path, { signal });
      if (!assetResp.ok) {
        throw new Error(`Failed to download asset '${asset.id}' (${assetResp.status}).`);
      }
      const assetBuf = await assetResp.arrayBuffer();
      await verifyBytesIntegrity(assetBuf, asset.byteLength, asset.sha256, `asset '${asset.id}'`);
      const blob = new Blob([assetBuf], { type: asset.mediaType || "application/octet-stream" });

      const assetTx = db.transaction(STORE_ASSETS, "readwrite");
      assetTx.objectStore(STORE_ASSETS).put({
        assetKey: assetStorageKey(packId, version, asset.id),
        packId,
        version,
        assetId: asset.id,
        mediaType: asset.mediaType || "application/octet-stream",
        byteLength: assetBuf.byteLength,
        sha256: asset.sha256,
        blob,
      });
      await txDone(assetTx);

      completedBytes += assetBuf.byteLength;
      onProgress?.({
        stage: "assets",
        completedBytes,
        totalBytes,
        version,
        currentItem: asset.id,
      });
    }

    // Atomic activation: only swap installed_packs[packId] AFTER pack JSON + all declared assets pass SHA-256.
    const installedRecord = {
      packId,
      version: Number(manifest.version),
      versionTag: manifest.versionTag,
      schemaVersion: manifest.schemaVersion,
      provenance: manifest.provenance,
      hasFullAudio: Boolean(manifest.hasFullAudio),
      missingEssentialClipIds: Array.isArray(manifest.missingEssentialClipIds)
        ? manifest.missingEssentialClipIds
        : [],
      totalBytes,
      assetIds: assetList.map((a) => a.id),
      installedAt: new Date().toISOString(),
      pack: packObj,
    };
    const commitTx = db.transaction([STORE_PACKS, STORE_STAGING], "readwrite");
    commitTx.objectStore(STORE_PACKS).put(installedRecord);
    commitTx.objectStore(STORE_STAGING).delete(stagingId);
    await txDone(commitTx);

    // Prune superseded assets from the old version strictly after activation succeeds.
    if (previousVersion !== null && previousVersion !== installedRecord.version) {
      await deleteVersionAssetRecords(db, packId, previousVersion);
    }

    onProgress?.({ stage: "done", completedBytes: totalBytes || completedBytes, totalBytes, version });
    return installedRecord;
  } catch (err) {
    // Clean up ONLY the failed staged version so any prior active v1 copy survives intact.
    if (previousVersion !== version) {
      try {
        await deleteVersionAssetRecords(db, packId, version);
      } catch {
        // Ignore cleanup failures during error unwinding.
      }
    }
    try {
      const cleanTx = db.transaction(STORE_STAGING, "readwrite");
      cleanTx.objectStore(STORE_STAGING).delete(stagingId);
      await txDone(cleanTx);
    } catch {
      // Safe ignore.
    }
    throw err;
  } finally {
    db.close();
  }
}

export async function hydrateOfflinePackWithObjectUrls(record) {
  if (!record?.pack) {
    return { pack: null, objectUrls: [] };
  }
  const clonedPack = structuredClone(record.pack);
  const objectUrls = [];
  if (!Array.isArray(clonedPack.assets) || clonedPack.assets.length === 0) {
    return { pack: clonedPack, objectUrls };
  }
  const db = await openOfflineDb();
  try {
    const tx = db.transaction(STORE_ASSETS, "readonly");
    const store = tx.objectStore(STORE_ASSETS);
    for (const asset of clonedPack.assets) {
      const key = assetStorageKey(record.packId, record.version, asset.id);
      const saved = await reqPromise(store.get(key));
      if (saved?.blob) {
        const blobUrl = URL.createObjectURL(saved.blob);
        objectUrls.push(blobUrl);
        asset.path = blobUrl;
      }
    }
  } finally {
    db.close();
  }
  return { pack: clonedPack, objectUrls };
}

export function revokeObjectUrls(urls) {
  if (!Array.isArray(urls)) {
    return;
  }
  for (const url of urls) {
    try {
      if (typeof url === "string" && url.startsWith("blob:")) {
        URL.revokeObjectURL(url);
      }
    } catch {
      // Ignore already-revoked URLs.
    }
  }
}

// Register service worker ONLY in production builds on secure origins (localhost or HTTPS).
export function registerOfflineServiceWorker({ onUpdateReady } = {}) {
  if (
    !import.meta.env.PROD ||
    typeof window === "undefined" ||
    !window.isSecureContext ||
    !("serviceWorker" in navigator)
  ) {
    return null;
  }
  let waitingWorker = null;
  let refreshing = false;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!refreshing) {
      refreshing = true;
      window.location.reload();
    }
  });

  navigator.serviceWorker
    .register("/sw.js", { scope: "/" })
    .then((registration) => {
      if (registration.waiting) {
        waitingWorker = registration.waiting;
        onUpdateReady?.(waitingWorker);
      }
      registration.addEventListener("updatefound", () => {
        const nextWorker = registration.installing;
        if (!nextWorker) {
          return;
        }
        nextWorker.addEventListener("statechange", () => {
          if (nextWorker.state === "installed" && navigator.serviceWorker.controller) {
            waitingWorker = nextWorker;
            onUpdateReady?.(waitingWorker);
          }
        });
      });
    })
    .catch(() => {
      // App still runs normally if SW registration fails (e.g. non-HTTPS LAN HTTP).
    });

  return {
    applyUpdate: () => {
      if (waitingWorker) {
        waitingWorker.postMessage({ type: "SKIP_WAITING" });
      }
    },
  };
}
