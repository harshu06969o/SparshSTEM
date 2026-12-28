// Lightweight Playwright smoke suite covering startup, accessible nav, retry, audio guards, and mobile viewport.
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("startup, switching parts by accessible name, and closed-loop stop", async ({ page }) => {
  await page.goto("/");

  await expect(page.locator(".chapter-bar .provenance-badge")).toContainText("मूल डेमो");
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
        modelDigest: null,
        modelDigestSource: "tag_only",
        elapsedSeconds: 1.25,
        generatedAt: "2026-12-26T14:00:00+00:00",
        language: "hi",
        promptVersion: "studio-draft-v1",
        schemaVersion: "draft-1.0",
        repairAttempted: false,
        cropHashSha256: "a".repeat(64),
        cropBox: reqBody.box,
        sourceDocId: fakeDocId,
        sourcePage: 1,
        edition: "local-upload",
        evidenceRefsAllowed: ["crop:p1", "context:p1"],
        graphErrors: [],
        cacheKey: "c".repeat(64),
        cacheHit: !reqBody.bypassCache,
        cacheBypassed: Boolean(reqBody.bypassCache),
        cacheEntryCount: 1,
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
  await expect(page.getByText(/Previously generated · 2026-12-26T14:00:00\+00:00/)).toBeVisible();
  await expect(page.getByText(/Observed:/)).toBeVisible();
  await expect(page.getByText(/Check key symbol visually\./)).toBeVisible();

  // Open judge disclosure and confirm safe structured excerpt hides credentials and doc IDs.
  await page.getByText("Details for judges (safe structured excerpt)").click();
  const excerptText = await page.locator(".judge-disclosure pre.review-json").innerText();
  expect(excerptText).toContain("studio-draft-v1");
  expect(excerptText).not.toContain("ephemeral-test-token-value-123456");
  expect(excerptText).not.toContain(fakeDocId);

  await page.getByRole("button", { name: "Generate again" }).click();
  await expect(page.getByText(/Live generation · 2026-12-26T14:00:00\+00:00 · Ready for review/)).toBeVisible();
  expect(draftBodies[0].bypassCache).toBe(false);
  expect(draftBodies[1].bypassCache).toBe(true);

  failNextDraft = true;
  await page.getByRole("button", { name: "Generate again" }).click();
  await expect(page.getByRole("alert")).toContainText("Simulated local timeout");
  await expect(page.getByText(/previous draft below is still available/i)).toBeVisible();
  await expect(page.getByText(/एक सेल दिखाई दे रहा है।/)).toBeVisible();

  // Explicit recovery opens a previously released lesson with its real provenance badge.
  await page.getByRole("button", { name: "Open previously released lesson" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("सरल विद्युत परिपथ");
  await expect(page.locator(".chapter-bar .provenance-badge")).toContainText("मूल डेमो");
});

test("human review workspace fixes a faulty link, tracks history, and gates publish", async ({
  page,
}) => {
  const initialReview = {
    draftId: "fault_demo_bad_link",
    provenance: "simulated_test_data",
    status: "needs_review",
    revision: 1,
    source: {
      sourceDocId: "synthetic_fault_fixture",
      sourcePage: 1,
      figureRef: "FAULT-DEMO-1",
      edition: "simulated-fault-fixture",
      allowedEvidenceRefs: ["fixture:fault_demo"],
    },
    content: {
      diagramStatus: "circuit_detected",
      overviewHi: "Fault demo overview",
      parts: [
        {
          id: "cell_1",
          nameHi: "विद्युत सेल",
          nameEn: "Electric cell",
          kind: "cell",
          observedAppearance: "Cell",
          inferredPurposeHi: "विभवांतर बनाता है।",
          box: [0.08, 0.14, 0.3, 0.2],
          evidenceRefs: ["fixture:fault_demo"],
        },
        {
          id: "key_1",
          nameHi: "बंद कुंजी",
          nameEn: "Closed key",
          kind: "switch",
          observedAppearance: "Key",
          inferredPurposeHi: "परिपथ पूरा करती है।",
          box: [0.62, 0.14, 0.3, 0.2],
          evidenceRefs: ["fixture:fault_demo"],
        },
        {
          id: "bulb_1",
          nameHi: "विद्युत बल्ब",
          nameEn: "Electric bulb",
          kind: "bulb",
          observedAppearance: "Bulb",
          inferredPurposeHi: "प्रकाश देता है।",
          box: [0.62, 0.64, 0.3, 0.2],
          evidenceRefs: ["fixture:fault_demo"],
        },
        {
          id: "ammeter_1",
          nameHi: "एमीटर",
          nameEn: "Ammeter",
          kind: "ammeter",
          observedAppearance: "Ammeter",
          inferredPurposeHi: "धारा मापता है।",
          box: [0.08, 0.64, 0.3, 0.2],
          evidenceRefs: ["fixture:fault_demo"],
        },
      ],
      connections: [
        {
          id: "wire_1",
          fromId: "cell_1",
          toId: "key_1",
          descriptionHi: "तार 1",
          certainty: "observed",
          evidenceRefs: ["fixture:fault_demo"],
        },
        {
          id: "wire_2",
          fromId: "key_1",
          toId: "ammeter_1",
          descriptionHi: "गलत तार 2",
          certainty: "uncertain",
          evidenceRefs: ["fixture:fault_demo"],
        },
      ],
      unresolvedItems: ["Verify wire_2 endpoint"],
    },
    approval: null,
    audioValid: false,
    questionsValid: false,
    validation: {
      issues: [
        {
          code: "unresolved_item",
          severity: "error",
          field: "unresolvedItems",
          targetId: "unresolved_0",
          message: "Unresolved item must be resolved before publish: Verify wire_2 endpoint",
        },
      ],
      blockingCount: 1,
      warningCount: 0,
      canPublish: false,
      simpleLoop: {
        simulationEligible: false,
        viewMode: "accessible_list_only",
        reasons: ["Every part must have exactly 2 wire connections (degree 2)."],
        ruleNote: "A line crossing does not prove a junction, and a rule pass cannot establish visual truth.",
      },
    },
    history: [
      {
        historyId: 1,
        revision: 1,
        action: "created",
        actorRole: "content_author",
        timestamp: "2026-12-26T12:00:00+00:00",
        before: null,
        after: {},
        summary: "Seeded fault demo.",
      },
    ],
  };

  await page.route("**/api/studio/reviews/fault-demo", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(initialReview),
    });
  });
  await page.route("**/api/studio/reviews/fault_demo_bad_link", async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...initialReview,
        revision: 2,
        content: body.content,
        validation: {
          ...initialReview.validation,
          issues: [],
          blockingCount: 0,
          canPublish: true,
        },
        history: [
          {
            historyId: 2,
            revision: 2,
            action: "edited",
            actorRole: body.actorRole,
            timestamp: "2026-12-26T12:01:00+00:00",
            before: initialReview.content,
            after: body.content,
            summary: body.summary,
          },
          ...initialReview.history,
        ],
      }),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "शिक्षक स्टूडियो" }).click();
  await page.getByLabel(/Local presenter token/).fill("ephemeral-test-token-value-123456");
  await page.getByRole("button", { name: "Open fault demo (wrong link)" }).click();

  await expect(page.getByText(/Viewable without simulation/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish as reviewed pack" })).toBeDisabled();

  await page.locator("#conn\\:wire_2\\:toId").selectOption("bulb_1");
  await page.getByRole("button", { name: "Mark resolved" }).click();
  await page.getByRole("button", { name: /Save revision/ }).click();

  await expect(page.getByText(/Saved revision 2/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish as reviewed pack" })).toBeDisabled();
  for (const box of await page.locator('.publish-gate-card .review-checkbox-row input[type="checkbox"]').all()) {
    await box.check();
  }
  await expect(page.getByRole("button", { name: "Publish as reviewed pack" })).toBeEnabled();
});

function buildMinimalPdfBuffer(label = "NCERT Ch 11 Vidyut 11.1") {
  const stream = `BT /F1 18 Tf 72 720 Td (${label}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [5 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((body, idx) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

test("publishes real cropped draft v1/v2, denies unauthenticated studio access, and reverts latest", async ({
  browser,
  page,
  request,
}) => {
  const studioToken = process.env.E2E_STUDIO_TOKEN;
  expect(studioToken && studioToken.length >= 24).toBeTruthy();
  const authHeaders = { Authorization: `Bearer ${studioToken}` };

  // 1) Upload real minimal PDF and extract a real crop via the real FastAPI + pypdfium2 worker.
  const uploadRes = await request.post("/api/studio/documents", {
    headers: authHeaders,
    multipart: {
      file: {
        name: "ncert_demo.pdf",
        mimeType: "application/pdf",
        buffer: buildMinimalPdfBuffer("Vidyut Fig 11.1"),
      },
    },
  });
  expect(uploadRes.status()).toBe(200);
  const { docId } = await uploadRes.json();

  const cropRes = await request.post(`/api/studio/documents/${docId}/crop`, {
    headers: authHeaders,
    data: { pageNumber: 1, box: [0.05, 0.05, 0.6, 0.3] },
  });
  expect(cropRes.status()).toBe(200);
  const cropData = await cropRes.json();
  expect(cropData.imageBase64.length).toBeGreaterThan(20);

  // Confirm live Ollama is honestly unavailable (503) or returns a real draft (200).
  const liveAttempt = await request.post("/api/studio/drafts", {
    headers: authHeaders,
    data: {
      docId,
      pageNumber: 1,
      box: [0.05, 0.05, 0.6, 0.3],
      nearbyContext: "विद्युत सेल और बल्ब",
      bypassCache: false,
    },
  });
  expect([200, 503]).toContain(liveAttempt.status());

  // Seed an unreviewed 2-part unfamiliar diagram carrying the real cropped PNG into the fresh DB.
  const draftId = "e2e_crop_review";
  const createRes = await request.post("/api/studio/reviews/from-draft", {
    headers: authHeaders,
    data: {
      draftId,
      provenance: "previously_generated_draft",
      source: {
        sourceDocId: docId,
        sourcePage: 1,
        printedPage: "196",
        figureRef: "11.1",
        edition: "local-upload",
        modelTag: "simulated-no-ollama",
        cropHashSha256: "b".repeat(64),
        allowedEvidenceRefs: ["crop:p1"],
        cropImageBase64: cropData.imageBase64,
      },
      content: {
        diagramStatus: "circuit_detected",
        overviewHi: "इस क्रॉप में दो भाग एक तार से जुड़े हैं।",
        parts: [
          {
            id: "cell_1",
            nameHi: "विद्युत सेल",
            nameEn: "Electric cell",
            kind: "cell",
            observedAppearance: "दो समानांतर रेखाएँ।",
            inferredPurposeHi: "परिपथ में विभवांतर बनाता है।",
            box: [0.1, 0.2, 0.25, 0.35],
            evidenceRefs: ["crop:p1"],
          },
          {
            id: "bulb_1",
            nameHi: "विद्युत बल्ब",
            nameEn: "Electric bulb",
            kind: "bulb",
            observedAppearance: "वृत्त और फिलामेंट।",
            inferredPurposeHi: "धारा गुजरने पर प्रकाश देता है।",
            box: [0.6, 0.2, 0.25, 0.35],
            evidenceRefs: ["crop:p1"],
          },
        ],
        connections: [
          {
            id: "conn_1",
            fromId: "cell_1",
            toId: "bulb_1",
            descriptionHi: "तार 1: ऊपर से जोड़ने वाला तार",
            certainty: "observed",
            evidenceRefs: ["crop:p1"],
          },
        ],
        unresolvedItems: [],
      },
    },
  });
  expect(createRes.status()).toBe(200);

  // 2) Teacher context: open Studio, rename part for v1, permit display artwork, publish v1.
  await page.goto("/");
  await page.getByRole("button", { name: "शिक्षक स्टूडियो" }).click();
  await page.getByLabel(/Local presenter token/).fill(studioToken);
  await page.getByRole("button", { name: "Load saved reviews" }).click();
  await page.getByRole("button", { name: "Open review" }).first().click();

  await page.locator("#part\\:cell_1\\:nameHi").fill("बैटरी सेल v1");
  await page.locator("#part\\:cell_1\\:nameEn").fill("Battery cell v1");
  await page.getByRole("button", { name: /Save revision/ }).click();
  await expect(page.getByText(/Saved revision 2/)).toBeVisible();

  for (const box of await page.locator('.publish-gate-card .review-checkbox-row input[type="checkbox"]').all()) {
    await box.check();
  }
  await page.getByRole("button", { name: "Publish as reviewed pack" }).click();
  await expect(page.getByText(/Published immutable pack pack_/)).toBeVisible();

  const openLearnerLink = page.getByRole("link", { name: "Open as learner" });
  const learnerHref = await openLearnerLink.getAttribute("href");
  expect(learnerHref).toMatch(/^\/\?pack=pack_[0-9a-f]{16}$/);
  expect(learnerHref).not.toContain(studioToken);

  // 3) Second fresh browser context WITHOUT any credentials or Studio token.
  const learnerContext = await browser.newContext();
  try {
    const deniedRes = await learnerContext.request.get("http://127.0.0.1:5174/api/studio/reviews");
    expect(deniedRes.status()).toBe(401);

    const learnerPage = await learnerContext.newPage();
    await learnerPage.addInitScript(() => {
      window.__learnerSpoken = [];
      class MockUtterance {
        constructor(text) {
          this.text = text;
        }
      }
      Object.defineProperty(window, "SpeechSynthesisUtterance", {
        value: MockUtterance,
        configurable: true,
      });
      Object.defineProperty(window, "speechSynthesis", {
        value: {
          getVoices: () => [{ name: "Test Hindi", lang: "hi-IN", default: true }],
          speak: (u) => window.__learnerSpoken.push(u.text),
          cancel: () => {},
          pause: () => {},
          resume: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
        },
        configurable: true,
      });
    });

    await learnerPage.goto(learnerHref);
    await expect(learnerPage.locator(".chapter-bar .provenance-badge")).toContainText("समीक्षित पाठ");
    // Unfamiliar 2-part crop renders authorised raster + semantic overlays, never the 4-part SVG template.
    await expect(learnerPage.locator("svg.diagram-svg")).toHaveCount(0);
    await expect(learnerPage.locator(".draft-overlay-wrap img.studio-crop-img")).toBeVisible();

    await learnerPage.getByRole("button", { name: /2\.\s*विद्युत बल्ब/ }).click();
    // Connected neighbour reflects renamed part immediately.
    await expect(learnerPage.locator(".neighbor-btn")).toContainText("बैटरी सेल v1");

    // Verify speech text includes the renamed neighbour name.
    await learnerPage.getByRole("switch", { name: /ऐप वाचन/ }).click();
    await learnerPage.getByRole("button", { name: "चलाएँ" }).click();
    const spoken = await learnerPage.evaluate(() => window.__learnerSpoken);
    expect(spoken[spoken.length - 1]).toContain("बैटरी सेल v1");

    // Verify explanation displays chapter, PDF page, review status, and source.
    await learnerPage.getByRole("button", { name: "व्याख्या दिखाएँ" }).click();
    await expect(learnerPage.locator(".explanation-meta")).toContainText("अध्याय 11: विद्युत");
    await expect(learnerPage.locator(".explanation-meta")).toContainText("PDF पृष्ठ 1");
    await expect(learnerPage.locator(".explanation-meta")).toContainText("11.1");
    await expect(learnerPage.locator(".explanation-meta")).toContainText("reviewed_pack");

    // Trace connection to the renamed part.
    await learnerPage.locator(".neighbor-btn").click();
    await expect(learnerPage.getByRole("heading", { level: 2, name: "बैटरी सेल v1" })).toBeVisible();

    // 4) Publish v2 in teacher context (renamed again, artwork NOT permitted -> spatial view unavailable).
    await page.locator("#part\\:cell_1\\:nameHi").fill("विद्युत सेल v2");
    await page.getByRole("button", { name: /Save revision/ }).click();
    await expect(page.getByText(/Saved revision 4/)).toBeVisible();
    const checkboxes = await page.locator('.publish-gate-card .review-checkbox-row input[type="checkbox"]').all();
    for (let i = 0; i < 4; i += 1) {
      await checkboxes[i].check();
    }
    // Uncheck display artwork checkbox (5th checkbox).
    await checkboxes[4].uncheck();
    await page.getByRole("button", { name: "Publish as reviewed pack" }).click();
    await expect(page.getByText(/Published immutable pack pack_.* v2\./)).toBeVisible();

    // Check immutable v1 AND new v2 in the unauthenticated learner context.
    await learnerPage.goto(`${learnerHref}&version=1`);
    await expect(learnerPage.getByRole("button", { name: /1\.\s*बैटरी सेल v1/ })).toBeVisible();
    await expect(learnerPage.locator(".draft-overlay-wrap img.studio-crop-img")).toBeVisible();

    await learnerPage.goto(`${learnerHref}&version=2`);
    await expect(learnerPage.getByRole("button", { name: /1\.\s*विद्युत सेल v2/ })).toBeVisible();
    await expect(learnerPage.getByText("स्थानिक दृश्य उपलब्ध नहीं है")).toBeVisible();

    // 5) Revert latest pointer to v1 without rewriting v2.
    await page.getByRole("button", { name: "Revert latest to v1" }).click();
    await expect(page.getByText(/Reverted latest pointer.*to v1/)).toBeVisible();

    await learnerPage.goto(learnerHref);
    await expect(learnerPage.getByRole("button", { name: /1\.\s*बैटरी सेल v1/ })).toBeVisible();
    await learnerPage.goto(`${learnerHref}&version=2`);
    await expect(learnerPage.getByRole("button", { name: /1\.\s*विद्युत सेल v2/ })).toBeVisible();
  } finally {
    await learnerContext.close();
  }
});

test("improve extraction compares native PDF text and optional OCR with heuristic flags", async ({
  page,
}) => {
  const tinyPngB64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=";
  const fakeDocId = "2".repeat(32);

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
        extractedText: "R = 5 और अ\ufffd",
        textQuality: "possible_garbled",
        textWarning: "Warning: garbled glyph.",
      }),
    });
  });
  await page.route(`**/api/studio/documents/${fakeDocId}/ocr`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ok",
        extractionMethod: "marker_surya_local",
        pageNumber: 1,
        elapsedSeconds: 0.75,
        blocks: [
          {
            id: "b1",
            blockType: "Text",
            text: "प्रतिरोध R = 12.5 Ω, शक्ति = 10^2 W",
            box: [0.1, 0.2, 0.5, 0.1],
            pageNumber: 1,
            extractionMethod: "marker_surya_local",
          },
        ],
        combinedText: "प्रतिरोध R = 12.5 Ω, शक्ति = 10^2 W",
        flags: [
          {
            code: "suspicious_exponent",
            severity: "warning",
            message: "Possible flattened power/exponent (e.g. 10^-3 or m/s2); check superscript visually.",
            sample: "10^2",
          },
        ],
        heuristicNote:
          "These flags are heuristics only — they cannot prove extraction accuracy. Compare every Hindi label, decimal point, power, and unit against the original PDF page.",
        message: null,
      }),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "शिक्षक स्टूडियो" }).click();
  await page.getByLabel(/Local presenter token/).fill("ephemeral-test-token-value-123456");
  await page.getByLabel(/Select approved PDF/).setInputFiles({
    name: "hindi_page.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await page.getByRole("button", { name: "Upload PDF" }).click();
  await expect(page.getByRole("button", { name: "Improve extraction" })).toBeVisible();

  await page.getByRole("button", { name: "Improve extraction" }).click();
  await expect(page.locator(".ocr-compare-grid")).toContainText("R = 5");
  await expect(page.locator(".ocr-compare-grid")).toContainText("प्रतिरोध R = 12.5 Ω");
  await expect(page.locator(".ocr-compare-grid")).toContainText("heuristics only");

  await page.getByRole("button", { name: "Use OCR text" }).click();
  await expect(page.getByText("Active extraction method for this region: marker_surya_local")).toBeVisible();

  await page.getByRole("button", { name: "Keep native PDF text" }).click();
  await expect(page.getByText("Active extraction method for this region: native_pdf")).toBeVisible();

  await page.getByRole("button", { name: "Confirm manual transcription" }).click();
  await expect(page.getByText("Active extraction method for this region: manual_transcription")).toBeVisible();
});

function buildMinimalWavBuffer() {
  const sampleCount = 2205;
  const dataSize = sampleCount * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(22050, 24);
  buf.writeUInt32LE(44100, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

test("plays reviewed Hindi WAV clip without browser speech engine and flags incomplete narration", async ({
  page,
}) => {
  const wavBuf = buildMinimalWavBuffer();
  const samplePackWithAudio = {
    id: "pack_1111222233334444",
    schemaVersion: "1.0",
    version: "2.0.0",
    titleHi: "समीक्षित ऑडियो पाठ",
    titleEn: "Reviewed Audio Lesson",
    source: "Teacher-supplied local PDF · PDF page 1",
    provenance: "reviewed_pack",
    overviewHi: "समीक्षित ऑडियो परिचय।",
    chapter: "कक्षा 10 विज्ञान · अध्याय 11: विद्युत",
    sourcePage: 1,
    reviewStatus: "human_reviewed",
    isOriginalDemo: false,
    diagram: {
      id: "diagram_pack_audio_v2",
      titleHi: "ऑडियो आरेख",
      altHi: "सेल और बल्ब",
      layoutMode: "accessible_list_only",
      parts: [
        {
          id: "cell_1",
          kind: "cell",
          nameHi: "विद्युत सेल",
          nameEn: "Electric cell",
          explanationHi: "विभवांतर बनाता है।",
          box: [0.1, 0.2, 0.2, 0.2],
        },
      ],
      links: [],
      traversal: ["cell_1"],
    },
    assets: [
      {
        id: "audio_part_cell_1",
        kind: "audio",
        path: "/api/packs/pack_1111222233334444/versions/2/assets/asset_aabbccddeeff0011",
        altHi: "समीक्षित हिन्दी ऑडियो",
        mediaType: "audio/wav",
        byteLength: wavBuf.length,
        clipId: "part_cell_1",
        sourceType: "human_recording",
      },
    ],
    audioCoverage: {
      essentialClipIds: ["overview", "part_cell_1"],
      availableEssentialClipIds: ["part_cell_1"],
      missingEssentialClipIds: ["overview"],
      completeOfflineNarration: false,
      sourceSummary: "human_recording",
    },
  };

  await page.addInitScript(() => {
    Object.defineProperty(window, "speechSynthesis", {
      value: undefined,
      configurable: true,
    });
  });
  await page.route("**/api/packs", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: samplePackWithAudio.id,
          schemaVersion: "1.0",
          version: "2.0.0",
          titleHi: samplePackWithAudio.titleHi,
          titleEn: samplePackWithAudio.titleEn,
          source: samplePackWithAudio.source,
          provenance: "reviewed_pack",
          overviewHi: samplePackWithAudio.overviewHi,
          partCount: 1,
          latestVersion: 2,
          isOriginalDemo: false,
        },
      ]),
    });
  });
  await page.route(`**/api/packs/${samplePackWithAudio.id}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(samplePackWithAudio),
    });
  });
  await page.route(`**/api/packs/${samplePackWithAudio.id}/versions`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([]),
    });
  });
  await page.route(
    "**/api/packs/pack_1111222233334444/versions/2/assets/asset_aabbccddeeff0011",
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "audio/wav",
        body: wavBuf,
      });
    }
  );

  await page.goto(`/?pack=${samplePackWithAudio.id}`);
  await page.getByRole("button", { name: "पाठ शुरू करें" }).click();

  await expect(page.getByText(/अधूरा ऑफ़लाइन ऑडियो/)).toBeVisible();
  await expect(page.getByText(/स्रोत: समीक्षित स्थानीय ऑडियो/)).toBeVisible();

  await page.getByRole("switch", { name: /ऐप वाचन/ }).click();
  await page.getByRole("button", { name: "चलाएँ" }).click();
  await expect(page.getByText(/अभी चल रहा:.*विद्युत सेल/)).toBeVisible();
});

