import { configure, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_LANG_CODES } from "@archymedes/engine/agent/language";
import { browserBackend } from "@/lib/backend";
import { OsApp } from "@/components/Shell";
import { date, money, pct } from "@/lib/client";
import { CATALOGUES, detectLocale, formatTimeOfDay, LOCALE_KEY, LOCALES, matchLocale, setLocale, translate, translatePlural, wallTimeToInstant, type Locale } from "@/lib/i18n";
import { en, type Catalogue } from "@/lib/locales/en";
import { speakText } from "@/lib/speech";

configure({ asyncUtilTimeout: 10_000 });

const now = () => "2026-11-25T08:00:00.000Z";
function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

afterEach(() => {
  setLocale("en");
  vi.unstubAllGlobals();
  localStorage.clear();
});

const ALL: Locale[] = ["en", "es", "fr", "de", "it", "pt", "zh", "ja", "ko", "ms", "ta"];
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("catalogues", () => {
  it("cover exactly the eleven languages, the same codes the agent accepts", () => {
    expect(Object.keys(CATALOGUES).sort()).toEqual([...ALL].sort());
    expect(LOCALES.map((l) => l.id)).toEqual(ALL);
    expect([...AGENT_LANG_CODES].sort()).toEqual([...ALL].sort());
  });

  it("every locale has every key, no extras, non-empty, with the same placeholders", () => {
    const keys = Object.keys(en).sort();
    for (const l of ALL) {
      const c = CATALOGUES[l] as Record<string, string>;
      expect(Object.keys(c).sort(), l).toEqual(keys);
      for (const k of keys) {
        expect(typeof c[k] === "string" && c[k].trim().length > 0, `${l} ${k} is empty`).toBe(true);
        expect(placeholders(c[k]), `${l} ${k} placeholders`).toEqual(placeholders((en as Record<string, string>)[k]));
      }
    }
  });

  it("is checked by the type system too: a catalogue missing a key does not compile", () => {
    // @ts-expect-error — "nav.today" and every other key are required.
    const partial: Catalogue = { "nav.goals": "Ziele" };
    expect(partial).toBeDefined();
    // @ts-expect-error — unknown keys are refused.
    translate("fr", "nav.nope");
  });

  it("keeps product names untranslated", () => {
    for (const l of ALL) {
      expect(CATALOGUES[l]["nav.compass"]).toBe("Compass");
      expect(CATALOGUES[l]["shell.talk"]).toContain("Archymedes");
      expect(CATALOGUES[l]["dock.compareHint"]).toContain("Orion");
    }
  });

  it("fills placeholders and picks plural forms per language", () => {
    expect(translatePlural("en", "today.tasks", 1)).toBe("1 task");
    expect(translatePlural("en", "today.tasks", 3)).toBe("3 tasks");
    expect(translatePlural("fr", "today.tasks", 2)).toBe(translate("fr", "today.tasks_other", { n: "2" }));
    expect(translate("de", "settings.maxSpend", { currency: "EUR" })).toContain("EUR");
  });
});

describe("locale choice", () => {
  it("saved preference, else the browser's languages, else English", () => {
    expect(matchLocale(["pt-BR", "en"])).toBe("pt");
    expect(matchLocale(["zh-Hant-TW"])).toBe("zh");
    expect(matchLocale(["ta-SG"])).toBe("ta");
    expect(matchLocale(["nl-NL", "sv"])).toBeNull();
    vi.stubGlobal("navigator", { language: "nl-NL", languages: ["nl-NL", "ja-JP"] });
    expect(detectLocale()).toBe("ja");
    vi.stubGlobal("navigator", { language: "nl-NL", languages: ["nl-NL"] });
    expect(detectLocale()).toBe("en");
    localStorage.setItem(LOCALE_KEY, JSON.stringify("ms"));
    expect(detectLocale()).toBe("ms");
    localStorage.setItem(LOCALE_KEY, JSON.stringify("xx"));
    expect(detectLocale()).toBe("en");
  });

  it("setting a language saves it and sets <html lang>", () => {
    setLocale("ko");
    expect(document.documentElement.lang).toBe("ko");
    expect(JSON.parse(localStorage.getItem(LOCALE_KEY)!)).toBe("ko");
  });
});

describe("formatting follows the locale", () => {
  it("money, percentages and dates", () => {
    expect(money(1_250_000, "USD")).toBe("$12,500");
    expect(pct(0.4)).toBe("40%");
    expect(date("2026-03-05T12:00:00Z")).toBe("5 Mar 2026");
    setLocale("de");
    expect(money(1_250_000, "EUR")).toMatch(/^12\.500\s€$/);
    expect(pct(0.4)).toMatch(/^40\s%$/);
    setLocale("ja");
    expect(date("2026-03-05T12:00:00Z")).toBe("2026年3月5日");
  });

  it("times of day: a workspace wall time shown in the reader's own timezone and locale", () => {
    // 09:30 in Singapore is 01:30 UTC; 03:30 in Paris that winter day.
    expect(wallTimeToInstant("09:30", "2026-12-01", "Asia/Singapore").toISOString()).toBe("2026-12-01T01:30:00.000Z");
    expect(wallTimeToInstant("09:30", "2026-07-01", "America/New_York").toISOString()).toBe("2026-07-01T13:30:00.000Z");
    expect(formatTimeOfDay("09:30", { day: "2026-12-01", timeZone: "Asia/Singapore", viewerTimeZone: "Europe/Paris", locale: "fr" })).toMatch(/^0?2:30$/);
    expect(formatTimeOfDay("09:30", { day: "2026-12-01", timeZone: "Asia/Singapore", viewerTimeZone: "America/Los_Angeles", locale: "en" })).toBe("5:30 PM");
    expect(formatTimeOfDay("not a time")).toBe("not a time");
  });
});

