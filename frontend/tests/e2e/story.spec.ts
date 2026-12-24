import { expect, test } from "@playwright/test";

test("Run the story 5 consecutive times with real partition, idempotent retry, and exact journal debits", async ({ page }) => {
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

    // Step 2: Cut the network (real partition fault)
    await page.getByTestId("story-btn-step-2").click();
    await expect(page.getByTestId("story-panel-merchant")).toContainText("Disconnected", { timeout: 15_000 });

    // Record Payment 2 idempotency key from Details before Pay & Retry
    const details = page.getByTestId("story-details");
    await details.locator("summary").click();
    const keyBeforeRetry = (await page.getByTestId("story-details-key2").textContent())?.trim();
    expect(keyBeforeRetry).toBeTruthy();

    // Step 3: She pays again while disconnected -> PENDING, never Confirmed
    await page.getByTestId("story-btn-step-3").click();
    await page.getByTestId("story-confirm-pay-2").click();
    await expect(page.getByTestId("story-pay2-status")).toContainText("Pending", { timeout: 15_000 });
    await expect(page.getByTestId("story-pay2-status")).not.toContainText("Confirmed");
    await expect(page.getByTestId("story-asha-balance")).toHaveText("985.00 FNR");
    await expect(page.getByTestId("story-outbox-count")).toHaveText("1");
    await expect(page.getByTestId("story-debit-count")).toHaveText("1");

    // Step 4: Retry the same payment -> reuses exact same idempotency key
    await page.getByTestId("story-btn-step-4").click();
    await expect(page.getByTestId("story-btn-step-5")).toBeVisible({ timeout: 15_000 });
    const keyAfterRetry = (await page.getByTestId("story-details-key2").textContent())?.trim();
    expect(keyAfterRetry).toBe(keyBeforeRetry);
    await expect(page.getByTestId("story-pay2-status")).toContainText("Pending");
    await expect(page.getByTestId("story-debit-count")).toHaveText("1");

    // Step 5: Reconnect and reconcile
    await page.getByTestId("story-btn-step-5").click();
    await expect(page.getByTestId("story-verified-banner")).toBeVisible({ timeout: 20_000 });

    // Step 6: Assert balances and exact journal debits (2 intended payments -> 2 debits)
    await expect(page.getByTestId("story-asha-balance")).toHaveText("970.00 FNR");
    await expect(page.getByTestId("story-merch-balance")).toHaveText("130.00 FNR");
    await expect(page.getByTestId("story-outbox-count")).toHaveText("0");
    await expect(page.getByTestId("story-debit-count")).toHaveText("2");
    await expect(page.getByTestId("story-pay2-status")).toContainText("Confirmed");

    const txResp = await page.request.get("/api/transactions");
    expect(txResp.ok()).toBeTruthy();
    const txData = (await txResp.json()) as {
      journal_entries: Array<{ account_id: string; entry_type: string; delta: number }>;
    };
    const ashaDebits = txData.journal_entries.filter(
      (e) => e.account_id === "acc_alice" && e.entry_type === "DEBIT"
    );
    const merchACredits = txData.journal_entries.filter(
      (e) => e.account_id === "acc_merch_a" && e.entry_type === "CREDIT"
    );
    expect(ashaDebits).toHaveLength(2);
    expect(ashaDebits.map((e) => e.delta)).toEqual([-1500, -1500]);
    expect(merchACredits).toHaveLength(2);
    expect(merchACredits.map((e) => e.delta)).toEqual([1500, 1500]);
    console.log(
      `Run ${run}/5 PASS: Asha=970.00 FNR, MerchantA=130.00 FNR, key=${keyAfterRetry}, debits=${ashaDebits.length} (${ashaDebits.map((e) => e.delta).join(",")})`
    );
  }
});

test("Manual payment before story does not leak into step 1", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Customer" }).click();
  await page.getByTestId("story-reset-btn").click();
  await expect(page.getByTestId("story-asha-balance")).toHaveText("1,000.00 FNR", { timeout: 15_000 });

  // Perform a manual payment first without resetting again
  await page.getByTestId("tab-manual-payment").click();
  await page.getByRole("button", { name: /Review payment/i }).click();
  await page.getByRole("button", { name: /Confirm & Pay/i }).click();
  await expect(page.locator("body")).toContainText("985.00", { timeout: 15_000 });

  // Switch to story and start step 1 WITHOUT clicking Reset story
  await page.getByTestId("tab-run-story").click();
  await page.getByTestId("story-btn-step-1").click();
  await page.getByTestId("story-confirm-pay-1").click();
  await expect(page.getByTestId("story-asha-balance")).toHaveText("985.00 FNR", { timeout: 15_000 });
  await expect(page.getByTestId("story-debit-count")).toHaveText("1");
});

test("Page reload after cutting network preserves step 3 and disconnected state", async ({ page }) => {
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
  await expect(page.getByTestId("story-panel-merchant")).toContainText("Disconnected");
  await expect(page.getByTestId("story-asha-balance")).toHaveText("985.00 FNR");
});

test("Tab switch at step 3 preserves story step and Pending payment", async ({ page }) => {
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

  // Switch to Ops tab and back to Customer
  await page.getByRole("tab", { name: "Ops" }).click();
  await expect(page.getByRole("heading", { name: "Command Center" })).toBeVisible();
  await page.getByRole("tab", { name: "Customer" }).click();

  await expect(page.getByTestId("story-btn-step-4")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("story-pay2-status")).toContainText("Pending");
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