test("optional spatial mode, Where am I?, no vibration, pointer cancel, and rotation work safely", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "vibrate", {
      value: undefined,
      configurable: true,
    });
  });

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");

  // Touch-free navigation and Where am I? work while spatial mode stays OFF.
  await expect(page.getByRole("switch", { name: /स्थानिक मोड/ })).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("switch", { name: /कंपन संकेत/ })).toBeDisabled();
  await expect(page.getByText(/ब्रेल या वास्तविक स्पर्श आरेख का विकल्प नहीं/)).toBeVisible();

  await page.getByRole("button", { name: "पाठ शुरू करें" }).click();
  await page.getByRole("button", { name: "मैं कहाँ हूँ?" }).click();
  await expect(page.locator(".picker-card .audio-active-line")).toContainText("अनदेखे भाग:");

  // Enable optional spatial mode, trigger pointerdown + pointercancel safely, rotate viewport.
  await page.getByRole("switch", { name: /स्थानिक मोड/ }).click();
  await expect(page.getByRole("switch", { name: /स्थानिक मोड/ })).toHaveAttribute("aria-checked", "true");

  const surface = page.locator(".spatial-surface-active").first();
  const box = await surface.boundingBox();
  expect(box).not.toBeNull();
  // Dispatch pointer over bottom-left area (ammeter_1) then cancel cleanly.
  await surface.dispatchEvent("pointerdown", {
    pointerId: 1,
    clientX: box.x + box.width * 0.23,
    clientY: box.y + box.height * 0.74,
  });
  await expect(page.getByRole("heading", { level: 2, name: "एमीटर" })).toBeVisible();
  await surface.dispatchEvent("pointercancel", { pointerId: 1 });

  // Rotate to landscape 800x360 with zero horizontal page scrolling.
  await page.setViewportSize({ width: 800, height: 360 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("predict and try switch experiment supports skip, open, trace break, close, reset, and zero audio overlap", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__expSpeech = { cancels: 0, spoken: [] };
    class MockUtterance {
      constructor(text) {
        this.text = text;
      }
    }
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: MockUtterance,
      configurable: true,
    });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        getVoices: () => [{ name: "Test Hindi", lang: "hi-IN", default: true }],
        speak: (u) => window.__expSpeech.spoken.push(u.text),
        cancel: () => {
          window.__expSpeech.cancels += 1;
        },
        pause: () => {},
        resume: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      configurable: true,
    });
  });

  await page.goto("/");
  await expect(page.getByText("स्विच खोलने पर बल्ब का क्या होगा?")).toBeVisible();

  // Keyboard-only skip reveals controls and keeps initial qualitative lit state.
  await page.getByRole("button", { name: "पता नहीं / छोड़ें" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".experiment-lamp-line")).toContainText("जल रहा है");
  await expect(page.locator("svg.diagram-svg .sym-circle-lit")).toHaveCount(1);

  // Open key: lamp goes off, plug disappears, break line appears, explanation says no steady current.
  await page.getByRole("button", { name: "कुंजी खोलें" }).click();
  await expect(page.locator(".experiment-lamp-line")).toContainText("बुझा हुआ है");
  await expect(page.locator(".experiment-status-box .explanation")).toContainText(
    "कोई स्थिर विद्युत धारा नहीं बहती"
  );
  await expect(page.locator("svg.diagram-svg .sym-key-plug")).toHaveCount(0);
  await expect(page.locator("svg.diagram-svg .sym-open-break")).toHaveCount(1);
  await expect(page.locator("svg.diagram-svg .sym-circle-lit")).toHaveCount(0);

  // Trace path stops at the open key break.
  await page.getByRole("button", { name: "पथ जांचें" }).click();
  await expect(page.locator(".experiment-status-box .audio-active-line")).toContainText(
    "खुली कुंजी पर पथ रुक गया"
  );

  // Opening cancels prior audio (no audio overlap).
  const cancels = await page.evaluate(() => window.__expSpeech.cancels);
  expect(cancels).toBeGreaterThanOrEqual(2);

  // Close key lights bulb again, then Reset restores prediction prompt.
  await page.getByRole("button", { name: "कुंजी बंद करें" }).click();
  await expect(page.locator(".experiment-lamp-line")).toContainText("जल रहा है");
  await expect(page.locator("svg.diagram-svg .sym-circle-lit")).toHaveCount(1);

  await page.locator(".experiment-card").getByRole("button", { name: "रीसेट करें", exact: true }).click();
  await expect(page.getByRole("button", { name: "बल्ब बुझ जाएगा" })).toBeVisible();
});

