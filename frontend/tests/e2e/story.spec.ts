import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
});

test("Lost-reply story 5 consecutive times: 2 debits BEFORE retry, still 2 AFTER retry, and reconcile", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Customer" }).click();
  await expect(page.getByTestId("tab-run-story")).toBeVisible();

  for (let run = 1; run <= 5; run += 1) {
    await page.getByTestId("story-reset-btn").click();
    await expect(page.getByTestId("story-asha-balance")).toHaveText("1,000.00 FNR", { timeout: 15_000 });
    await expect(page.getByTestId("story-merch-balance")).toHaveText("100.00 FNR");
    await expect(page.getByTestId("story-debit-count")).toHaveText("0");

    // Step 1: Asha pays 15.00 FNR (two-step: Review -> Confirm & Pay)
    await page.getByTestId("story-btn-step-1").click();
    await page.getByTestId("story-confirm-pay-1").click();
    await expect(page.getByTestId("story-asha-balance")).toHaveText("985.00 FNR", { timeout: 15_000 });
    await expect(page.getByTestId("story-merch-balance")).toHaveText("115.00 FNR");
    await expect(page.getByTestId("story-debit-count")).toHaveText("1");

    // Step 2: Arm drop_next_ack (and pause auto-retry so Pending stays visible)
    await page.getByTestId("story-btn-step-2").click();
    await expect(page.getByTestId("story-btn-step-3")).toBeVisible({ timeout: 15_000 });

    // Record Payment 2 idempotency key from Details before Pay & Retry
    const details = page.getByTestId("story-details");
    await details.locator("summary").click();
    const keyBeforeRetry = (await page.getByTestId("story-details-key2").textContent())?.trim();
    expect(keyBeforeRetry).toBeTruthy();

    // Step 3: She pays again; processor commits debit, but reply is dropped -> Merchant A shows PENDING
    await page.getByTestId("story-btn-step-3").click();
    await page.getByTestId("story-confirm-pay-2").click();
    await expect(page.getByTestId("story-pay2-status")).toContainText("Pending", { timeout: 15_000 });
    await expect(page.getByTestId("story-pay2-status")).not.toContainText("Confirmed");
    await expect(page.getByTestId("story-divergence-banner")).toContainText("Money moved on the ledger; merchant has not heard back");
    await expect(page.getByTestId("story-outbox-count")).toHaveText("1");

    // Assert ledger ALREADY has 2 debits BEFORE retry
    await expect(page.getByTestId("story-debit-count")).toHaveText("2");
    await expect(page.getByTestId("story-asha-balance")).toHaveText("970.00 FNR");
    await expect(page.getByTestId("story-merch-balance")).toHaveText("130.00 FNR");
    const preRetryResp = await page.request.get("/api/transactions");
    expect(preRetryResp.ok()).toBeTruthy();
    const preRetryData = (await preRetryResp.json()) as {
      journal_entries: Array<{ account_id: string; entry_type: string; delta: number }>;
    };
    const preRetryDebits = preRetryData.journal_entries.filter(
      (e) => e.account_id === "acc_alice" && e.entry_type === "DEBIT"
    );
    expect(preRetryDebits).toHaveLength(2);
    expect(preRetryDebits.map((e) => e.delta)).toEqual([-1500, -1500]);

    // Step 4: Retry the same payment -> reuses exact same idempotency key, ledger STILL has 2 debits
    await page.getByTestId("story-btn-step-4").click();
    await expect(page.getByTestId("story-btn-step-5")).toBeVisible({ timeout: 15_000 });
    const keyAfterRetry = (await page.getByTestId("story-details-key2").textContent())?.trim();
    expect(keyAfterRetry).toBe(keyBeforeRetry);
    await expect(page.getByTestId("story-pay2-status")).toContainText("Pending");
    await expect(page.getByTestId("story-debit-count")).toHaveText("2");

    const postRetryResp = await page.request.get("/api/transactions");
    expect(postRetryResp.ok()).toBeTruthy();
    const postRetryData = (await postRetryResp.json()) as {
      journal_entries: Array<{ account_id: string; entry_type: string; delta: number }>;
    };
    const postRetryDebits = postRetryData.journal_entries.filter(
      (e) => e.account_id === "acc_alice" && e.entry_type === "DEBIT"
    );
    expect(postRetryDebits).toHaveLength(2);

    // Step 5: Reconcile and confirm
    await page.getByTestId("story-btn-step-5").click();
    await expect(page.getByTestId("story-verified-banner")).toBeVisible({ timeout: 20_000 });

    // Step 6: Assert balances and exact journal debits (2 intended payments -> 2 debits)
    await expect(page.getByTestId("story-asha-balance")).toHaveText("970.00 FNR");
    await expect(page.getByTestId("story-merch-balance")).toHaveText("130.00 FNR");
    await expect(page.getByTestId("story-outbox-count")).toHaveText("0");
    await expect(page.getByTestId("story-debit-count")).toHaveText("2");
    await expect(page.getByTestId("story-pay2-status")).toContainText("Confirmed");

    console.log(
      `Run ${run}/5 PASS (Lost Reply): preRetryDebits=${preRetryDebits.length}, postRetryDebits=${postRetryDebits.length}, key=${keyAfterRetry}, Asha=970.00 FNR`
    );
  }
});

