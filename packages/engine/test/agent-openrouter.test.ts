import { describe, expect, it } from "vitest";
import { fromOpenRouter, OPENROUTER_AGENT_MODEL, toOpenRouter } from "../src/agent/openrouter";
import { AGENT_TOOLS, SYSTEM_PROMPT, type AgentMessage } from "../src/agent/protocol";

describe("OpenRouter translation", () => {
  it("is pinned to GPT-6 Luna", () => expect(OPENROUTER_AGENT_MODEL).toBe("openai/gpt-6-luna"));

  it("turns block history into chat messages: tool calls, then their results, in order", () => {
    const h: AgentMessage[] = [
      { role: "user", content: "add a task" },
      { role: "assistant", content: [{ type: "text", text: "On it." }, { type: "tool_use", id: "c1", name: "create_task", input: { title: "X" } }, { type: "tool_use", id: "c2", name: "list_goals", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "{\"ok\":1}" }, { type: "tool_result", tool_use_id: "c2", content: "boom", is_error: true }] },
    ];
    const { messages, tools } = toOpenRouter(SYSTEM_PROMPT, h, AGENT_TOOLS);
    expect(messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool", "tool"]);
    expect(messages[2]).toMatchObject({ content: "On it.", tool_calls: [{ id: "c1", function: { name: "create_task", arguments: "{\"title\":\"X\"}" } }, { id: "c2" }] });
    expect(messages[4]).toEqual({ role: "tool", tool_call_id: "c2", content: "ERROR: boom" });
    expect(tools.map((t) => t.function.name)).toEqual(AGENT_TOOLS.map((t) => t.name));
  });

  it("turns a reply back into blocks; bad tool arguments become an input the tool rejects", () => {
    const r = fromOpenRouter({ choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "a", function: { name: "create_task", arguments: "{\"title\":\"Y\"}" } }, { id: "b", function: { name: "add_note", arguments: "{oops" } }] } }], usage: { prompt_tokens: 10, completion_tokens: 3 } });
    expect(r.stop_reason).toBe("tool_use");
    expect(r.content).toEqual([{ type: "tool_use", id: "a", name: "create_task", input: { title: "Y" } }, { type: "tool_use", id: "b", name: "add_note", input: { _unparseable: "{oops" } }]);
    expect(fromOpenRouter({ choices: [{ finish_reason: "stop", message: { content: "Done: CMP-0004 added." } }] })).toMatchObject({ stop_reason: "end_turn", content: [{ type: "text", text: "Done: CMP-0004 added." }] });
    expect(fromOpenRouter({ choices: [{ finish_reason: "length", message: { content: "partial" } }] }).stop_reason).toBe("max_tokens");
    expect(() => fromOpenRouter({ error: { message: "No endpoints" } })).toThrow("No endpoints");
  });
});