test("sonified V-I graph demonstrates 0.4 A, 2 V readout and trend navigation using buttons alone", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 2, name: /V–I/ })).toBeVisible();
  await expect(page.locator(".graph-card .provenance-badge")).toContainText("मूल उदाहरण");

  // Silent mode toggle keeps text readout usable without Web Audio tones.
  await page.getByRole("switch", { name: /मौन मोड/ }).click();

  // Navigate to index 2 (0.4 A, 2 V) strictly via Next point button.
  await page.getByRole("button", { name: "अगला बिंदु" }).click();
  await page.getByRole("button", { name: "अगला बिंदु" }).click();
  await expect(page.locator(".graph-card .audio-active-line")).toContainText("0.4 A");
  await expect(page.locator(".graph-card .audio-active-line")).toContainText("2 V");
  await expect(page.locator(".graph-row-active")).toContainText("0.4 A");
  await expect(page.locator(".graph-row-active")).toContainText("2 V");

  // Replay summary confirms rising trend agrees with table shape.
  await page.getByRole("button", { name: "सारांश दोहराएँ" }).click();
  await expect(page.locator(".graph-card .audio-active-line")).toContainText("बढ़ता रुझान");

  // Stop & Previous point work cleanly via buttons alone.
  await page.locator(".graph-card").getByRole("button", { name: "बंद करें" }).click();
  await page.getByRole("button", { name: "पिछला बिंदु" }).click();
  await expect(page.locator(".graph-card .audio-active-line")).toContainText("0.2 A");
});