test("Manual payment before story does not leak into step 1", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Customer" }).click();
  await page.getByTestId("story-reset-btn").click();
  await expect(page.getByTestId("story-asha-balance")).toHaveText("1,000.00 FNR", { timeout: 15_000 });

  await page.getByTestId("tab-manual-payment").click();
  await page.getByRole("button", { name: /Review payment/i }).click();
  await page.getByRole("button", { name: /Confirm & Pay/i }).click();
  await expect(page.locator("body")).toContainText("985.00", { timeout: 15_000 });

  await page.getByTestId("tab-run-story").click();
  await page.getByTestId("story-btn-step-1").click();
  await page.getByTestId("story-confirm-pay-1").click();
  await expect(page.getByTestId("story-asha-balance")).toHaveText("985.00 FNR", { timeout: 15_000 });
  await expect(page.getByTestId("story-debit-count")).toHaveText("1");
});

test("Page reload after arming drop_next_ack preserves step 3", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Customer" }).click();
  await page.getByTestId("story-btn-step-1").click();
  await page.getByTestId("story-confirm-pay-1").click();
  await expect(page.getByTestId("story-btn-step-2")).toBeVisible({ timeout: 15_000 });

  await page.getByTestId("story-btn-step-2").click();
  await expect(page.getByTestId("story-btn-step-3")).toBeVisible({ timeout: 15_000 });

  await page.reload();
  await page.getByRole("tab", { name: "Customer" }).click();
  await expect(page.getByTestId("story-btn-step-3")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("story-panel-merchant")).toContainText("Drop next confirmation armed");
  await expect(page.getByTestId("story-asha-balance")).toHaveText("985.00 FNR");
});

test("Tab switch at step 3 preserves story step, Pending status, and divergence banner", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Customer" }).click();
  await page.getByTestId("story-btn-step-1").click();
  await page.getByTestId("story-confirm-pay-1").click();
  await expect(page.getByTestId("story-btn-step-2")).toBeVisible({ timeout: 15_000 });

  await page.getByTestId("story-btn-step-2").click();
  await expect(page.getByTestId("story-btn-step-3")).toBeVisible({ timeout: 15_000 });

  await page.getByTestId("story-btn-step-3").click();
  await page.getByTestId("story-confirm-pay-2").click();
  await expect(page.getByTestId("story-btn-step-4")).toBeVisible({ timeout: 15_000 });

  await page.getByRole("tab", { name: "Ops" }).click();
  await expect(page.getByRole("heading", { name: "Command Center" })).toBeVisible();
  await page.getByRole("tab", { name: "Customer" }).click();

  await expect(page.getByTestId("story-btn-step-4")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("story-pay2-status")).toContainText("Pending");
  await expect(page.getByTestId("story-divergence-banner")).toContainText("Money moved on the ledger; merchant has not heard back");
});

