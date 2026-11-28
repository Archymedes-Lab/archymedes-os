import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const SHOTS = "e2e-results/shots";
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });

async function axe(page: Page, where: string) {
  // Measure the settled page: with reduced motion the stylesheet turns off fade-ins,
  // so contrast is never sampled mid-animation.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(50);
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const serious = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
}

async function onboard(page: Page, opts: { company?: string; empty?: boolean } = {}) {
  await page.goto("/app/");
  await expect(page.getByRole("heading", { name: "Set up your workspace" })).toBeVisible();
  await page.getByLabel("Company").fill(opts.company ?? "Placeholder Co");
  await page.getByLabel("Your name").fill("Alex Admin");
  if (opts.empty) await page.getByRole("radio", { name: "An empty workspace" }).click();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
}

async function viewAs(page: Page, name: string) {
  await page.getByRole("button", { name: /^Signed in as/ }).click();
  await page.getByRole("menuitem", { name: new RegExp(name) }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^Signed in as ${name}`) })).toBeVisible();
}

async function go(page: Page, label: string) {
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: new RegExp(label) }).click();
  await expect(page.getByRole("heading", { name: label, level: 1 })).toBeVisible();
}

test("landing explains the product and the live formula", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Make measurable progress on your goals.");
  await expect(page.getByRole("heading", { name: /Winning = Good decisions × Effective execution × Continuous learning/ })).toBeVisible();
  const total = page.locator(".demo-total b");
  await expect(total).toHaveText("19%"); // 80% × 80% × 30%
  const learning = page.getByRole("slider", { name: "Continuous learning" });
  await learning.focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
  await expect(total).toHaveText("26%"); // 80 × 80 × 40
  const features = page.getByRole("article", { name: "What Archymedes OS does" });
  await expect(features).toContainText("Orion");
  await features.getByRole("button", { name: "Next feature" }).click();
  await expect(features).toContainText("Compass");
  await features.getByRole("button", { name: "Previous feature" }).click();
  await features.getByRole("button", { name: "Previous feature" }).click();
  await expect(features).toContainText("Aftermath");
  await shot(page, "00-landing");
  await axe(page, "landing");
  await page.getByRole("link", { name: "Start now" }).first().click();
  await expect(page.getByRole("heading", { name: "Set up your workspace" })).toBeVisible();
});

test("a company starts with sample data and sees its chance of winning and its weakest link", async ({ page }) => {
  test.slow(); // eight accessibility scans
  await onboard(page);
  await expect(page.getByText("Placeholder Co")).toBeVisible();
  await expect(page.locator(".win-p").first()).toHaveText(/^\d{1,3}%$/);
  await expect(page.getByRole("img", { name: /^Loop strength \d+%/ })).toBeVisible();
  await expect(page.getByText(/^Weakest link:/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Aftermath" })).toContainText("Results reviewed");
  await page.getByRole("button", { name: "Add something" }).click();
  await expect(page.getByRole("menuitem", { name: /Add a task/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await shot(page, "01-today");
  await axe(page, "today");
  for (const p of ["Goals", "Decisions", "Compass", "Learning", "Advantages", "Data", "Settings"]) {
    await go(page, p);
    await shot(page, `02-${p.toLowerCase()}`);
    await axe(page, p);
  }
  await page.reload();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
});

test("an independent executive approves a decision and Compass gets the work", async ({ page }) => {
  await onboard(page);
  await viewAs(page, "Morgan Ellis");
  await go(page, "Decisions");
  await page.getByRole("region", { name: "Awaiting approval" }).getByRole("button").first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText(/Orion recommends/)).toBeVisible();
  await expect(sheet.getByRole("list", { name: "Chance the goal is met, by option" })).toBeVisible();
  await shot(page, "03-decision");
  await axe(page, "decision sheet");
  await sheet.getByRole("button", { name: "Approve" }).click();
  await sheet.getByLabel("Reason").fill("Within our risk limits.");
  await sheet.getByRole("button", { name: "Confirm approval" }).click();
  await expect(sheet.getByTestId("lifecycle-current")).toContainText("In progress");
  await page.keyboard.press("Escape");
  await go(page, "Compass");
  await expect(page.getByRole("list", { name: "Tasks" }).getByText("From an approved decision").first()).toBeVisible();
});

test("Aftermath: a reviewed result explains itself, and a follow-up starts from it with the lesson attached", async ({ page }) => {
  await onboard(page);
  await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
  await expect(page.getByText(/past decision due for another look/)).toBeVisible();
  const due = page.getByRole("region", { name: "Due for another look" });
  await due.getByRole("button", { name: /Faster trial follow-up/ }).click();
  const sheet = page.getByRole("dialog", { name: "Faster trial follow-up" });
  await expect(sheet.getByText(/of what Orion expected/).first()).toBeVisible();
  await shot(page, "06-aftermath");
  await axe(page, "aftermath");
  await sheet.getByRole("button", { name: "Start follow-up decision" }).click();

  const form = page.getByRole("dialog", { name: "Follow-up decision" });
  await expect(form.getByText(/Last cycle's lesson/)).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Name" }).first()).toHaveValue("Faster trial follow-up");
  await axe(page, "follow-up form");
  // Chances that do not add up to 100% are caught before Orion sees them.
  await form.getByRole("spinbutton", { name: "Option 1 Well chance" }).fill("60");
  await expect(form.getByText(/add up to \d+%, not 100%/)).toBeVisible();
  await expect(form.getByRole("button", { name: "Compare in Orion" })).toBeDisabled();
  await form.getByRole("spinbutton", { name: "Option 1 Well chance" }).fill("25");
  await form.getByRole("button", { name: "Compare in Orion" }).click();

  const child = page.getByRole("dialog", { name: /Faster trial follow-up: expand/ });
  await expect(child.getByText("Follows up on")).toBeVisible();
  await expect(child.getByRole("region", { name: "What earlier decisions on this goal taught" })).toContainText("keep a holdout");
  await expect(child.getByText(/track record/i).first()).toBeVisible();

  // Edit the options: a new revision, recalculated.
  await child.getByRole("button", { name: "Edit options" }).click();
  const edit = page.getByRole("dialog", { name: "Edit options" });
  await edit.getByRole("textbox", { name: "Decision" }).fill("Expand faster follow-up to annual trials");
  await edit.getByRole("button", { name: "Save and recalculate" }).click();
  const revised = page.getByRole("dialog", { name: "Expand faster follow-up to annual trials" });
  await expect(revised.getByText(/revision 2/)).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), revised.getByRole("button", { name: "Download memo" }).click()]);
  expect(download.suggestedFilename()).toBe("expand-faster-follow-up-to-annual-trials-memo.md");
  const memo = await (await download.createReadStream()).toArray().then((b) => Buffer.concat(b).toString("utf8"));
  expect(memo).toContain("# Expand faster follow-up to annual trials");
  expect(memo).toContain("**Follows up on:** Faster trial follow-up");
  expect(memo).toContain("## What earlier decisions on this goal taught");

  await revised.getByRole("button", { name: "Close" }).click();
  await go(page, "Today");
  await expect(page.getByRole("region", { name: "Due for another look" })).toHaveCount(0);
});

test("Learning: finance reviews a measured result with its diagnosis and sets when to revisit", async ({ page }) => {
  await onboard(page);
  await viewAs(page, "Taylor Brooks");
  await go(page, "Learning");
  await expect(page.getByText("Forecast realized")).toBeVisible();
  await page.getByRole("button", { name: "Review" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Review the result" });
  await expect(sheet.getByText(/of what Orion expected|did not pay off/).first()).toBeVisible();
  await sheet.getByLabel("Lesson").fill("Annual offers land best with accounts already using two seats.");
  await sheet.getByLabel("Revisit on").fill("2030-01-15");
  await axe(page, "review sheet");
  await sheet.getByRole("button", { name: "Verify result" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText(/Based on 2 verified outcomes/)).toBeVisible();
});

test("Settings: a backup moves the whole workspace, track record included, to another browser", async ({ page, browser }) => {
  await onboard(page, { company: "Backed Up Co" });
  await go(page, "Data");
  const attachment = Buffer.from("Board evidence must survive a move to another browser.");
  await page.getByLabel("Upload documents").setInputFiles({ name: "portable-evidence.txt", mimeType: "text/plain", buffer: attachment });
  await expect(page.getByText("portable-evidence.txt")).toBeVisible();
  await go(page, "Settings");
  await axe(page, "settings backup");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download backup" }).click()]);
  const file = await (await download.createReadStream()).toArray().then((b) => Buffer.concat(b));
  expect(JSON.parse(file.toString("utf8")).format).toBe("archymedes-os-backup");

  const other = await (await browser.newContext()).newPage();
  await onboard(other, { company: "Fresh Co", empty: true });
  await go(other, "Settings");
  await other.getByLabel("Backup file").setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from('{"hello":1}') });
  await other.getByRole("button", { name: "Replace and reload" }).click();
  await expect(other.getByText("This file is not an Archymedes OS backup.")).toBeVisible();
  await other.getByLabel("Backup file").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: file });
  await other.getByRole("button", { name: "Replace and reload" }).click();
  await expect(other.locator(".crumb-co")).toHaveText("Backed Up Co");
  await go(other, "Learning");
  await expect(other.getByText(/Based on 1 verified outcome/)).toBeVisible();
  await go(other, "Data");
  await expect(other.getByText("portable-evidence.txt")).toBeVisible();
  const [restored] = await Promise.all([other.waitForEvent("download"), other.getByRole("button", { name: "Download" }).first().click()]);
  const restoredBytes = await (await restored.createReadStream()).toArray().then((parts) => Buffer.concat(parts));
  expect(restoredBytes).toEqual(attachment);
});

test("Compass: create, block, unblock, finish with proof, debrief, and the advantage is recorded", async ({ page }) => {
  await onboard(page);
  await go(page, "Compass");
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByRole("textbox", { name: "Task" }).fill("Write the pricing FAQ");
  await page.getByLabel("Done when (one per line)").fill("FAQ published\nLinked from pricing page");
  await page.getByRole("button", { name: "Add task" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: /Write the pricing FAQ/ })).toBeVisible();
  await sheet.getByLabel("New blocker").fill("Waiting on legal review");
  await sheet.getByRole("button", { name: "Add blocker" }).click();
  await expect(sheet.getByText("Blocked").first()).toBeVisible();
  await sheet.getByRole("button", { name: "Resolve" }).click();
  await sheet.getByLabel("Proof of delivery").fill("Live at /pricing#faq");
  await sheet.getByRole("button", { name: "Mark done" }).click();
  await sheet.getByRole("combobox", { name: "Actual impact" }).click();
  await page.getByRole("option", { name: "4 — large" }).click();
  await sheet.getByLabel("Lesson for next time").fill("Legal review first saves a week.");
  await sheet.getByLabel("What it left behind (optional)").fill("Pricing FAQ that answers sales objections");
  await sheet.getByRole("button", { name: "Save debrief" }).click();
  await expect(sheet.getByText("4 — large")).toBeVisible();
  await shot(page, "04-task-debrief");
  await page.keyboard.press("Escape");
  await go(page, "Advantages");
  await expect(page.getByText("Pricing FAQ that answers sales objections")).toBeVisible();
  // The game layer: proof and a debrief earned XP and achievements.
  await page.getByRole("button", { name: /^Level \d+, \d+ XP/ }).click();
  const prog = page.getByRole("dialog", { name: "Progress" });
  await expect(prog.getByRole("list", { name: "Achievements" }).getByRole("listitem").filter({ hasText: "First proof" })).toContainText("Earned");
  await expect(prog.getByRole("list", { name: "Achievements" }).getByRole("listitem").filter({ hasText: "Loop closer" })).toContainText("Earned");
  await axe(page, "progress sheet");
  await shot(page, "11-progress");
});

test("Prime directive: the system recommends work for the goals, assigns it, and unwanted work can be dropped", async ({ page }) => {
  test.slow();
  await onboard(page);
  const prime = page.getByRole("region", { name: "Your prime directive" });
  await expect(prime).toBeVisible();
  await expect(prime.getByRole("heading", { level: 2 })).not.toBeEmpty();
  await go(page, "Compass");
  const recs = page.getByRole("list", { name: "Recommendations" });
  await expect(recs.getByRole("listitem").first()).toBeVisible();
  await expect(page.getByRole("list", { name: "Team load" }).getByRole("listitem").first()).toBeVisible();
  await axe(page, "compass with recommendations");
  await shot(page, "07-recommendations");
  // The first recommendation that creates work (its button names the action, e.g. "Take it on").
  const add = recs.locator(".rec-actions .btn-primary").first();
  const title = ((await add.getAttribute("aria-label")) ?? "").replace(/^[^:]+: /, "");
  await add.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading").filter({ hasText: title.slice(0, 30) })).toBeVisible();
  await sheet.getByLabel("Why drop it").fill("Covered by another initiative");
  await sheet.getByRole("button", { name: "Drop task" }).click();
  await expect(sheet.getByText(/Dropped .*Covered by another initiative/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: new RegExp(`: ${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) })).toHaveCount(0);
  await expect(page.getByText("Learning from 1 accepted, 0 dismissed")).toBeVisible();
  await expect(page.getByText(/saved by dropping work/)).toBeVisible();
});