test("MathStep navigates operator order, fraction, exponent, 0 ohm, no voice, and offline", async ({
  page,
}) => {
  // Remove browser speechSynthesis and block all non-loopback network requests.
  await page.addInitScript(() => {
    delete window.speechSynthesis;
    window.SpeechSynthesisUtterance = undefined;
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") {
      return route.continue();
    }
    return route.abort();
  });

  await page.goto("/");
  const mathCard = page.locator(".math-card");
  await expect(mathCard.getByRole("heading", { level: 2 })).toBeVisible();
  await expect(mathCard.locator("math")).toBeVisible();
  await expect(mathCard.locator(".math-plain-fallback")).toContainText("V = I × R");

  // Operator order traversal: root -> V -> (I × R) -> I -> R -> parent -> parent.
  await mathCard.getByRole("button", { name: "पद में प्रवेश करें" }).click();
  await expect(mathCard.locator(".math-term-heading")).toContainText("V");
  await mathCard.getByRole("button", { name: "अगला सहपद" }).click();
  await expect(mathCard.locator(".math-term-heading")).toContainText("I × R");
  await mathCard.getByRole("button", { name: "पद में प्रवेश करें" }).click();
  await expect(mathCard.locator(".math-term-heading")).toContainText("I");
  await mathCard.getByRole("button", { name: "अगला सहपद" }).click();
  await expect(mathCard.locator(".math-term-heading")).toContainText("R");
  await mathCard.getByRole("button", { name: "मूल पद पर लौटें" }).click();
  await expect(mathCard.locator(".math-term-heading")).toContainText("I × R");
  await mathCard.getByRole("button", { name: "मूल पद पर लौटें" }).click();
  await expect(mathCard.locator(".math-term-heading")).toContainText("पूरा समीकरण");

  // Fraction reading (I = Q / t): numerator Q then denominator t.
  await mathCard.getByRole("button", { name: /I = Q \/ t/ }).click();
  await expect(mathCard.locator("math mfrac")).toHaveCount(1);
  await mathCard.getByRole("button", { name: "पद में प्रवेश करें" }).click();
  await mathCard.getByRole("button", { name: "अगला सहपद" }).click();
  await mathCard.getByRole("button", { name: "पद में प्रवेश करें" }).click();
  await expect(mathCard.locator(".math-status-line")).toContainText("अंश");
  await mathCard.getByRole("button", { name: "अगला सहपद" }).click();
  await expect(mathCard.locator(".math-status-line")).toContainText("हर");

  // Original labelled power example (P_R = I² × R): distinct subscript and exponent nodes.
  await mathCard.getByRole("button", { name: /P_R = I² × R/ }).click();
  await expect(mathCard.locator(".provenance-badge")).toContainText("मूल उदाहरण");
  await expect(mathCard.locator("math msub")).toHaveCount(1);
  await expect(mathCard.locator("math msup")).toHaveCount(1);
  await mathCard.getByRole("button", { name: "पद में प्रवेश करें" }).click();
  await expect(mathCard.locator(".math-term-heading")).toContainText("उप-चिह्न");
  await mathCard.getByRole("button", { name: "अगला सहपद" }).click();
  await mathCard.getByRole("button", { name: "पद में प्रवेश करें" }).click();
  await mathCard.getByRole("button", { name: "अगला सहपद" }).click();
  await mathCard.getByRole("button", { name: "मूल पद पर लौटें" }).click();
  await mathCard.getByRole("button", { name: "पद में प्रवेश करें" }).click();
  await mathCard.getByRole("button", { name: "पद में प्रवेश करें" }).click();
  await mathCard.getByRole("button", { name: "अगला सहपद" }).click();
  await expect(mathCard.locator(".math-status-line")).toContainText("घातांक");

  // Hearing whole equation without browser voice keeps Hindi phrase & honest message visible.
  await mathCard.getByRole("button", { name: "पूरा समीकरण सुनें" }).click();
  await expect(mathCard.locator(".math-status-line")).toContainText("सबस्क्रिप्ट");

  // Deterministic worked example: 6 V / 3 ohm = 2 A, division by zero, negative resistance, reset.
  await expect(mathCard.locator(".math-calc-result")).toContainText("6 वोल्ट ÷ 3 ओम = 2 एम्पियर");
  await mathCard.getByLabel("प्रतिरोध R (ओम, Ω)").fill("0");
  await mathCard.getByRole("button", { name: "धारा निकालें (I = V / R)" }).click();
  await expect(mathCard.getByRole("alert")).toContainText("शून्य प्रतिरोध");

  await mathCard.getByLabel("प्रतिरोध R (ओम, Ω)").fill("-2");
  await mathCard.getByRole("button", { name: "धारा निकालें (I = V / R)" }).click();
  await expect(mathCard.getByRole("alert")).toContainText("अमान्य प्रतिरोध");

  await mathCard.getByRole("button", { name: "6 V, 3 Ω पर रीसेट करें" }).click();
  await expect(mathCard.locator(".math-calc-result")).toContainText("2 एम्पियर");
});

