import { describe, expect, it, vi } from "vitest";
import { ctxRelay } from "../src/ctx-relay";

const env = { PUBLIC_ORIGIN: "https://os.archymedes.xyz", CTX_URL: "https://ctx.test" };
const KEY = "ctxk_ab12cd34_s3cretS3cretS3cret";
const req = (headers: Record<string, string>, body: unknown = { project: "archymedes-os" }) => new Request("https://os.archymedes.xyz/api/ctx", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("ctx relay", () => {
  it("forwards the caller's own key to ctx-engine for get_project_context and returns the context", async () => {
    const up = vi.fn(async () => new Response(JSON.stringify({ result: { structuredContent: { name: "Archymedes OS", revision: 7 } } }), { status: 200 }));
    const r = await ctxRelay(req({ "X-Archymedes": "1", Origin: env.PUBLIC_ORIGIN, Authorization: `Bearer ${KEY}` }), env, up as unknown as typeof fetch);
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    expect(await r.json()).toEqual({ context: { name: "Archymedes OS", revision: 7 } });
    const [url, init] = up.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ctx.test/mcp");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
  });
  it("refuses other sites, missing app header, bad keys and oversized bodies, without calling upstream", async () => {
    const up = vi.fn();
    const f = up as unknown as typeof fetch;
    expect((await ctxRelay(req({ "X-Archymedes": "1", Origin: "https://evil.example", Authorization: `Bearer ${KEY}` }), env, f)).status).toBe(403);
    expect((await ctxRelay(req({ Authorization: `Bearer ${KEY}` }), env, f)).status).toBe(403);
    expect((await ctxRelay(req({ "X-Archymedes": "1", Authorization: `Bearer ${KEY}` }), env, f)).status).toBe(403); // no Origin
    expect((await ctxRelay(req({ "X-Archymedes": "1", Origin: env.PUBLIC_ORIGIN, Authorization: "Bearer nope" }), env, f)).status).toBe(403);
    expect((await ctxRelay(req({ "X-Archymedes": "1", Origin: env.PUBLIC_ORIGIN, Authorization: `Bearer ${KEY}` }, { project: "x".repeat(3000) }), env, f)).status).toBe(413);
    expect(up).not.toHaveBeenCalled();
  });
  it("passes a refused key or unknown project back as a clear error", async () => {
    const r401 = await ctxRelay(req({ "X-Archymedes": "1", Origin: env.PUBLIC_ORIGIN, Authorization: `Bearer ${KEY}` }), env, (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch);
    expect(r401.status).toBe(403);
    const down = await ctxRelay(req({ "X-Archymedes": "1", Origin: env.PUBLIC_ORIGIN, Authorization: `Bearer ${KEY}` }), env, (async () => Promise.reject(new Error("down"))) as unknown as typeof fetch);
    expect(down.status).toBe(502);
  });
  it("limits each visitor to 30 requests a minute", async () => {
    const up = (async () => new Response(JSON.stringify({ result: { structuredContent: {} } }))) as unknown as typeof fetch;
    const h = { "X-Archymedes": "1", Origin: env.PUBLIC_ORIGIN, Authorization: `Bearer ${KEY}`, "CF-Connecting-IP": "203.0.113.9" };
    const t0 = 1_000_000;
    for (let i = 0; i < 30; i++) expect((await ctxRelay(req(h), env, up, t0 + i)).status).toBe(200);
    expect((await ctxRelay(req(h), env, up, t0 + 31)).status).toBe(429);
    expect((await ctxRelay(req(h), env, up, t0 + 61_000)).status).toBe(200);
  });
});
