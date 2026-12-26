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
