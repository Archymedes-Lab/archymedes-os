import type { AgentBlock, AgentMessage } from "./protocol";
import { MAX_STEPS } from "./protocol";
import type { AgentPort } from "./tools";
import { previewOf, runTool, tierOf } from "./tools";

/**
 * The agent loop, run where the workspace lives (the browser): send the conversation to the model endpoint, run
 * the tools it asks for against the local engine, ask the person before consequential steps, send the results
 * back, until the model finishes. History is append-only: the model's turns are kept exactly as received.
 */

export interface ModelReply {
  content: AgentBlock[];
  stop_reason: string | null;
}

export type AgentEvent =
  | { kind: "text"; text: string }
  | { kind: "tool"; name: string; summary: string; ok: boolean }
  | { kind: "confirm"; name: string; preview: string }
  | { kind: "declined"; name: string; preview: string }
  | { kind: "stopped"; reason: "refusal" | "max_tokens" | "steps" | "error"; detail?: string };

export interface LoopDeps {
  send(messages: AgentMessage[]): Promise<ModelReply>;
  port: AgentPort;
  /** Ask the person to confirm a consequential step; resolves true to run it. */
  confirm(step: { name: string; input: Record<string, unknown>; preview: string }): Promise<boolean>;
  onEvent(e: AgentEvent): void;
  maxSteps?: number;
}

/** Runs one exchange: the person's message, then as many model/tool steps as it takes. Returns the new history. */
export async function converse(history: AgentMessage[], userText: string, deps: LoopDeps): Promise<AgentMessage[]> {
  const h: AgentMessage[] = [...history, { role: "user", content: userText }];
  const max = deps.maxSteps ?? MAX_STEPS;
  for (let step = 0; step < max; step++) {
    let reply: ModelReply;
    try {
      reply = await deps.send(h);
    } catch (e) {
      deps.onEvent({ kind: "stopped", reason: "error", detail: e instanceof Error ? e.message : String(e) });
      // The person's message stays; the next send retries from here.
      return h;
    }
    h.push({ role: "assistant", content: reply.content });
    for (const b of reply.content) if (b.type === "text" && typeof b.text === "string" && b.text.trim()) deps.onEvent({ kind: "text", text: b.text });

    if (reply.stop_reason === "refusal") {
      deps.onEvent({ kind: "stopped", reason: "refusal" });
      return h;
    }
    const calls = reply.content.filter((b) => b.type === "tool_use");
    if (reply.stop_reason !== "tool_use" || !calls.length) {
      if (reply.stop_reason === "max_tokens") deps.onEvent({ kind: "stopped", reason: "max_tokens" });
      return h;
    }
    // Every tool_use gets its result, all in one user turn (keeps parallel tool use working).
    const results: AgentBlock[] = [];
    for (const c of calls) {
      const name = String(c.name);
      const input = (c.input && typeof c.input === "object" ? c.input : {}) as Record<string, unknown>;
      if ((await tierOf(name, input, deps.port)) === "confirm") {
        const preview = await previewOf(name, input, deps.port);
        deps.onEvent({ kind: "confirm", name, preview });
        if (!(await deps.confirm({ name, input, preview }))) {
          deps.onEvent({ kind: "declined", name, preview });
          results.push({ type: "tool_result", tool_use_id: String(c.id), content: "The person declined this step. Do not retry it unless they ask." });
          continue;
        }
      }
      const r = await runTool(name, input, deps.port);
      deps.onEvent({ kind: "tool", name, summary: r.summary, ok: r.ok });
      results.push({ type: "tool_result", tool_use_id: String(c.id), content: r.content, ...(r.ok ? {} : { is_error: true }) });
    }
    h.push({ role: "user", content: results });
  }
  deps.onEvent({ kind: "stopped", reason: "steps" });
  return h;
}
