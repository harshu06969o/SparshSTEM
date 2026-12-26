// Lightweight Playwright smoke suite covering startup, accessible nav, retry, audio guards, and mobile viewport.
import { expect, test } from "@playwright/test";

test("startup, switching parts by accessible name, and closed-loop stop", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByText("मूल डेमो")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("सरल विद्युत परिपथ");

  await page.getByRole("button", { name: "पाठ शुरू करें" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "विद्युत सेल" })).toBeVisible();

  await page.getByRole("button", { name: /2\.\s*बंद कुंजी/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "बंद कुंजी" })).toBeVisible();

  await page.getByRole("button", { name: /4\.\s*एमीटर/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "एमीटर" })).toBeVisible();

  await page.getByRole("button", { name: "व्याख्या दिखाएँ" }).click();
  await expect(page.locator("#part-explanation")).toContainText("एमीटर विद्युत धारा मापता है।");

  await page.getByRole("button", { name: /लूप पूरा/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "विद्युत सेल" })).toBeVisible();
  await expect(page.locator(".loop-banner")).toContainText("लूप पूरा हुआ।");
  await expect(page.getByRole("button", { name: "अगला भाग" })).toBeDisabled();
});

test("recovers cleanly from a failed lesson pack request via Retry", async ({ page }) => {
  let failRequests = true;
  await page.route("**/api/packs", async (route) => {
    if (failRequests) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Simulated API outage" }),
      });
      return;
    }
    await route.continue();
  });

  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("पाठ लोड नहीं हो सका");

  failRequests = false;
  await page.getByRole("button", { name: "दोबारा प्रयास करें" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("सरल विद्युत परिपथ");
});

test("handles missing speech engine honestly while keeping Hindi transcript", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "speechSynthesis", {
      value: undefined,
      configurable: true,
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "पाठ शुरू करें" }).click();

  await expect(page.getByText(/आवाज़ इंजन उपलब्ध नहीं/)).toBeVisible();
  await page.getByRole("button", { name: "व्याख्या दिखाएँ" }).click();
  await expect(page.locator("#part-explanation")).toContainText("विद्युत सेल");
});

test("keyboard navigation moves cleanly and keeps focus anchored at loop stop", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "मुख्य अध्ययन क्षेत्र पर जाएँ" })).toBeFocused();

  await page.getByRole("button", { name: "English" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  await page.getByRole("button", { name: "Start lesson" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "Electric cell" })).toBeFocused();

  await page.getByRole("button", { name: "Next part" }).click();
  await page.getByRole("button", { name: "Next part" }).click();
  await page.getByRole("button", { name: "Next part" }).click();
  await page.getByRole("button", { name: /complete the loop/i }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Electric cell" })).toBeFocused();
});

test("renders on a small 360x800 phone viewport without horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await page.getByRole("button", { name: "पाठ शुरू करें" }).click();
  await page.getByRole("button", { name: "व्याख्या दिखाएँ" }).click();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("rapid part changes cancel stale speech and keep only the final clip active", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__speechLog = { spoken: [], cancels: 0 };
    class MockUtterance {
      constructor(text) {
        this.text = text;
        this.lang = "";
        this.rate = 1;
        this.voice = null;
        this.onend = null;
        this.onerror = null;
      }
    }
    const mockSynth = {
      getVoices: () => [{ name: "Test Hindi", lang: "hi-IN", default: true }],
      speak: (u) => window.__speechLog.spoken.push(u.text),
      cancel: () => {
        window.__speechLog.cancels += 1;
      },
      pause: () => {},
      resume: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: MockUtterance,
      configurable: true,
    });
    Object.defineProperty(window, "speechSynthesis", {
      value: mockSynth,
      configurable: true,
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "पाठ शुरू करें" }).click();

  // Turn narration on explicitly (does not auto-play).
  await page.getByRole("switch", { name: /ऐप वाचन/ }).click();
  expect(await page.evaluate(() => window.__speechLog.spoken.length)).toBe(0);

  await page.getByRole("button", { name: "चलाएँ" }).click();
  await page.getByRole("button", { name: /2\.\s*बंद कुंजी/ }).click();
  await page.getByRole("button", { name: "चलाएँ" }).click();
  await page.getByRole("button", { name: /4\.\s*एमीटर/ }).click();
  await page.getByRole("button", { name: "चलाएँ" }).click();

  const log = await page.evaluate(() => window.__speechLog);
  expect(log.spoken.length).toBe(3);
  expect(log.cancels).toBeGreaterThanOrEqual(3);
  expect(log.spoken[log.spoken.length - 1]).toContain("एमीटर");
  await expect(page.getByText(/अभी चल रहा:.*एमीटर/)).toBeVisible();
});