test("Double-clicking each confirm button does not create duplicate charges", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Customer" }).click();

  await page.getByTestId("story-btn-step-1").click();
  await page.getByTestId("story-confirm-pay-1").dblclick();
  await expect(page.getByTestId("story-btn-step-2")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("story-asha-balance")).toHaveText("985.00 FNR");

  await page.getByTestId("story-btn-step-2").click();
  await expect(page.getByTestId("story-btn-step-3")).toBeVisible({ timeout: 15_000 });

  await page.getByTestId("story-btn-step-3").click();
  await page.getByTestId("story-confirm-pay-2").dblclick();
  await expect(page.getByTestId("story-btn-step-4")).toBeVisible({ timeout: 15_000 });

  await page.getByTestId("story-btn-step-4").click();
  await expect(page.getByTestId("story-btn-step-5")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("story-btn-step-5").click();
  await expect(page.getByTestId("story-verified-banner")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("story-debit-count")).toHaveText("2");
  await expect(page.getByTestId("story-asha-balance")).toHaveText("970.00 FNR");
});

test("3-engine benchmark, intentional review cases, and Payment Passport verification", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Customer" }).click();
  await page.getByTestId("story-btn-step-1").click();
  await page.getByTestId("story-confirm-pay-1").click();
  await expect(page.getByTestId("story-btn-step-2")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("story-btn-step-2").click();
  await page.getByTestId("story-btn-step-3").click();
  await page.getByTestId("story-confirm-pay-2").click();
  await expect(page.getByTestId("story-divergence-banner")).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: "../evidence/screenshots/story_lost_reply_divergence.png", fullPage: false });

  await page.getByTestId("story-btn-step-4").click();
  await page.getByTestId("story-btn-step-5").click();
  await expect(page.getByTestId("story-verified-banner")).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: "../evidence/screenshots/story_verified_result.png", fullPage: false });

  // Inspect Payment Passport & verify Original vs Tampered
  await page.getByTestId("story-inspect-passport-btn").click();
  await page.getByRole("button", { name: "Verify Original vs Tampered Copy" }).click();
  await expect(page.locator("body")).toContainText("Original Passport Bundle", { timeout: 10_000 });
  await expect(page.locator("body")).toContainText("Deliberately Altered Copy", { timeout: 10_000 });
  await page.screenshot({ path: "../evidence/screenshots/payment_passport_verify.png", fullPage: false });

  // Check 3-engine Benchmark Results + N/A recovery + 5 intentional review cases
  await page.getByRole("button", { name: "Analytics" }).click();
  await page.getByRole("button", { name: "Benchmark Results" }).click();
  await expect(page.locator("body")).toContainText("Idempotent (No Outbox)", { timeout: 10_000 });
  await expect(page.locator("body")).toContainText("N/A (no recovery)");
  await expect(page.locator("body")).toContainText("0 / 5");
  await page.screenshot({ path: "../evidence/screenshots/benchmark_results.png", fullPage: false });
});

test("Declining story reset dialog preserves existing manual payment", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Customer" }).click();
  await page.getByTestId("story-reset-btn").click();
  await expect(page.getByTestId("story-asha-balance")).toHaveText("1,000.00 FNR", { timeout: 15_000 });

  await page.getByTestId("tab-manual-payment").click();
  await page.getByRole("button", { name: /Review payment/i }).click();
  await page.getByRole("button", { name: /Confirm & Pay/i }).click();
  await expect(page.locator("body")).toContainText("985.00", { timeout: 15_000 });

  // Override dialog handler to DISMISS on next confirm prompt
  page.removeAllListeners("dialog");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByTestId("tab-run-story").click();
  await page.getByTestId("story-btn-step-1").click();
  await page.getByTestId("story-confirm-pay-1").click();

  // Existing transaction & balance must remain untouched at 985.00 FNR (1 debit)
  await expect(page.getByTestId("story-asha-balance")).toHaveText("985.00 FNR");
  await expect(page.getByTestId("story-debit-count")).toHaveText("1");
});
