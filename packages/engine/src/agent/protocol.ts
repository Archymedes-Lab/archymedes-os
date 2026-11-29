import { AGENT_LANG_CODES, DEFAULT_AGENT_LANG, isAgentLang, languageLine, type AgentLang } from "./language";
import { SYSTEM_PROMPT } from "./prompt";
import { TOOL_DEFS } from "./tools";

/**
 * The fixed half of the OS agent, shared by the browser (which runs the loop and the tools) and the server (which
 * holds the model key and is the only place a model call is made). The server never takes a system prompt or tool
 * list from the browser: it uses these, so the endpoint cannot be used as a general-purpose model proxy.
 */

export const MAX_STEPS = 12;

export { SYSTEM_PROMPT };
export { AGENT_LANGUAGES, AGENT_LANG_CODES, isAgentLang, type AgentLang } from "./language";

export const AGENT_TOOLS = TOOL_DEFS;
const TOOL_NAMES = new Set(TOOL_DEFS.map((t) => t.name));

export type AgentBlock = Record<string, unknown> & { type: string };
export interface AgentMessage {
  role: "user" | "assistant";
  content: string | AgentBlock[];
}

export class AgentRequestError extends Error {}

const LIMITS = { messages: 80, text: 8_000, toolResult: 24_000, total: 600_000 };
const USER_BLOCKS = new Set(["text", "tool_result"]);
// Assistant turns are echoed back exactly as the model sent them (thinking blocks must not be edited).
const ASSISTANT_BLOCKS = new Set(["text", "thinking", "redacted_thinking", "tool_use", "fallback"]);

/**
 * The language the person works in, as the browser sent it. Missing means English (older clients); anything that is
 * not one of the known codes is refused rather than guessed, so nothing the client writes reaches the prompt.
 */
export function validateLang(raw: unknown): AgentLang {
  if (raw === undefined || raw === null) return DEFAULT_AGENT_LANG;
  if (!isAgentLang(raw)) throw new AgentRequestError(`lang must be one of ${AGENT_LANG_CODES.join(", ")}`);
  return raw;
}

/** The system prompt for one step: the fixed prompt (whichever edition is built) plus exactly one language line. */
export const systemPromptFor = (lang: AgentLang) => `${SYSTEM_PROMPT}\n\n${languageLine(lang)}`;

/**
 * Validates the conversation the browser sends. It may only contain what this agent produces: the person's text,
 * results of this agent's tools, and the model's own earlier turns, unchanged.
 */
export function validateMessages(raw: unknown): AgentMessage[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > LIMITS.messages) throw new AgentRequestError(`messages must be 1-${LIMITS.messages} turns`);
  if (JSON.stringify(raw).length > LIMITS.total) throw new AgentRequestError("Conversation too long: start a new one.");
  const out: AgentMessage[] = [];
  raw.forEach((m, i) => {
    if (!m || typeof m !== "object") throw new AgentRequestError(`messages[${i}] must be an object`);
    const { role, content } = m as { role?: unknown; content?: unknown };
    if (role !== "user" && role !== "assistant") throw new AgentRequestError(`messages[${i}].role must be user or assistant`);
    if (i === 0 && role !== "user") throw new AgentRequestError("The conversation must start with the person.");
    if (typeof content === "string") {
      if (role !== "user" || !content.trim() || content.length > LIMITS.text) throw new AgentRequestError(`messages[${i}] text must be 1-${LIMITS.text} characters`);
      out.push({ role, content });
      return;
    }
    if (!Array.isArray(content) || content.length === 0 || content.length > 40) throw new AgentRequestError(`messages[${i}].content must be text or 1-40 blocks`);
    for (const [j, b] of content.entries()) {
      if (!b || typeof b !== "object" || typeof (b as AgentBlock).type !== "string") throw new AgentRequestError(`messages[${i}].content[${j}] must be a block`);
      const blk = b as AgentBlock;
      if (role === "user") {
        if (!USER_BLOCKS.has(blk.type)) throw new AgentRequestError(`messages[${i}]: a person's turn may hold only text and tool results`);
        if (blk.type === "text" && (typeof blk.text !== "string" || blk.text.length > LIMITS.text)) throw new AgentRequestError(`messages[${i}].content[${j}].text too long`);
        if (blk.type === "tool_result") {
          if (typeof blk.tool_use_id !== "string" || typeof blk.content !== "string" || blk.content.length > LIMITS.toolResult) throw new AgentRequestError(`messages[${i}].content[${j}] is not a valid tool result`);
          if (Object.keys(blk).some((k) => !["type", "tool_use_id", "content", "is_error"].includes(k))) throw new AgentRequestError(`messages[${i}].content[${j}] has unexpected fields`);
        }
      } else {
        if (!ASSISTANT_BLOCKS.has(blk.type)) throw new AgentRequestError(`messages[${i}]: unexpected block ${blk.type}`);
        if (blk.type === "tool_use" && !TOOL_NAMES.has(String(blk.name))) throw new AgentRequestError(`messages[${i}]: unknown tool ${String(blk.name)}`);
      }
    }
    out.push({ role, content: content as AgentBlock[] });
  });
  if (out[out.length - 1].role !== "user") throw new AgentRequestError("The last turn must be the person's (or tool results).");
  return out;
}
