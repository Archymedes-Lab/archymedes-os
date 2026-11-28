import { expect, test } from "@playwright/test";

test("a saved workspace can be recovered without entering the crashed app", async ({ page }) => {
  await page.goto("/app/");
  await page.getByLabel("Company").fill("Recovery Audit Co");
  await page.getByLabel("Your name").fill("Audit Admin");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: /Settings/ }).click();
  const [backup] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download backup" }).click()]);
  const bytes = Buffer.concat(await (await backup.createReadStream()).toArray());
  await page.evaluate(() => {
    const key = "archymedes.os.state.v1";
    const saved = JSON.parse(localStorage.getItem(key)!);
    saved.state.schemaVersion = 2;
    localStorage.setItem(key, JSON.stringify(saved));
  });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Something went wrong." })).toBeVisible();
  await expect(page.getByText(/unsupported format/)).toBeVisible();
  const [recovery] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download backup" }).click()]);
  const raw = Buffer.concat(await (await recovery.createReadStream()).toArray());
  const document = JSON.parse(raw.toString());
  expect(document.format).toBe("archymedes-os-recovery");
  expect(JSON.parse(document.core).state.schemaVersion).toBe(2);
  await page.getByLabel("Recovery backup file").setInputFiles({ name: "valid-backup.json", mimeType: "application/json", buffer: bytes });
  await expect(page.locator(".crumb-co")).toHaveText("Recovery Audit Co");
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
});
