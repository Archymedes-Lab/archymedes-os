/**
 * The languages the OS agent replies in. The browser sends one of these codes with each step; the server turns it
 * into exactly one fixed sentence from this table and appends it to the system prompt. Free text from the client
 * never reaches the prompt, and an unknown code is refused.
 *
 * Kept apart from prompt.ts so both editions (prompt.ts and prompt.public.ts) get the same line.
 */

export const AGENT_LANGUAGES = {
  en: "English",
  es: "Spanish",
  fr: "French",
  de: "German",
  it: "Italian",
  pt: "Portuguese",
  zh: "Simplified Chinese",
  ja: "Japanese",
  ko: "Korean",
  ms: "Malay",
  ta: "Tamil",
} as const;

export type AgentLang = keyof typeof AGENT_LANGUAGES;
export const AGENT_LANG_CODES = Object.keys(AGENT_LANGUAGES) as AgentLang[];
export const DEFAULT_AGENT_LANG: AgentLang = "en";

export const isAgentLang = (v: unknown): v is AgentLang => typeof v === "string" && Object.prototype.hasOwnProperty.call(AGENT_LANGUAGES, v);

/** The one sentence appended to the system prompt for a language. */
export const languageLine = (lang: AgentLang) => `Reply in ${AGENT_LANGUAGES[lang]}. Keep ids, task keys, names and numbers exactly as they are.`;
