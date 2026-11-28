import type { AgentBlock, AgentMessage } from "./protocol";
import type { ToolDef } from "./tools";

/**
 * The agent's conversation is kept in one block format (text, tool_use, tool_result) end to end, so the loop
 * and its tests do not depend on a provider. The server reaches the model through OpenRouter, whose chat endpoint
 * speaks the OpenAI shape; these two pure functions translate at that one boundary.
 */

export const OPENROUTER_CHAT = "https://openrouter.ai/api/v1/chat/completions";
/** Lightweight and fast (the founder's choice): GPT-6 Luna, pinned so behaviour does not shift under a moving alias. */
export const OPENROUTER_AGENT_MODEL = "openai/gpt-6-luna";

type OrMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

export function toOpenRouter(system: string, messages: AgentMessage[], tools: ToolDef[]) {
  const out: OrMessage[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (typeof m.content === "string") {
      out.push({ role: m.role === "assistant" ? "assistant" : "user", content: m.content } as OrMessage);
      continue;
    }
    if (m.role === "user") {
      // Tool results must directly follow the assistant turn that asked for them; any text comes after.
      for (const b of m.content) if (b.type === "tool_result") out.push({ role: "tool", tool_call_id: String(b.tool_use_id), content: `${b.is_error ? "ERROR: " : ""}${String(b.content)}` });
      const text = m.content.filter((b) => b.type === "text").map((b) => String(b.text)).join("\n");
      if (text) out.push({ role: "user", content: text });
    } else {
      const text = m.content.filter((b) => b.type === "text").map((b) => String(b.text)).join("\n");
      const calls = m.content.filter((b) => b.type === "tool_use").map((b) => ({ id: String(b.id), type: "function" as const, function: { name: String(b.name), arguments: JSON.stringify(b.input ?? {}) } }));
      out.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    }
  }
  return {
    messages: out,
    tools: tools.map((t) => ({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.input_schema } })),
  };
}

const STOP: Record<string, string> = { tool_calls: "tool_use", stop: "end_turn", length: "max_tokens", content_filter: "refusal" };

/** One OpenRouter choice back into Claude's blocks. Unparseable tool arguments become an input the tool rejects. */
export function fromOpenRouter(raw: unknown): { content: AgentBlock[]; stop_reason: string; usage: { prompt: number; completion: number } } {
  const r = raw as { choices?: { message?: { content?: unknown; tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number }; error?: { message?: string } };
  const choice = r?.choices?.[0];
  if (!choice?.message) throw new Error(r?.error?.message ?? "The model sent no answer.");
  const content: AgentBlock[] = [];
  const text = typeof choice.message.content === "string" ? choice.message.content : "";
  if (text.trim()) content.push({ type: "text", text });
  for (const [i, c] of (choice.message.tool_calls ?? []).entries()) {
    let input: unknown = {};
    try {
      input = JSON.parse(c.function?.arguments || "{}");
    } catch {
      input = { _unparseable: c.function?.arguments?.slice(0, 200) ?? "" };
    }
    content.push({ type: "tool_use", id: c.id || `call_${i}`, name: String(c.function?.name ?? ""), input: input && typeof input === "object" && !Array.isArray(input) ? input : {} });
  }
  const hasCalls = content.some((b) => b.type === "tool_use");
  const stop = hasCalls ? "tool_use" : (STOP[choice.finish_reason ?? "stop"] ?? "end_turn");
  if (!content.length) content.push({ type: "text", text: stop === "refusal" ? "I can't help with that one." : "Done." });
  return { content, stop_reason: stop, usage: { prompt: r.usage?.prompt_tokens ?? 0, completion: r.usage?.completion_tokens ?? 0 } };
}
