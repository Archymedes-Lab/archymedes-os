import { describe, expect, it } from "vitest";
import { VaultBridge } from "../src/vault-bridge";

const TOKEN = "t".repeat(48);

function fakeVault(google: "ok" | "unconfigured" = "unconfigured") {
  const seen: { method: string; path: string; auth: string | null; body?: unknown }[] = [];
  const VAULT = {
    async fetch(req: Request) {
      const u = new URL(req.url);
      const text = await req.text();
      seen.push({ method: req.method, path: u.pathname, auth: req.headers.get("authorization"), body: text ? JSON.parse(text) : undefined });
      if (u.pathname === "/v1/owners/user_chris") return Response.json({ vaultId: "archymedes" });
      if (u.pathname.startsWith("/v1/owners/")) return Response.json({ error: "none" }, { status: 404 });
      if (u.pathname === "/v1/vaults/archymedes/schedule") return Response.json({ upserted: 1, deleted: 0, unchanged: 0 });
      if (u.pathname === "/v1/vaults/archymedes/notify") return Response.json({ settings: { timeZone: "Asia/Singapore" }, devices: [], email: { configured: true }, push: { configured: true, publicKey: "BPub" } });
      if (u.pathname === "/v1/vaults/archymedes/notify/settings" && req.method === "PUT") return Response.json({ timeZone: "Europe/Berlin" });
      if (u.pathname === "/v1/vaults/archymedes/notify/push" && req.method === "POST") return Response.json({ deviceId: "dev1234567" }, { status: 201 });
      if (u.pathname.startsWith("/v1/vaults/archymedes/notify/push/") && req.method === "DELETE") return Response.json({ removed: true });
      if (u.pathname === "/v1/vaults/archymedes/notify/test") return Response.json({ email: { ok: true, status: 200 }, push: [] });
      if (u.pathname === "/v1/vaults/archymedes/connectors/google") {
        return google === "ok" ? Response.json({ url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=x" }) : Response.json({ error: "Google sign-in is not configured" }, { status: 501 });
      }
      return Response.json({ error: "not found" }, { status: 404 });
    },
  };
  return { seen, bridge: new VaultBridge({ VAULT, VAULT_ADMIN_TOKEN: TOKEN }, () => Date.parse("2026-11-29T12:00:00Z")) };
}
const post = (path: string, body: unknown) => new Request(`https://os.archymedes.xyz${path}`, { method: "POST", body: JSON.stringify(body) });
const get = (path: string) => new Request(`https://os.archymedes.xyz${path}`);
const USER = { sub: "user_chris" };

describe("bridge: schedule and notifications", () => {
  it("owner only: signed-out and unlinked people reach nothing", async () => {
    const { bridge, seen } = fakeVault();
    for (const [req, path] of [[post("/api/vault/schedule", { tasks: [] }), "/api/vault/schedule"], [get("/api/vault/notify"), "/api/vault/notify"], [post("/api/vault/google", {}), "/api/vault/google"]] as const) {
      expect(await (await bridge.handle(req.clone() as Request, null, path)).json()).toMatchObject({ linked: false, reason: "signed_out" });
      expect(await (await bridge.handle(req.clone() as Request, { sub: "user_stranger" }, path)).json()).toEqual({ linked: false, reason: "no_vault" });
    }
    expect(seen.every((s) => !s.path.startsWith("/v1/vaults"))).toBe(true);
  });

  it("forwards the schedule, settings, devices and tests to the owner's vault with the operator token", async () => {
    const { bridge, seen } = fakeVault();
    const sched = { tasks: [{ id: "task_1", key: "CMP-0042", title: "Call Acme", at: "2026-12-02T14:30", tz: "Asia/Singapore", remindBefore: 30, status: "todo" }] };
    expect(await (await bridge.handle(post("/api/vault/schedule", sched), USER, "/api/vault/schedule")).json()).toEqual({ upserted: 1, deleted: 0, unchanged: 0 });
    expect(seen.find((s) => s.path === "/v1/vaults/archymedes/schedule")).toMatchObject({ method: "POST", body: sched, auth: `Bearer ${TOKEN}` });
    expect(await (await bridge.handle(get("/api/vault/notify"), USER, "/api/vault/notify")).json()).toMatchObject({ push: { publicKey: "BPub" } });
    await bridge.handle(post("/api/vault/notify/settings", { timeZone: "Europe/Berlin" }), USER, "/api/vault/notify/settings");
    expect(seen.find((s) => s.path === "/v1/vaults/archymedes/notify/settings")).toMatchObject({ method: "PUT", body: { timeZone: "Europe/Berlin" } });
    const dev = await bridge.handle(post("/api/vault/notify/push", { subscription: { endpoint: "https://push.example/x" } }), USER, "/api/vault/notify/push");
    expect(dev.status).toBe(201);
    await bridge.handle(post("/api/vault/notify/push/remove", { deviceId: "dev1234567" }), USER, "/api/vault/notify/push/remove");
    expect(seen.find((s) => s.method === "DELETE")).toMatchObject({ path: "/v1/vaults/archymedes/notify/push/dev1234567" });
    expect((await bridge.handle(post("/api/vault/notify/push/remove", { deviceId: "../../x" }), USER, "/api/vault/notify/push/remove")).status).toBe(400);
    expect(await (await bridge.handle(post("/api/vault/notify/test", {}), USER, "/api/vault/notify/test")).json()).toMatchObject({ email: { ok: true } });
    expect((await bridge.handle(new Request("https://os.archymedes.xyz/api/vault/schedule", { method: "POST", body: "not json" }), USER, "/api/vault/schedule")).status).toBe(400);
    expect(seen.filter((s) => s.path.startsWith("/v1/")).every((s) => s.auth === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("Connect Google Calendar: the consent URL, or a clear not-configured answer", async () => {
    const off = fakeVault("unconfigured");
    expect(await (await off.bridge.handle(post("/api/vault/google", {}), USER, "/api/vault/google")).json()).toEqual({ configured: false, message: "Google Calendar is not configured on the vault yet." });
    const on = fakeVault("ok");
    expect(await (await on.bridge.handle(post("/api/vault/google", {}), USER, "/api/vault/google")).json()).toEqual({ configured: true, url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=x" });
  });
});
