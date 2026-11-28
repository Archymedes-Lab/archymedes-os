import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";

/** Not a pass/fail test: measures every page for the assessment. Run with ASSESS=1. */
test.skip(!process.env.ASSESS, "assessment only");
const OUT = process.env.ASSESS_OUT ?? "e2e-results/assess";
const PAGES = ["Today", "Goals", "Decisions", "Compass", "Learning", "Advantages", "Data", "Settings"];

async function onboard(page: Page) {
  await page.goto("/app/");
  await page.getByLabel("Company").fill("Placeholder Co");
  await page.getByLabel("Your name").fill("Alex Admin");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
}

test("measure @mobile", async ({ page }, info) => {
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  const t0 = Date.now();
  await page.goto("/");
  const landing = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    return { dcl: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd), js: res.filter((r) => r.name.endsWith(".js")).reduce((s, r) => s + (r.encodedBodySize || r.transferSize), 0), css: res.filter((r) => r.name.endsWith(".css")).reduce((s, r) => s + (r.encodedBodySize || r.transferSize), 0), img: res.filter((r) => /\.(webp|png|jpg|svg)$/.test(r.name)).reduce((s, r) => s + (r.encodedBodySize || r.transferSize), 0), nodes: document.querySelectorAll("*").length, words: document.body.innerText.split(/\s+/).length };
  });
  await page.screenshot({ path: `${OUT}/${info.project.name}-landing.png`, fullPage: true });
  await onboard(page);
  const appLoad = Date.now() - t0;
  const rows: Record<string, unknown>[] = [];
  for (const p of PAGES) {
    const s = Date.now();
    await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: new RegExp(p) }).click();
    await expect(page.getByRole("heading", { name: p, level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle").catch(() => undefined);
    const ms = Date.now() - s;
    const m = await page.evaluate(() => {
      const main = document.querySelector("main")!;
      return {
        nodes: document.querySelectorAll("*").length,
        words: main.innerText.split(/\s+/).filter(Boolean).length,
        buttons: main.querySelectorAll("button").length,
        inputs: main.querySelectorAll("input, textarea, select, [role=combobox]").length,
        sections: main.querySelectorAll("section").length,
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
        height: Math.round(document.documentElement.scrollHeight),
      };
    });
    rows.push({ page: p, ms, ...m });
    await page.screenshot({ path: `${OUT}/${info.project.name}-${p.toLowerCase()}.png`, fullPage: true });
  }
  // API timing inside the page: the engine runs in the browser.
  const api = await page.evaluate(async () => {
    const t = async (path: string) => {
      const s = performance.now();
      const ws = (JSON.parse(localStorage.getItem("archymedes.os.state.v1") ?? "{}") as { state?: { tenants?: { workspaceId: string }[] } }).state?.tenants?.[0]?.workspaceId;
      return { path, ws: !!ws, ms: Math.round(performance.now() - s) };
    };
    return [await t("/today")];
  });
  writeFileSync(`${OUT}/${info.project.name}.json`, JSON.stringify({ landing, appLoadMs: appLoad, pages: rows, consoleErrors: errors, api }, null, 2));
});