test("Practice supports no-network question, wrong answer + hint, retry scoring, and reset", async ({
  page,
}) => {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") {
      return route.continue();
    }
    return route.abort();
  });

  await page.goto("/");
  const practiceCard = page.locator(".practice-card");
  await expect(practiceCard.locator(".status-chip-student")).toContainText("छात्र दृश्य");
  await expect(practiceCard.locator(".provenance-badge")).toContainText("मूल डेमो अभ्यास");

  // Select wrong option using native radio control and Check answer.
  await practiceCard.getByRole("radio", { name: "बल्ब की चमक का रंग" }).check();
  await practiceCard.getByRole("button", { name: "उत्तर जाँचें" }).click();
  await expect(practiceCard.getByRole("alert")).toContainText("यह सही नहीं है");
  await expect(practiceCard.locator(".practice-score-grid")).toContainText("पहली बार सही: 0 / 1");
  await expect(practiceCard.getByText(/परिपथ का भाग: एमीटर/)).toBeVisible();
  await expect(practiceCard.getByRole("button", { name: "समतुल्य अभ्यास प्रश्न आज़माएँ" })).toBeVisible();

  // Request hint & switch to simpler explanation level.
  await practiceCard.getByRole("button", { name: "संकेत लें" }).click();
  await expect(practiceCard.locator(".audio-active-line")).toContainText("संकेत लें");
  await practiceCard.getByRole("button", { name: "सरल व्याख्या" }).click();

  // Retry with the correct answer: first-attempt score MUST stay 0 / 1 while retries count 1 (correct: 1).
  await practiceCard.getByRole("radio", { name: "विद्युत धारा (एम्पियर में)" }).check();
  await practiceCard.getByRole("button", { name: "उत्तर जाँचें" }).click();
  await expect(practiceCard.locator(".practice-score-grid")).toContainText("पहली बार सही: 0 / 1");
  await expect(practiceCard.locator(".practice-score-grid")).toContainText("दोबारा प्रयास: 1 (सही: 1)");

  // Shared-phone reset clears local progress back to 0 / 0.
  await practiceCard.getByRole("button", { name: "प्रगति रीसेट करें (साझा फ़ोन)" }).click();
  await expect(practiceCard.locator(".practice-score-grid")).toContainText("पहली बार सही: 0 / 0");
  await expect(practiceCard.locator(".practice-score-grid")).toContainText("दोबारा प्रयास: 0 (सही: 0)");
});

