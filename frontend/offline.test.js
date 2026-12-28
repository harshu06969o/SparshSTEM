// Node unit tests for PNG icon dimensions, SHA-256 integrity, schema safety, and SW rules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  formatBytes,
  sha256Hex,
  validateOfflinePackSchema,
  verifyBytesIntegrity,
} from "./offline.js";

function readPngDimensions(url) {
  const buf = readFileSync(url);
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

test("ships valid local 192px and 512px PNG icons and safe service worker config", () => {
  assert.deepEqual(readPngDimensions(new URL("./icon-192.png", import.meta.url)), {
    width: 192,
    height: 192,
  });
  assert.deepEqual(readPngDimensions(new URL("./icon-512.png", import.meta.url)), {
    width: 512,
    height: 512,
  });

  const viteSrc = readFileSync(new URL("./vite.config.js", import.meta.url), "utf8");
  assert.match(viteSrc, /manifest\.webmanifest/);
  assert.match(viteSrc, /url\.pathname === "\/api" \|\| url\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(viteSrc, /SKIP_WAITING/);
  assert.doesNotMatch(viteSrc, /cdn\.|fonts\.googleapis|unpkg\.com|jsdelivr/i);
  assert.match(readFileSync(new URL("./offline.js", import.meta.url), "utf8"), /import\.meta\.env\.PROD/);
});

test("verifies SHA-256 and byte length and rejects private teacher keys or draft packs", async () => {
  const sampleBytes = new TextEncoder().encode("sparshstem-offline-check").buffer;
  const goodSha = await sha256Hex(sampleBytes);
  assert.equal(goodSha.length, 64);
  assert.equal(await verifyBytesIntegrity(sampleBytes, sampleBytes.byteLength, goodSha, "test"), true);

  await assert.rejects(
    verifyBytesIntegrity(sampleBytes, sampleBytes.byteLength + 1, goodSha, "test"),
    /Corrupt download/
  );
  await assert.rejects(
    verifyBytesIntegrity(sampleBytes, sampleBytes.byteLength, "0".repeat(64), "test"),
    /SHA-256 mismatch/
  );

  const validPack = {
    id: "pack_1",
    schemaVersion: "1.0",
    version: "1.0.0",
    titleHi: "पाठ",
    provenance: "reviewed_pack",
    diagram: { parts: [{ id: "cell_1" }] },
  };
  assert.equal(validateOfflinePackSchema(validPack, "pack_1"), true);
  assert.throws(() => validateOfflinePackSchema({ ...validPack, provenance: "live_ai_draft" }, "pack_1"));
  assert.throws(() => validateOfflinePackSchema({ ...validPack, studioToken: "secret" }, "pack_1"));
  assert.throws(() => validateOfflinePackSchema({ ...validPack, draftId: "d1" }, "pack_1"));
  assert.throws(() => validateOfflinePackSchema(validPack, "other_pack"));

  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(2048), "2.0 KB");
});
