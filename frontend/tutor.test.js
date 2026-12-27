// Static privacy, opt-in, offline FAQ labelling, and safety checks for Tutor.jsx.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("Tutor.jsx enforces explicit opt-in, privacy notice, no storage, and distinct offline FAQ", () => {
  const src = readFileSync(new URL("./Tutor.jsx", import.meta.url), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");

  assert.match(code, /useState\(false\)/);
  assert.match(code, /AbortController/);
  assert.match(code, /लाइव AI नहीं/);
  assert.match(code, /NOT live AI/);
  assert.match(code, /व्यक्तिगत जानकारी/);
  assert.match(code, /autoComplete="off"/);
  assert.doesNotMatch(
    code,
    /localStorage|sessionStorage|dangerouslySetInnerHTML|https?:\/\/|eval\s*\(/i
  );
});