test("Commands and context: type a task, add context that the engine reads and encrypts, apply its suggestion, move panels", async ({ page }) => {
  test.slow();
  await onboard(page);
  await page.keyboard.press("Control+k");
  const bar = page.getByRole("dialog", { name: "Search or run a command" });
  await bar.getByRole("combobox", { name: "Search or type a command" }).fill("add task Call the ten largest renewals for Alex due friday impact 4");
  await expect(bar.getByRole("option", { name: /Add task “Call the ten largest renewals” · for Alex Admin · due .* · impact 4\/5/ })).toBeVisible();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: /Call the ten largest renewals/ });
  await expect(sheet).toBeVisible();
  await sheet.getByLabel("Add context").fill("Waiting on legal review of the $12k Acme renewal; deadline dec 3. Churn risk is real.");
  await sheet.getByRole("button", { name: "Add context" }).click();
  await expect(sheet.locator(".ctx-chips")).toContainText("$12k");
  await expect(sheet.locator(".ctx-chips")).toContainText("risk");
  await sheet.getByText("How this is stored").click();
  await expect(sheet.getByText(/AES-256-GCM/)).toBeVisible();
  await sheet.getByRole("button", { name: /^Add blocker: Waiting on legal review/ }).click();
  await expect(sheet.getByRole("group", { name: "Status" }).getByRole("button", { name: "Blocked" })).toHaveAttribute("aria-pressed", "true");
  await axe(page, "task sheet with context");
  await shot(page, "08-task-context");
  await page.keyboard.press("Escape");
  const stored = await page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k) ?? "").join(""));
  expect(stored).not.toContain("Acme");

  await page.keyboard.press("Control+k");
  await bar.getByRole("combobox").fill("unblock the ten largest renewals");
  await page.keyboard.press("Enter");
  await expect(bar.getByText(/✓ Blockers resolved/)).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await page.getByRole("button", { name: "Hide Advantage compounding" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show Advantage compounding" })).toBeVisible();
  await axe(page, "today with collapsed rail");
  await shot(page, "09-today-collapsed");

  await go(page, "Compass");
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Board" }).click();
  const todo = page.getByRole("region", { name: /^To do,/ });
  const doing = page.getByRole("region", { name: /^Doing,/ });
  // Resolving the blocker resumed it, so it is in Doing; drag it back to To do.
  const card = doing.getByRole("listitem").filter({ hasText: "Call the ten largest renewals" });
  // HTML5 drag and drop needs real pointer steps for the browser to fire dragover.
  await card.hover();
  await page.mouse.down();
  const box = (await todo.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 80, { steps: 12 });
  await page.mouse.move(box.x + box.width / 2, box.y + 90, { steps: 4 });
  await page.mouse.up();
  await expect(todo.getByText("Call the ten largest renewals")).toBeVisible();
  await axe(page, "compass board");
  await shot(page, "10-board");
});