test("teacher studio opens explicitly, labels manual edits, and keeps crop locked on resize", async ({
  page,
}) => {
  // 1x1 white PNG reused as a synthetic preview fixture strictly inside this route mock.
  const tinyPngB64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=";
  const fakeDocId = "0".repeat(32);

  await page.route("**/api/studio/documents", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ docId: fakeDocId, pageCount: 1, sizeBytes: 1024, pages: [] }),
    });
  });
  await page.route(`**/api/studio/documents/${fakeDocId}/pages/1`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        docId: fakeDocId,
        pageNumber: 1,
        pageCount: 1,
        widthPx: 600,
        heightPx: 800,
        rotation: 0,
        imageBase64: tinyPngB64,
        extractedText: "Raw PDF sample line",
        textQuality: "text_present",
        textWarning: null,
      }),
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByRole("button", { name: "शिक्षक स्टूडियो" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Teacher Studio");
  await expect(page.getByRole("link", { name: /jhsc111\.pdf/ })).toBeVisible();

  await page.getByLabel(/Local presenter token/).fill("ephemeral-test-token-value-123456");
  await page.getByLabel(/Select approved PDF/).setInputFiles({
    name: "sample.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await page.getByRole("button", { name: "Upload PDF" }).click();
  await expect(page.locator(".studio-preview-img")).toBeVisible();

  await page.getByLabel("x", { exact: true }).fill("0.2");
  await page.getByLabel("y", { exact: true }).fill("0.15");
  await page.getByLabel("width", { exact: true }).fill("0.4");
  await page.getByLabel("height", { exact: true }).fill("0.3");

  const measureRatio = async () =>
    page.evaluate(() => {
      const img = document.querySelector(".studio-preview-img").getBoundingClientRect();
      const ov = document.querySelector(".studio-crop-overlay").getBoundingClientRect();
      return {
        x: (ov.left - img.left) / img.width,
        y: (ov.top - img.top) / img.height,
        w: ov.width / img.width,
        h: ov.height / img.height,
      };
    });

  const before = await measureRatio();
  await page.setViewportSize({ width: 360, height: 800 });
  const after = await measureRatio();
  for (const [key, expected] of [
    ["x", 0.2],
    ["y", 0.15],
    ["w", 0.4],
    ["h", 0.3],
  ]) {
    expect(Math.abs(before[key] - expected)).toBeLessThan(0.01);
    expect(Math.abs(after[key] - expected)).toBeLessThan(0.01);
  }

  await page.getByLabel("Editable text before inference").fill("Corrected Hindi text");
  await expect(page.getByText(/Manual correction/)).toBeVisible();
});

test("studio draft controls support generate, bypass cache, and failure recovery", async ({
  page,
}) => {
  const tinyPngB64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=";
  const fakeDocId = "1".repeat(32);
  const draftBodies = [];
  let failNextDraft = false;

  await page.route("**/api/studio/documents", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ docId: fakeDocId, pageCount: 1, sizeBytes: 1024, pages: [] }),
    });
  });
  await page.route(`**/api/studio/documents/${fakeDocId}/pages/1`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        docId: fakeDocId,
        pageNumber: 1,
        pageCount: 1,
        widthPx: 600,
        heightPx: 800,
        rotation: 0,
        imageBase64: tinyPngB64,
        extractedText: "विद्युत सेल",
        textQuality: "text_present",
        textWarning: null,
      }),
    });
  });
  await page.route("**/api/studio/drafts", async (route) => {
    const reqBody = route.request().postDataJSON();
    draftBodies.push(reqBody);
    if (failNextDraft) {
      await route.fulfill({
        status: 504,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Simulated local timeout" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        draftId: "deadbeef",
        status: reqBody.bypassCache ? "ready_for_review" : "cached",
        provenance: reqBody.bypassCache ? "live_ai_draft" : "previously_generated_draft",
        modelTag: "qwen3-vl:2b",
        elapsedSeconds: 1.25,
        repairAttempted: false,
        cropHashSha256: "a".repeat(64),
        sourceDocId: fakeDocId,
        sourcePage: 1,
        edition: "local-upload",
        evidenceRefsAllowed: ["crop:p1", "context:p1"],
        graphErrors: [],
        cacheBypassed: Boolean(reqBody.bypassCache),
        cropImageBase64: tinyPngB64,
        cropWidth: 300,
        cropHeight: 240,
        draft: {
          diagramStatus: "circuit_detected",
          overviewHi: "एक सेल दिखाई दे रहा है।",
          parts: [
            {
              id: "cell_1",
              nameHi: "विद्युत सेल",
              nameEn: "Electric cell",
              kind: "cell",
              observedAppearance: "दो समानांतर रेखाएँ।",
              inferredPurposeHi: "विभवांतर बनाता है।",
              box: [0.1, 0.2, 0.3, 0.3],
              evidenceRefs: ["crop:p1", "context:p1"],
            },
          ],
          connections: [],
          unresolvedItems: ["Check key symbol visually."],
        },
      }),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "शिक्षक स्टूडियो" }).click();
  await page.getByLabel(/Local presenter token/).fill("ephemeral-test-token-value-123456");
  await page.getByLabel(/Select approved PDF/).setInputFiles({
    name: "sample.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await page.getByRole("button", { name: "Upload PDF" }).click();
  await expect(page.getByRole("button", { name: "Generate draft" })).toBeVisible();

  await page.getByRole("button", { name: "Generate draft" }).click();
  await expect(page.getByText(/Previously generated draft/)).toBeVisible();
  await expect(page.getByText(/Observed:/)).toBeVisible();
  await expect(page.getByText(/Check key symbol visually\./)).toBeVisible();

  await page.getByRole("button", { name: "Generate again" }).click();
  await expect(page.getByText(/Ready for review · Live AI draft/)).toBeVisible();
  expect(draftBodies[0].bypassCache).toBe(false);
  expect(draftBodies[1].bypassCache).toBe(true);

  failNextDraft = true;
  await page.getByRole("button", { name: "Generate again" }).click();
  await expect(page.getByRole("alert")).toContainText("Simulated local timeout");
  await expect(page.getByText(/previous draft below is still available/i)).toBeVisible();
  await expect(page.getByText(/एक सेल दिखाई दे रहा है।/)).toBeVisible();
});
