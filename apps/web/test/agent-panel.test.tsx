import { configure, render, screen, within } from "@testing-library/react";

// These flows wait on several async steps (policy, vault, model); give them room under a loaded test run.
configure({ asyncUtilTimeout: 10_000 });
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserBackend } from "@/lib/backend";
import { OsApp } from "@/components/Shell";

const now = () => "2026-11-25T08:00:00.000Z";
function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

/** A fake /api/agent: each POST gets the next scripted reply; the conversation it was sent is recorded. */
function fakeAgent(replies: ((sent: { role: string; content: unknown }[]) => unknown)[]) {
  const sent: { role: string; content: unknown }[][] = [];
  let i = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/agent/status") return new Response(JSON.stringify({ enabled: true }));
    if (url === "/api/agent") {
      const body = JSON.parse(String(init?.body)) as { messages: { role: string; content: unknown }[] };
      expect((init?.headers as Record<string, string>)["X-Archymedes"]).toBe("1");
      sent.push(body.messages);
      return new Response(JSON.stringify(replies[i++](body.messages)));
    }
    return new Response("{}", { status: 404 });
  }));
  return sent;
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("Archymedes agent panel", { timeout: 30_000 }, () => {
  it("opens with the daily review, acts in the workspace, and waits for a tap on consequential steps", async () => {
    const user = userEvent.setup();
    let taskId = "";
    const sent = fakeAgent([
      () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "a", name: "create_task", input: { title: "Call Acme about renewal", impact: 4 } }] }),
      (h) => {
        const r = (h[h.length - 1].content as { content: string }[])[0];
        taskId = JSON.parse(r.content).task.id;
        return { stop_reason: "end_turn", content: [{ type: "text", text: "Added a renewal call for Acme. Next: start it today." }] };
      },
      () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "b", name: "complete_task", input: { taskId, evidence: "Acme renewed" } }] }),
      (h) => ({ stop_reason: "end_turn", content: [{ type: "text", text: String((h[h.length - 1].content as { content: string }[])[0].content).includes("declined") ? "Left it open." : "Done." }] }),
    ]);
    render(<OsApp backend={browserBackend(memory(), now)} />);
    await user.type(await screen.findByLabelText("Company"), "Placeholder Co");
    await user.type(screen.getByLabelText("Your name"), "Alex Admin");
    await user.click(screen.getByRole("button", { name: "Create workspace" }));

    // Once a day the OS opens the agent and asks it to move things forward.
    const panel = await screen.findByRole("dialog", { name: "Archymedes" });
    expect(await within(panel).findByText(/^Move things forward:/)).toBeInTheDocument();
    expect(await within(panel).findByText(/Added CMP-\d{4} “Call Acme about renewal”/)).toBeInTheDocument();
    expect(await within(panel).findByText("Added a renewal call for Acme. Next: start it today.")).toBeInTheDocument();

    // A consequential step shows a card and does not run until tapped.
    await user.type(within(panel).getByLabelText("Message Archymedes"), "Acme renewed, mark it done");
    await user.click(within(panel).getByRole("button", { name: "Send" }));
    const card = await within(panel).findByRole("group", { name: "Confirm a step" });
    expect(card).toHaveTextContent(/Mark CMP-\d{4} “Call Acme about renewal” done\. Proof: Acme renewed/);
    await user.click(within(card).getByRole("button", { name: "Skip" }));
    expect(await within(panel).findByText("Left it open.")).toBeInTheDocument();
    expect(within(card).getByText("Skipped")).toBeInTheDocument();

    // The server only ever received the agent's own conversation shape.
    expect(sent[0][0]).toMatchObject({ role: "user" });
    expect(sent.at(-1)!.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user", "assistant", "user"]);
  });

  it("is hidden when the deployment has no agent key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ enabled: false }))));
    const user = userEvent.setup();
    render(<OsApp backend={browserBackend(memory(), now)} />);
    await user.type(await screen.findByLabelText("Company"), "Placeholder Co");
    await user.type(screen.getByLabelText("Your name"), "Alex Admin");
    await user.click(screen.getByRole("button", { name: "Create workspace" }));
    await screen.findByRole("heading", { name: "Today", level: 1 });
    expect(screen.queryByRole("button", { name: "Talk to Archymedes" })).not.toBeInTheDocument();
  });

  it("with a linked vault, opening the OS imports live revenue once and the agent sees the vault", async () => {
    const user = userEvent.setup();
    const imports: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/agent/status") return new Response(JSON.stringify({ enabled: true }));
      if (url === "/api/vault") return new Response(JSON.stringify({ linked: true, vaultId: "archymedes", sources: [{ source: "stripe", lastSync: null, error: null }, { source: "ctx", lastSync: null, error: null }] }));
      if (url === "/api/vault/payments") {
        imports.push(url);
        return new Response(JSON.stringify({ payments: [{ id: "ch_live_1", occurredAt: "2026-11-03T10:00:00.000Z", netMinor: 120000, currency: "EUR", status: "succeeded", customer: "cus_a" }] }));
      }
      if (url === "/api/agent") return new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: "Revenue is in." }] }));
      return new Response("{}", { status: 404 });
    }));
    const store = memory();
    render(<OsApp backend={browserBackend(store, now)} />);
    await user.type(await screen.findByLabelText("Company"), "Placeholder Co");
    await user.type(screen.getByLabelText("Your name"), "Alex Admin");
    await user.click(screen.getByRole("button", { name: "Create workspace" }));
    const panel = await screen.findByRole("dialog", { name: "Archymedes" });
    expect(await within(panel).findByText(/Live vault connected: stripe, ctx/)).toBeInTheDocument();
    await vi.waitFor(() => expect(imports.length).toBe(1));
  });
});