test("Review workspace shows distinct Generation and Teacher edit statuses for practice draft", async ({
  page,
}) => {
  await page.route("**/api/studio/reviews/*/practice/draft", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        draftId: "prac_mock_1",
        status: "ready_for_review",
        provenance: "live_ai_draft",
        modelTag: "qwen3-vl:2b",
        elapsedSeconds: 0.42,
        generatedAt: "2026-12-27T15:00:00+00:00",
        repairAttempted: false,
        allowedEvidenceRefs: ["cell_1"],
        arithmeticChecksPassed: 1,
        draft: {
          overviewHi: "अभ्यास परिचय।",
          explanationStandardHi: "मानक व्याख्या।",
          explanationSimpleHi: "सरल व्याख्या।",
          workedExample: {
            titleHi: "6 V और 3 Ω",
            problemHi: "धारा ज्ञात करें।",
            stepsHi: ["I = 6 / 3 = 2 A"],
            answerHi: "2 A",
            unit: "A",
            sourceRefs: ["cell_1"],
          },
          questions: [
            {
              id: "q_gen_1",
              concept: "ammeter_role",
              questionHi: "एमीटर क्या मापता है?",
              options: [
                { id: "a", textHi: "विद्युत धारा" },
                { id: "b", textHi: "तापमान" },
              ],
              correctOptionId: "a",
              explanationHi: "एमीटर विद्युत धारा मापता है।",
              simpleExplanationHi: "एमीटर धारा मापता है।",
              hintHi: "सेल के पास लगे एमीटर को देखें।",
              sourceRefs: ["cell_1"],
            },
          ],
          sourceRefs: ["cell_1"],
        },
      }),
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "शिक्षक स्टूडियो" }).click();
  await page.getByLabel(/Local presenter token/).fill(process.env.E2E_STUDIO_TOKEN || "");
  await page.getByRole("button", { name: "Open fault demo (wrong link)" }).click();
  await expect(page.locator("#practice-section .status-chip-teacher")).toContainText("Teacher edit");

  await page.getByRole("button", { name: "Generate practice draft (local AI)" }).click();
  await expect(page.locator("#practice-section .status-chip-generation")).toContainText(
    "Generation: live_ai_draft"
  );
  await page.getByRole("button", { name: "Copy draft into review editor" }).click();
  await expect(page.locator("#practice-section")).toContainText("q_gen_1");
});

test("Tutor handles opt-in, ammeter query, outside chapter, backend unavailable, and offline FAQ", async ({
  page,
}) => {
  await page.goto("/");
  const tutorCard = page.locator(".tutor-card");
  await expect(tutorCard.getByRole("heading", { level: 2 })).toBeVisible();
  await expect(tutorCard.locator(".tutor-faq-badge")).toContainText("लाइव AI नहीं");

  // Input stays disabled until explicit opt-in checkbox is checked.
  const input = tutorCard.locator("#tutor-question-input");
  await expect(input).toBeDisabled();
  await tutorCard.getByRole("checkbox").check();
  await expect(input).toBeEnabled();

  // Direct approved fact query: "एमीटर क्या मापता है?"
  await input.fill("एमीटर क्या मापता है?");
  await tutorCard.getByRole("button", { name: "समीक्षित स्रोतों से पूछें" }).click();
  await expect(tutorCard.locator(".tutor-response-box")).toContainText("एमीटर विद्युत धारा मापता है");
  await expect(tutorCard.locator(".tutor-response-box")).toContainText("part_ammeter_1");

  // Question outside the chapter returns honest unsupported response + suggested topics.
  await input.fill("मंगल ग्रह पर पानी कब मिला?");
  await tutorCard.getByRole("button", { name: "समीक्षित स्रोतों से पूछें" }).click();
  await expect(tutorCard.locator(".tutor-response-box")).toContainText("स्रोत समर्थन अपर्याप्त");
  await expect(tutorCard.locator(".tutor-response-box")).toContainText("विद्युत सेल");

  // Simulate backend unavailability (503): shows honest error, offline FAQ & reading stay usable.
  await page.route("**/api/tutor", async (route) => {
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ detail: "Ollama offline" }),
    });
  });
  await input.fill("एमीटर क्या मापता है?");
  await tutorCard.getByRole("button", { name: "समीक्षित स्रोतों से पूछें" }).click();
  await expect(tutorCard.getByRole("alert")).toContainText("ट्यूटर अभी अनुपलब्ध है");

  // Offline FAQ expands distinctly labelled as NOT live AI, and main lesson reading works unblocked.
  await tutorCard.locator(".tutor-faq-box button").first().click();
  await expect(tutorCard.locator(".tutor-faq-answer")).toContainText("लाइव AI नहीं");
  await page.getByRole("button", { name: "पाठ शुरू करें" }).click();
  await expect(page.getByRole("heading", { level: 2, name: /विद्युत सेल/ })).toBeVisible();
});