test("Settings: an admin can link the shared context (ctx engine); a malformed key is refused before anything is stored", async ({ page }) => {
  await onboard(page);
  await go(page, "Settings");
  const sec = page.getByRole("region", { name: "Shared context" });
  await expect(sec).toBeVisible();
  await sec.getByLabel("Project").fill("archymedes-os");
  await sec.getByLabel("Read-only key").fill("not-a-key");
  await sec.getByRole("button", { name: "Connect" }).click();
  await expect(sec.getByRole("alert")).toContainText("ctx key");
  await expect(sec.getByRole("button", { name: "Connect" })).toBeVisible();
  await axe(page, "settings shared context");
});

test("the design system page shows live components, the content map and role expectations", async ({ page }) => {
  await page.goto("/design/");
  await expect(page.getByRole("heading", { name: "Design system", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Content map" })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Compass/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Operator/ })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await axe(page, "design system");
  await shot(page, "12-design");
});

test("Today shows what changed since the last visit, and the game layer can be switched off", async ({ page }) => {
  await onboard(page);
  await expect(page.getByRole("region", { name: "Since you last looked" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Level \d+/ })).toBeVisible();
  await go(page, "Settings");
  await page.getByLabel("Show XP, levels and achievements").uncheck();
  await expect(page.getByRole("button", { name: /^Level \d+/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: /^Level \d+/ })).toHaveCount(0);
});

test("Orion intake: a vague sentence is read into a decision with its stakes, goal and connections, then drafted", async ({ page }) => {
  test.slow();
  await onboard(page);
  await page.keyboard.press("Control+k");
  const bar = page.getByRole("dialog", { name: "Search or run a command" });
  await bar.getByRole("combobox").fill("not sure if we should raise prices on annual plans this quarter, maybe $15k at stake");
  await expect(bar.getByRole("option", { name: /^Think it through: Should we raise prices/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Decisions", level: 1 })).toBeVisible();
  const intake = page.getByRole("region", { name: "What are you deciding?" });
  await expect(intake.getByText("Orion reads this as")).toBeVisible();
  await expect(intake.locator(".chip", { hasText: "High stakes" })).toBeVisible();
  await expect(intake.getByText("Improve net recurring revenue").first()).toBeVisible();
  await expect(intake.locator(".chip", { hasText: "Hard to undo" })).toBeVisible();
  await axe(page, "decision intake");
  await shot(page, "13-intake");
  await intake.getByRole("button", { name: "Draft this decision" }).click();
  const sheet = page.getByRole("dialog", { name: "New decision" });
  await expect(sheet.getByRole("textbox", { name: "Decision" })).toHaveValue("Should we raise prices on annual plans?");
  await expect(sheet.getByText("Drafted from what you described.")).toBeVisible();
});

test("a new goal fills its own gaps as marked estimates; AI models can be connected in Settings", async ({ page }) => {
  await onboard(page);
  await go(page, "Goals");
  await page.getByRole("button", { name: "New goal" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("textbox", { name: "Goal" }).fill("Get new customers");
  await sheet.getByRole("combobox", { name: "Measured by" }).click();
  await page.getByRole("option").first().click();
  await sheet.getByRole("button", { name: "Create goal" }).click();
  const goal = page.getByRole("article", { name: "Get new customers" });
  await expect(goal.locator(".est")).toContainText("Estimated");
  await expect(goal.locator(".est")).toContainText(/Target|Deadline|Owner/);
  await axe(page, "goal with estimates");
  await go(page, "Settings");
  const ai = page.getByRole("region", { name: "AI models" });
  await expect(ai.getByRole("combobox", { name: "What may be sent" })).toBeVisible();
  await expect(ai.getByLabel("OpenRouter key")).toBeVisible();
});

test("Orion's engine gives every evaluated decision a verdict; Compass ranks every task", async ({ page }) => {
  await onboard(page);
  await go(page, "Decisions");
  await page.locator(".board .card").first().click();
  const sheet = page.getByRole("dialog");
  const verdict = sheet.getByRole("region", { name: "Orion's verdict" });
  await expect(verdict).toBeVisible();
  await expect(verdict.getByRole("list", { name: "Orion's score for each option" }).getByRole("listitem").first()).toBeVisible();
  await expect(verdict.locator(".chip").filter({ hasText: /Decide now|Learn one more thing/ })).toBeVisible();
  await axe(page, "orion verdict");
  await shot(page, "14-orion-verdict");
  await page.keyboard.press("Escape");
  await go(page, "Compass");
  await page.getByRole("list", { name: "Tasks" }).getByRole("button").first().click();
  await page.getByRole("dialog").getByText("Ranking and record details").click();
  await expect(page.getByRole("dialog").getByText(/^first \d+% · top five \d+%/)).toBeVisible();
});

test("Data: a CSV is mapped automatically, previewed, and imported once; documents upload and download", async ({ page }) => {
  await onboard(page, { empty: true });
  await go(page, "Data");
  await page.getByRole("button", { name: "Upload CSV" }).first().click();
  await page.getByLabel("CSV file").setInputFiles({ name: "billing.csv", mimeType: "text/csv", buffer: Buffer.from("Invoice Number,Date Paid,Amount Paid\nB-1,2026-11-20,100.00\nB-1,2026-11-20,100.00\nB-2,not a date,5\nB-3,2026-11-21,40.50\n") });
  await expect(page.getByRole("combobox", { name: "Amount column" })).toContainText("Amount Paid");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("list", { name: "Rows that will be skipped" })).toContainText("Line 3");
  await shot(page, "05-csv-preview");
  await page.getByRole("button", { name: /^Import 2 rows$/ }).click();
  await expect(page.getByRole("status")).toContainText("Imported 2 rows");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByRole("button", { name: /^Import 0 rows$/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByLabel("Upload documents").setInputFiles({ name: "board-notes.txt", mimeType: "text/plain", buffer: Buffer.from("Board notes: focus on retention this quarter.") });
  await expect(page.getByText("board-notes.txt")).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download" }).first().click()]);
  expect(download.suggestedFilename()).toBe("board-notes.txt");
});

test("Data: a 20,000-row import is saved and survives a reload, without filling browser storage", async ({ page }) => {
  test.setTimeout(180_000);
  await onboard(page);
  await go(page, "Data");
  const records = page.locator(".fig").filter({ has: page.locator(".fig-label", { hasText: /^Records$/ }) }).locator(".fig-v");
  const before = Number((await records.innerText()).match(/[\d,]{2,}/)![0].replace(/,/g, ""));
  const csv = "Invoice Number,Date Paid,Amount Paid\n" + Array.from({ length: 20000 }, (_, i) => `S-${i},2026-${String(1 + (i % 11)).padStart(2, "0")}-${String(1 + (i % 27)).padStart(2, "0")},${50 + (i % 400)}.00`).join("\n");
  await page.getByRole("button", { name: "Upload CSV" }).first().click();
  await page.getByLabel("CSV file").setInputFiles({ name: "big.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Preview" }).click();
  await page.getByRole("button", { name: /^Import 20,?000 rows$/ }).click();
  await expect(page.getByRole("status")).toContainText(/Imported 20,?000 rows/, { timeout: 120_000 });
  await page.keyboard.press("Escape");
  await expect(page.locator(".save-failed")).toHaveCount(0);
  // Rows live in IndexedDB; localStorage keeps only the small rest of the workspace.
  expect(await page.evaluate(() => (localStorage.getItem("archymedes.os.state.v1") ?? "").length)).toBeLessThan(500_000);
  await page.reload();
  await go(page, "Data");
  await expect(records).toContainText((before + 20000).toLocaleString("en-US"));
});

test("an empty workspace walks the company through its first cycle", async ({ page }) => {
  await onboard(page, { empty: true });
  const cycle = page.getByRole("region", { name: "Your first cycle" });
  await expect(cycle.getByRole("listitem")).toHaveCount(7);
  await expect(cycle).toContainText("Connect your data");
  await go(page, "Compass");
  await expect(page.getByRole("list", { name: "Tasks" }).getByRole("listitem")).toHaveCount(4);
  await go(page, "Goals");
  await expect(page.getByText(/Needs .*data/)).toBeVisible();
  await shot(page, "06-empty-goals");
});

test("@mobile the landing page and Today fit a phone without sideways scrolling", async ({ page }) => {
  await page.goto("/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  await onboard(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  await shot(page, "07-mobile-today");
});
