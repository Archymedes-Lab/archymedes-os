import { describe, expect, test } from "bun:test";
import { stripeConnector, verifyStripeSignature } from "../src/connectors/stripe";
import { calendarConnector } from "../src/connectors/calendar";
import { hmacHex } from "../src/bytes";
import { syncAll } from "../src/sync";
import { charge, newVault } from "./helpers";

type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>;
const fake = (h: Handler) => ((u: string | URL | Request, i?: RequestInit) => Promise.resolve(h(new URL(String(u)), i))) as typeof fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("stripe connector", () => {
  test("backfills charges page by page, then follows events; replays are no-ops", async () => {
    const charges = Array.from({ length: 5 }, (_, i) => charge({ id: `ch_s${i}`, created: 1_700_000_000 + i }));
    const calls: string[] = [];
    let eventsServed = false;
    const f = fake((url) => {
      calls.push(url.pathname);
      expect(url.searchParams.size).toBeGreaterThan(0);
      if (url.pathname === "/v1/charges") {
        const after = url.searchParams.get("starting_after");
        const start = after ? charges.findIndex((c) => c.id === after) + 1 : 0;
        const page = charges.slice(start, start + 2);
        return json({ data: page, has_more: start + 2 < charges.length });
      }
      if (url.pathname === "/v1/events") {
        expect(url.searchParams.getAll("types[]")).toContain("charge.refunded");
        if (eventsServed) return json({ data: [], has_more: false });
        eventsServed = true;
        return json({ data: [{ id: "evt_1", created: 1_800_000_000, data: { object: { ...charges[0], amount_refunded: 10_000, refunded: true } } }], has_more: false });
      }
      return json({}, 404);
    });
    const { vault } = await newVault();
    const c = stripeConnector({ key: "rk_test_x", account: "acct", fetch: f, maxPages: 2, nowSec: () => 1_800_000_100 });
    const first = await syncAll(vault, c);
    expect(first).toMatchObject({ appended: 5, more: false, error: null });
    const second = await syncAll(vault, c);
    expect(second.appended).toBe(1); // the refund
    expect((await vault.records()).find((r) => r.externalId === "ch_s0")?.data.amountRefunded).toBe(10_000);
    const third = await syncAll(vault, c);
    expect(third).toMatchObject({ appended: 0 });
    expect(calls.filter((p) => p === "/v1/charges").length).toBe(3);
  });

  test("a refused key is a non-retryable error recorded on the cursor", async () => {
    const { vault } = await newVault();
    const c = stripeConnector({ key: "bad", account: "acct", fetch: fake(() => json({ error: { message: "Invalid API Key provided" } }, 401)) });
    const r = await syncAll(vault, c);
    expect(r.error).toContain("unauthorized");
    expect(vault.cursor("stripe", "acct").error).toContain("Invalid API Key");
  });

  test("webhook signatures", async () => {
    const body = JSON.stringify({ id: "evt_1" });
    const t = 1_800_000_000;
    const sig = await hmacHex("whsec_test", `${t}.${body}`);
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec_test", t + 10)).toBe(true);
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec_test", t + 1000)).toBe(false); // replay window
    expect(await verifyStripeSignature(body + " ", `t=${t},v1=${sig}`, "whsec_test", t)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec_other", t)).toBe(false);
    expect(await verifyStripeSignature(body, null, "whsec_test", t)).toBe(false);
  });
});

describe("calendar connector", () => {
  test("full sync, then incremental with the sync token; a 410 restarts a full sync", async () => {
    let phase = 0;
    const f = fake((url, init) => {
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer at-1");
      const st = url.searchParams.get("syncToken");
      const pt = url.searchParams.get("pageToken");
      if (!st && !pt) return json({ items: [{ id: "e1", status: "confirmed", summary: "Kickoff", start: { dateTime: "2026-11-02T09:00:00Z" }, organizer: { self: true } }], nextPageToken: "p2" });
      if (pt === "p2") return json({ items: [{ id: "e2", status: "confirmed", summary: "Review", start: { dateTime: "2026-11-03T09:00:00Z" }, organizer: { email: "x@acme.com" } }], nextSyncToken: "s1" });
      if (st === "s1" && phase === 0) {
        phase = 1;
        return json({ items: [{ id: "e2", status: "cancelled" }], nextSyncToken: "s2" });
      }
      if (st === "s2") return json({}, 410);
      return json({}, 400);
    });
    const { vault } = await newVault();
    const c = calendarConnector({ accessToken: async () => "at-1", account: "g-1", fetch: f, now: () => Date.parse("2026-11-27T00:00:00Z") });
    expect((await syncAll(vault, c)).appended).toBe(2);
    const recs = await vault.records({ kind: "event" });
    expect(recs.find((r) => r.externalId === "e2")).toMatchObject({ authorClass: "external", trust: "unverified" });
    expect((await syncAll(vault, c)).appended).toBe(1);
    expect((await vault.records({ kind: "event" })).find((r) => r.externalId === "e2")?.data.status).toBe("cancelled");
    // Expired token → full resync from scratch; the same events are replays (no new events except none).
    const r = await syncAll(vault, c);
    expect(r.error).toBeNull();
    expect(JSON.parse(vault.cursor("calendar", "g-1").cursor!)).toEqual({ syncToken: "s1" });
  });
});