test("Offline manager installs pack, survives corrupt upgrade, works offline, and removes cleanly", async ({
  page,
}) => {
  await page.goto("/");
  const offlineCard = page.locator(".offline-card");
  await expect(offlineCard).toBeVisible();

  // Install original demo v1 offline into IndexedDB.
  await offlineCard.getByRole("button", { name: "पाठ ऑफ़लाइन सहेजें" }).click();
  await expect(offlineCard).toContainText("केवल पाठ + आरेख");
  await expect(offlineCard).toContainText("v1");

  // Confirm NO private teacher data exists in IndexedDB or Cache Storage.
  const teacherLeakCheck = await page.evaluate(async () => {
    const req = indexedDB.open("sparshstem_offline_v1", 1);
    const records = await new Promise((resolve) => {
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("installed_packs", "readonly");
        const getAll = tx.objectStore("installed_packs").getAll();
        getAll.onsuccess = () => {
          db.close();
          resolve(getAll.result || []);
        };
      };
      req.onerror = () => resolve([]);
    });
    const text = JSON.stringify(records);
    return {
      count: records.length,
      hasTeacherKey: /studioToken|rawPdf|reviewNotes|sourceDocId|draftId/.test(text),
    };
  });
  expect(teacherLeakCheck.count).toBe(1);
  expect(teacherLeakCheck.hasTeacherKey).toBe(false);

  // Simulate corrupt/interrupted v2 upgrade (SHA-256 mismatch) -> v1 must survive untouched.
  await page.route("**/api/packs/vidyut-demo-simple-circuit/versions/1/manifest", async (route) => {
    const real = await route.fetch();
    const json = await real.json();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...json, packSha256: "0".repeat(64) }),
    });
  });
  await offlineCard.getByRole("button", { name: "ऑफ़लाइन प्रति अपडेट करें" }).click();
  await expect(offlineCard.getByRole("alert")).toContainText("SHA-256 mismatch");
  await expect(offlineCard).toContainText("v1");

  // Simulate API stopped/offline and reload: cold start serves installed v1 copy immediately.
  await page.unroute("**/api/packs/vidyut-demo-simple-circuit/versions/1/manifest");
  await page.route("**/api/**", (route) => route.abort());
  await page.reload();
  await expect(page.locator(".offline-card")).toContainText("इंस्टॉल की गई ऑफ़लाइन प्रति");

  // Circuit, switch reset, graph, math, and practice all work with backend aborted.
  await page.getByRole("button", { name: "पाठ शुरू करें" }).click();
  await expect(page.getByRole("heading", { level: 2, name: /विद्युत सेल/ })).toBeVisible();
  await page.getByRole("button", { name: "पता नहीं / छोड़ें" }).click();
  await page.locator(".experiment-card").getByRole("button", { name: "रीसेट करें", exact: true }).click();
  await expect(page.locator(".graph-card")).toContainText("5 Ω");
  await expect(page.locator(".math-card .math-plain-fallback")).toContainText("V = I × R");
  await page.locator(".practice-card").getByRole("radio", { name: "विद्युत धारा (एम्पियर में)" }).check();
  await page.locator(".practice-card").getByRole("button", { name: "उत्तर जाँचें" }).click();
  await expect(page.locator(".practice-card")).toContainText("सही उत्तर");

  // Remove installed pack -> reloading offline lands in honest no-pack error state.
  await page.locator(".offline-card").getByRole("button", { name: "सहेजा गया पाठ हटाएँ" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "पाठ लोड नहीं हो सका" })).toBeVisible();
  await expect(page.getByRole("button", { name: "दोबारा प्रयास करें" })).toBeVisible();
});

test("Chapter index publishes multi-page pack with section jump, resume, and offline reopen", async ({
  page,
  request,
}) => {
  const token = process.env.E2E_STUDIO_TOKEN || "";
  const headers = { Authorization: `Bearer ${token}` };

  // Create a 2-page chapter job with educator expected elements = 4 (partial!).
  const jobResp = await request.post("http://127.0.0.1:8010/api/studio/chapters", {
    headers,
    data: {
      docId: "e2e_ch11_doc",
      titleHi: "अध्याय 11: विद्युत (चयनित गतिविधियाँ)",
      titleEn: "Chapter 11: Vidyut (Selected activities)",
      totalPages: 2,
      educatorExpectedElements: 4,
    },
  });
  expect(jobResp.ok()).toBe(true);
  const job = await jobResp.json();
  const jobId = job.jobId;

  // Queue & approve circuit (p1), graph (p2), and equation (p2).
  await request.post(`http://127.0.0.1:8010/api/studio/chapters/${jobId}/regions`, {
    headers,
    data: { regionId: "c1", pageNumber: 1, kind: "circuit", titleHi: "सरल परिपथ", box: [0.1, 0.1, 0.8, 0.3], readingOrder: 1 },
  });
  await request.post(`http://127.0.0.1:8010/api/studio/chapters/${jobId}/regions`, {
    headers,
    data: { regionId: "g1", pageNumber: 2, kind: "graph", titleHi: "V–I आरेख", box: [0.1, 0.2, 0.7, 0.3], readingOrder: 2 },
  });
  await request.post(`http://127.0.0.1:8010/api/studio/chapters/${jobId}/regions`, {
    headers,
    data: { regionId: "e1", pageNumber: 2, kind: "equation", titleHi: "ओम का नियम", box: [0.1, 0.6, 0.7, 0.2], readingOrder: 3 },
  });

  const samplePack = await (await request.get("http://127.0.0.1:8010/api/packs/vidyut-demo-simple-circuit")).json();
  await request.post(`http://127.0.0.1:8010/api/studio/chapters/${jobId}/regions/c1/approve`, {
    headers,
    data: { payload: samplePack.diagram },
  });
  await request.post(`http://127.0.0.1:8010/api/studio/chapters/${jobId}/regions/g1/approve`, {
    headers,
    data: {
      payload: {
        titleHi: "5 Ω V–I आरेख (पृष्ठ 2)",
        xLabelHi: "धारा (I)",
        yLabelHi: "विभवांतर (V)",
        xUnitEn: "A",
        yUnitEn: "V",
        points: [[0, 0], [0.2, 1], [0.4, 2], [0.6, 3]],
        slopeDirection: "increasing",
        isQualitative: false,
        provenance: "reviewed_pack",
        summaryHi: "धारा बढ़ने पर विभवांतर बढ़ता है।",
      },
    },
  });
  await request.post(`http://127.0.0.1:8010/api/studio/chapters/${jobId}/regions/e1/approve`, {
    headers,
    data: {
      payload: {
        titleHi: "ओम का नियम (पृष्ठ 2)",
        mathml: "<math><mi>V</mi><mo>=</mo><mi>I</mi><mo>×</mo><mi>R</mi></math>",
        spokenHi: "वी बराबर आई गुणा आर।",
        provenance: "reviewed_pack",
      },
    },
  });

  const pubResp = await request.post(`http://127.0.0.1:8010/api/studio/chapters/${jobId}/publish`, {
    headers,
    data: { overviewHi: "अध्याय 11 की चयनित गतिविधियाँ।", approvalConfirmed: true },
  });
  expect(pubResp.ok()).toBe(true);
  const pub = await pubResp.json();
  expect(pub.coverage.scopeLabelEn).toBe("Selected activities from Chapter 11");

  // Open as learner, check partial scope label, page evidence, jump, resume, and offline reopen.
  await page.goto(`/?pack=${pub.packId}`);
  const secCard = page.locator(".section-jump-card");
  await expect(secCard).toContainText("अध्याय 11 से चयनित गतिविधियाँ");
  await expect(secCard).toContainText("सरल परिपथ (p1)");
  await expect(secCard).toContainText("V–I आरेख (p2)");
  await expect(secCard).toContainText("ओम का नियम (p2)");
  await secCard.getByRole("button", { name: /V–I आरेख \(p2\)/ }).click();
  await expect(secCard.getByRole("button", { name: /पिछले अनुभाग पर लौटें/ })).toBeVisible();

  await page.locator(".offline-card").getByRole("button", { name: "पाठ ऑफ़लाइन सहेजें" }).click();
  await expect(page.locator(".offline-card")).toContainText("v1");

  await page.route("**/api/**", (route) => route.abort());
  await page.reload();
  await expect(page.locator(".offline-card")).toContainText("इंस्टॉल की गई ऑफ़लाइन प्रति");
  await expect(page.locator(".section-jump-card")).toContainText("अध्याय 11 से चयनित गतिविधियाँ");
  await expect(page.locator(".graph-card")).toContainText("5 Ω");
  await expect(page.locator(".math-card")).toContainText("V = I × R");
});

