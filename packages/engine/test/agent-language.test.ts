import { describe, expect, it } from "vitest";
import { AGENT_LANG_CODES, AGENT_LANGUAGES, AgentRequestError, SYSTEM_PROMPT, systemPromptFor, validateLang } from "../src/agent/protocol";
import { SYSTEM_PROMPT as PUBLIC_PROMPT } from "../src/agent/prompt.public";
import { formatMoney } from "../src/money";
import { orionLang, OrionLive } from "../src/live/orion";

describe("agent language", () => {
  it("knows exactly the eleven OS languages", () => {
    expect(AGENT_LANG_CODES).toEqual(["en", "es", "fr", "de", "it", "pt", "zh", "ja", "ko", "ms", "ta"]);
  });

  it("appends exactly one fixed line to the prompt for each language", () => {
    for (const lang of AGENT_LANG_CODES) {
      const p = systemPromptFor(lang);
      expect(p.startsWith(SYSTEM_PROMPT)).toBe(true);
      expect(p.split("\n").filter((l) => l.startsWith("Reply in "))).toEqual([`Reply in ${AGENT_LANGUAGES[lang]}. Keep ids, task keys, names and numbers exactly as they are.`]);
    }
  });

  it("neither edition's prompt sets a language of its own, so the line is the only one", () => {
    for (const p of [SYSTEM_PROMPT, PUBLIC_PROMPT]) expect(p).not.toMatch(/Reply in /);
  });

  it("accepts known codes, defaults to English when absent, refuses anything else", () => {
    expect(validateLang("ja")).toBe("ja");
    expect(validateLang(undefined)).toBe("en");
    for (const bad of ["xx", "FR", "fr-FR", "Reply in Klingon", 1, {}, "constructor", "hasOwnProperty"]) expect(() => validateLang(bad)).toThrow(AgentRequestError);
  });
});

describe("Orion language", () => {
  it("sends Orion's own code only for languages it supports, else English", () => {
    expect(["en", "es", "fr", "de", "zh", "ja", "ko"].map(orionLang)).toEqual(["en", "es", "fr", "de", "zh", "ja", "ko"]);
    expect(["it", "pt", "ms", "ta", "", null, undefined, "pt-BR"].map(orionLang)).toEqual(Array(8).fill("en"));
    expect(orionLang("fr-FR")).toBe("fr");
  });

  it("the live client sends X-Orion-Lang from the locale", async () => {
    const seen: string[] = [];
    const f = async (_u: string, init?: RequestInit) => {
      seen.push((init?.headers as Record<string, string>)["X-Orion-Lang"]);
      return new Response(JSON.stringify({ scores: [] }));
    };
    const input = { context: "c", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], factors: [{ id: "f", label: "F" }] };
    await new OrionLive({ fetch: f, lang: "ja" }).scoreFactors(input);
    await new OrionLive({ fetch: f, lang: "ms" }).scoreFactors(input);
    await new OrionLive({ fetch: f }).scoreFactors(input);
    expect(seen).toEqual(["ja", "en", "en"]);
  });
});

describe("formatMoney locale", () => {
  it("is unchanged without a locale and follows one when given", () => {
    expect(formatMoney(1_250_000, "USD")).toBe("$12,500");
    expect(formatMoney(1_250_000, "EUR", { locale: "de-DE" })).toMatch(/^12\.500\s€$/);
    expect(formatMoney(-1_250_000, "EUR", { locale: "fr-FR" })).toMatch(/^−12\s500\s€$/);
    expect(formatMoney(1_250_000, "USD", { locale: "ja-JP" })).toBe("$12,500");
  });
});