describe("read aloud", () => {
  function stubVoices(langs: string[]) {
    const spoken: { lang: string; voice: unknown }[] = [];
    vi.stubGlobal("speechSynthesis", { getVoices: () => langs.map((lang) => ({ lang, name: lang })), cancel() {}, speak: (u: { lang: string; voice: unknown }) => spoken.push(u) });
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        lang = "";
        voice: unknown = null;
        constructor(readonly text: string) {}
      },
    );
    return spoken;
  }

  it("uses the first tag that has a voice: ms-SG, then ms-MY", () => {
    const spoken = stubVoices(["en-US", "ms-MY"]);
    expect(speakText("Selamat pagi", "ms")).toBe(true);
    expect(spoken[0].lang).toBe("ms-MY");
  });

  it("stays silent rather than reading Tamil with another language's voice", () => {
    const spoken = stubVoices(["en-US", "ja-JP"]);
    expect(speakText("வணக்கம்", "ta")).toBe(false);
    expect(spoken).toHaveLength(0);
    expect(speakText("こんにちは", "ja")).toBe(true);
  });
});

/** A fake /api/agent that records each step's body and answers with plain text. */
function fakeAgent() {
  const bodies: { lang?: string; messages: unknown[] }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/agent/status") return new Response(JSON.stringify({ enabled: true }));
      if (url === "/api/agent") {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: "OK." }] }));
      }
      return new Response("{}", { status: 404 });
    }),
  );
  return bodies;
}

async function boot(locale: Locale) {
  setLocale(locale);
  const c = CATALOGUES[locale];
  const user = userEvent.setup();
  const bodies = fakeAgent();
  render(<OsApp backend={browserBackend(memory(), now)} />);
  await user.type(await screen.findByLabelText(c["ob.company"]), "Placeholder Co");
  await user.type(screen.getByLabelText(c["ob.name"]), "Alex Admin");
  await user.click(screen.getByRole("button", { name: c["ob.create"] }));
  const panel = await screen.findByRole("dialog", { name: "Archymedes" });
  return { c, user, bodies, panel };
}

describe("the shell and agent panel speak the chosen language", { timeout: 30_000 }, () => {
  for (const locale of ["fr", "ja"] as const) {
    it(`${locale}: navigation, top bar and agent panel labels; every agent step carries the language`, async () => {
      const { c, user, bodies, panel } = await boot(locale);
      expect(document.documentElement.lang).toBe(locale);
      // The daily review was sent in the person's language, with the language code.
      await within(panel).findByText("OK.");
      // (Exact text: French typography uses narrow no-break spaces, which the default text matcher folds.)
      expect([...panel.querySelectorAll(".agent-you")].map((e) => e.textContent)).toEqual([c["agent.movePrompt"]]);
      expect(within(panel).getByRole("button", { name: c["agent.send"] })).toBeInTheDocument();
      expect(within(panel).getByLabelText(c["agent.messageLabel"])).toBeInTheDocument();
      expect(within(panel).getByText(c["agent.readAloud"])).toBeInTheDocument();
      expect(within(panel).getByRole("button", { name: c["agent.newConversation"] })).toBeInTheDocument();
      expect((within(panel).getByRole("combobox", { name: c["settings.language"] }) as HTMLSelectElement).value).toBe(locale);
      await within(panel).findByText("OK.");
      expect(bodies.length).toBeGreaterThan(0);
      for (const b of bodies) expect(b.lang).toBe(locale);

      await user.keyboard("{Escape}");
      const rail = screen.getByRole("navigation", { name: c["shell.primary"] });
      for (const k of ["nav.today", "nav.goals", "nav.decisions"] as const) expect(within(rail).getByRole("button", { name: c[k] })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 1, name: c["today.title"] })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: c["shell.talk"] })).toBeInTheDocument();
      expect(screen.getByText(c["shell.search"])).toBeInTheDocument();
    });
  }

  it("switching language in the agent panel changes the labels and the next step's language", async () => {
    const { user, bodies, panel } = await boot("en");
    await within(panel).findByText("OK.");
    await user.selectOptions(within(panel).getByRole("combobox", { name: "Language" }), "ja");
    const ja = CATALOGUES.ja;
    expect(within(panel).getByRole("button", { name: ja["agent.send"] })).toBeInTheDocument();
    await user.type(within(panel).getByLabelText(ja["agent.messageLabel"]), "今日は何をすべき？");
    await user.click(within(panel).getByRole("button", { name: ja["agent.send"] }));
    await vi.waitFor(() => expect(bodies.at(-1)!.lang).toBe("ja"));
    expect(bodies[0].lang).toBe("en");
  });
});