test("axe audit passes serious/critical rules, 360px/200% zoom, no audio/vibration, and clear phone", async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 800 },
    reducedMotion: "reduce",
    contrast: "more",
    serviceWorkers: "block",
  });
  try {
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      delete window.speechSynthesis;
      window.SpeechSynthesisUtterance = undefined;
      Object.defineProperty(navigator, "vibrate", { value: undefined, configurable: true });
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // Automated axe-core scan is a regression guard, NOT full accessibility certification.
    const overviewScan = await new AxeBuilder({ page }).analyze();
    const severeOverview = overviewScan.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical"
    );
    expect(severeOverview).toEqual([]);

    await page.getByRole("button", { name: "पाठ शुरू करें" }).click();
    await page.setViewportSize({ width: 640, height: 400 }); // ~200% zoom equivalent
    const hasHScroll = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasHScroll).toBe(false);

    const startedScan = await new AxeBuilder({ page }).analyze();
    const severeStarted = startedScan.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical"
    );
    expect(severeStarted).toEqual([]);

    // Install pack + write local keys, then verify "Clear this phone" removes everything.
    await page.locator(".offline-card").getByRole("button", { name: "पाठ ऑफ़लाइन सहेजें" }).click();
    await expect(page.locator(".offline-card")).toContainText("v1");
    await page.evaluate(() => {
      localStorage.setItem("sparshstem.practiceProgress.v1", '{"firstAttempts":{"q":true},"retries":{}}');
      localStorage.setItem("sparshstem.lastSection.v1", '{"vidyut-demo-simple-circuit":"sec_1"}');
      localStorage.setItem("sparshstem.audioPrefs.v1", '{"narrationEnabled":true,"rate":1.25}');
    });

    await page.locator(".offline-card").getByRole("button", { name: "इस फ़ोन का पूरा डेटा साफ़ करें" }).click();
    await expect(page.locator(".offline-card")).toContainText("पाठ ऑफ़लाइन सहेजें");

    const leftovers = await page.evaluate(async () => {
      const req = indexedDB.open("sparshstem_offline_v1", 1);
      const count = await new Promise((resolve) => {
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction("installed_packs", "readonly");
          const getAll = tx.objectStore("installed_packs").getAll();
          getAll.onsuccess = () => {
            db.close();
            resolve((getAll.result || []).length);
          };
        };
        req.onerror = () => resolve(-1);
      });
      return {
        practice: localStorage.getItem("sparshstem.practiceProgress.v1"),
        lastSection: localStorage.getItem("sparshstem.lastSection.v1"),
        audioPrefs: localStorage.getItem("sparshstem.audioPrefs.v1"),
        installedCount: count,
      };
    });
    expect(leftovers).toEqual({
      practice: null,
      lastSection: null,
      audioPrefs: null,
      installedCount: 0,
    });
  } finally {
    await ctx.close();
  }
});

test("Practice optional evaluation mode locks hints and feedback until both conditions finish", async ({
  page,
}) => {
  await page.goto("/");
  const practiceCard = page.locator(".practice-card");

  // Normal practice still allows hints & immediate checks when evaluation mode is OFF.
  await expect(practiceCard.getByRole("button", { name: "संकेत लें" })).toBeEnabled();

  // Turn ON local-only evaluation mode -> hints lock, status stays honest, feedback deferred.
  await practiceCard.getByRole("checkbox", { name: /मूल्यांकन मोड/ }).check();
  await expect(practiceCard).toContainText("No participant results yet");
  await expect(practiceCard.getByRole("button", { name: "संकेत लें" })).toBeDisabled();

  await practiceCard.getByRole("radio", { name: "विद्युत धारा (एम्पियर में)" }).check();
  await practiceCard.getByRole("button", { name: "उत्तर जाँचें" }).click();
  await expect(practiceCard).toContainText("दर्ज उत्तर (सत्र मेमोरी): 1");
  await expect(practiceCard.locator(".practice-score-grid")).toContainText("पहली बार सही: 0 / 0");

  // Explicitly unlock after both conditions finish -> hints re-enable.
  await practiceCard.getByRole("button", { name: "दोनों सत्र पूरे — उत्तर दिखाएँ" }).click();
  await expect(practiceCard.getByRole("button", { name: "संकेत लें" })).toBeEnabled();
});

test("Teacher-only evidence view shows honest pending telemetry, separated bands, and cost illustration", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "शिक्षक स्टूडियो" }).click();
  await page.getByLabel(/Local presenter token/).fill(process.env.E2E_STUDIO_TOKEN || "");
  await page.getByRole("button", { name: "Open fault demo (wrong link)" }).click();

  await page.getByRole("button", { name: "Load teacher evidence view" }).click();
  const panel = page.locator("#teacher-evidence-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Pending / not measured");
  await expect(panel).toContainText("Manual work:");
  await expect(panel).toContainText("Automated checks:");
  await expect(panel).toContainText("No participant results yet");
  await expect(panel).toContainText("₹50 / 1,000 = ₹0.05");
  await expect(panel).toContainText("no existing DIKSHA or Sugamya partnerships");
  await expect(page.getByRole("button", { name: "Export safe JSON" })).toBeEnabled();
});
