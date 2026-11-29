import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, compose, emailOf, formatter, inQuiet, meetingBrief, mergeSettings, partyFacts, plan, sendEmail, taskBrief, type EventItem, type NotifySettings, type TaskItem } from "../src/notify";
import { EN, fill, languageOf, TEMPLATES, TEMPLATE_KEYS } from "../src/notify-templates";
import { localParts, nextLocalTime, validLocalAt, validTimeZone, zonedToUtc } from "../src/zoned";
import type { RecordBody } from "../src/events";

const iso = (ms: number) => new Date(ms).toISOString();
const at = (s: string) => Date.parse(s);
const S = (over: Partial<NotifySettings> = {}): NotifySettings => ({ ...DEFAULT_SETTINGS, channels: { email: true, push: true }, email: "chris@archymedes.xyz", timeZone: "Asia/Singapore", ...over });
const task = (over: Partial<TaskItem> = {}): TaskItem => ({ id: "task_1", key: "CMP-0042", title: "Call Acme", at: "2026-12-02T14:30", tz: "Asia/Singapore", remindBefore: 30, status: "todo", goal: "Win Acme", doneWhen: ["Call logged"], ...over });
const never = () => false;

describe("zoned time", () => {
  test("local date-times and zones are validated", () => {
    expect(validLocalAt("2026-12-02T14:30")).toBe(true);
    for (const bad of ["2026-02-30T10:00", "2026-12-02T24:00", "2026-12-02 14:30", "2026-12-02T14:30:00", "", 5]) expect(validLocalAt(bad)).toBe(false);
    expect(validTimeZone("Asia/Singapore")).toBe(true);
    expect(validTimeZone("America/New_York")).toBe(true);
    expect(validTimeZone("Mars/Olympus")).toBe(false);
    expect(validTimeZone("../etc")).toBe(false);
  });

  test("Singapore has no DST: 14:30 local is 06:30Z all year", () => {
    expect(iso(zonedToUtc("2026-12-02T14:30", "Asia/Singapore"))).toBe("2026-12-02T06:30:00.000Z");
    expect(iso(zonedToUtc("2026-06-02T14:30", "Asia/Singapore"))).toBe("2026-06-02T06:30:00.000Z");
  });

  test("Europe/Berlin and America/New_York across DST, including the gap and the repeated hour", () => {
    expect(iso(zonedToUtc("2026-01-15T09:00", "Europe/Berlin"))).toBe("2026-01-15T08:00:00.000Z");
    expect(iso(zonedToUtc("2026-07-15T09:00", "Europe/Berlin"))).toBe("2026-07-15T07:00:00.000Z");
    // 29 Mar 2026: 02:30 does not exist in Berlin; it resolves to 03:30 CEST.
    expect(iso(zonedToUtc("2026-03-29T02:30", "Europe/Berlin"))).toBe("2026-03-29T01:30:00.000Z");
    // 25 Oct 2026: 02:30 happens twice; the first (CEST) is chosen.
    expect(iso(zonedToUtc("2026-10-25T02:30", "Europe/Berlin"))).toBe("2026-10-25T00:30:00.000Z");
    expect(iso(zonedToUtc("2026-03-08T02:30", "America/New_York"))).toBe("2026-03-08T07:30:00.000Z");
    expect(iso(zonedToUtc("2026-11-01T01:30", "America/New_York"))).toBe("2026-11-01T05:30:00.000Z");
    expect(iso(zonedToUtc("2026-12-02T09:00", "America/New_York"))).toBe("2026-12-02T14:00:00.000Z");
    // Round trip at every hour of a DST day reads back the same wall clock (except inside the gap).
    for (let h = 0; h < 24; h++) {
      if (h === 2) continue;
      const local = `2026-03-29T${String(h).padStart(2, "0")}:15`;
      const p = localParts(zonedToUtc(local, "Europe/Berlin"), "Europe/Berlin");
      expect(`${p.hour}:${p.minute}`).toBe(`${h}:15`);
    }
  });

  test("the next 07:30 in New York across the fall-back night", () => {
    expect(iso(nextLocalTime(at("2026-11-01T03:00:00Z"), "07:30", "America/New_York"))).toBe("2026-11-01T12:30:00.000Z");
  });
});

describe("settings", () => {
  test("validated patches; email channel needs an address", () => {
    const s = mergeSettings(DEFAULT_SETTINGS, { email: "Chris@Archymedes.xyz", timeZone: "Europe/Berlin", quiet: { from: "22:00", to: "06:30" }, digest: "08:00", channels: { email: true } });
    expect(s).toMatchObject({ email: "chris@archymedes.xyz", timeZone: "Europe/Berlin", quiet: { from: "22:00", to: "06:30" }, digest: "08:00", channels: { email: true, push: false } });
    expect(() => mergeSettings(DEFAULT_SETTINGS, { channels: { email: true } })).toThrow("email address");
    expect(() => mergeSettings(DEFAULT_SETTINGS, { timeZone: "Nowhere/City" })).toThrow("IANA");
    expect(() => mergeSettings(DEFAULT_SETTINGS, { quiet: { from: "25:00", to: "07:00" } })).toThrow("HH:MM");
    expect(mergeSettings(DEFAULT_SETTINGS, { digest: null, quiet: null })).toMatchObject({ digest: null, quiet: null });
  });
});

describe("planning reminders", () => {
  const start = at("2026-12-02T06:30:00Z"); // 14:30 Singapore

  test("a task is due remindBefore minutes before its local start, and not before", () => {
    const early = plan({ now: start - 31 * 60_000, settings: S(), tasks: [task()], events: [], sent: never });
    expect(early.due).toHaveLength(0);
    expect(early.next).toBe(start - 30 * 60_000);
    const due = plan({ now: start - 30 * 60_000, settings: S(), tasks: [task()], events: [], sent: never });
    expect(due.due.map((r) => r.key)).toEqual(["task:task_1:2026-12-02T14:30:Asia/Singapore"]);
    expect(plan({ now: start - 30 * 60_000, settings: S(), tasks: [task({ remindBefore: 10 })], events: [], sent: never }).due).toHaveLength(0);
  });

  test("once sent, never again; finished tasks and stale reminders are dropped", () => {
    const sent = new Set(["task:task_1:2026-12-02T14:30:Asia/Singapore"]);
    expect(plan({ now: start - 10 * 60_000, settings: S(), tasks: [task()], events: [], sent: (k) => sent.has(k) }).due.filter((r) => r.kind === "task")).toHaveLength(0);
    expect(plan({ now: start - 10 * 60_000, settings: S(), tasks: [task({ status: "done" })], events: [], sent: never }).due).toHaveLength(0);
    expect(plan({ now: start + 10 * 60_000, settings: S(), tasks: [task()], events: [], sent: never }).due.filter((r) => r.kind === "task")).toHaveLength(0);
  });

  test("a rescheduled task is a new reminder", () => {
    const sent = new Set(["task:task_1:2026-12-02T14:30:Asia/Singapore"]);
    const moved = task({ at: "2026-12-02T16:00" });
    expect(plan({ now: at("2026-12-02T07:30:00Z"), settings: S(), tasks: [moved], events: [], sent: (k) => sent.has(k) }).due.map((r) => r.key)).toEqual(["task:task_1:2026-12-02T16:00:Asia/Singapore"]);
  });

  test("quiet hours hold reminders until they end, if still useful; otherwise drop them", () => {
    // 06:30 local task, reminder 06:00 inside quiet hours (21:00-07:00): it would end after the start → dropped.
    const dawn = task({ at: "2026-12-03T06:30" });
    const p = plan({ now: at("2026-12-02T22:00:00Z"), settings: S(), tasks: [dawn], events: [], sent: never }); // 06:00 local
    expect(p.due).toHaveLength(0);
    expect(inQuiet(at("2026-12-02T22:00:00Z"), S())).toBe(true);
    // A 2-hour lead: the reminder (05:30) waits for 07:00, still before the 07:30 start.
    const lead = task({ at: "2026-12-03T07:30", remindBefore: 120 });
    const held = plan({ now: at("2026-12-02T21:30:00Z"), settings: S({ digest: null }), tasks: [lead], events: [], sent: never });
    expect(held.due).toHaveLength(0);
    expect(held.held).toBe(1);
    expect(iso(held.next!)).toBe("2026-12-02T23:00:00.000Z"); // 07:00 Singapore
    expect(plan({ now: at("2026-12-02T23:00:00Z"), settings: S({ digest: null }), tasks: [lead], events: [], sent: never }).due.map((r) => r.kind)).toEqual(["task"]);
    // Quiet hours off: due at once.
    expect(plan({ now: at("2026-12-02T21:30:00Z"), settings: S({ quiet: null, digest: null }), tasks: [lead], events: [], sent: never }).due).toHaveLength(1);
  });

  test("meetings: due within the lead; cancelled and all-day ones are not reminded", () => {
    const ev: EventItem = { id: "calendar:g:e1", title: "Acme pilot review", start: "2026-12-02T15:00:00+08:00", status: "confirmed", organizer: "chris@archymedes.xyz", attendees: ["ada@acme.com"] };
    const t = at("2026-12-02T07:00:00Z");
    expect(plan({ now: t - 61 * 60_000, settings: S(), tasks: [], events: [ev], sent: never }).due).toHaveLength(0);
    expect(plan({ now: t - 60 * 60_000, settings: S(), tasks: [], events: [ev], sent: never }).due.map((r) => r.key)).toEqual(["event:calendar:g:e1:2026-12-02T15:00:00+08:00"]);
    expect(plan({ now: t - 30 * 60_000, settings: S(), tasks: [], events: [{ ...ev, status: "cancelled" }], sent: never }).due).toHaveLength(0);
  });

  test("the morning digest goes out at the local hour, only when the day has something on it", () => {
    const berlin = S({ timeZone: "Europe/Berlin" });
    const meeting = task({ at: "2026-07-15T11:00", tz: "Europe/Berlin", remindBefore: 15 });
    // 07:30 Berlin in summer = 05:30Z.
    expect(plan({ now: at("2026-07-15T05:29:00Z"), settings: berlin, tasks: [meeting], events: [], sent: never }).next).toBe(at("2026-07-15T05:30:00Z"));
    const d = plan({ now: at("2026-07-15T05:30:00Z"), settings: berlin, tasks: [meeting], events: [], sent: never });
    expect(d.due.map((r) => r.key)).toEqual(["digest:2026-07-15"]);
    expect(plan({ now: at("2026-07-15T05:30:00Z"), settings: berlin, tasks: [], events: [], sent: never }).due).toHaveLength(0);
    // In winter the same local hour is 06:30Z.
    const winter = task({ at: "2026-12-15T11:00", tz: "Europe/Berlin" });
    expect(plan({ now: at("2026-12-15T06:29:00Z"), settings: berlin, tasks: [winter], events: [], sent: never }).due).toHaveLength(0);
    expect(plan({ now: at("2026-12-15T06:30:00Z"), settings: berlin, tasks: [winter], events: [], sent: never }).due.map((r) => r.kind)).toEqual(["digest"]);
  });

  test("timer nudges: over the estimate while running, and start-now when the start arrives untimed", () => {
    const since = "2026-12-02T06:00:00.000Z";
    const running = task({ at: null, estimateMinutes: 45, timer: { runningSince: since, elapsedMinutes: 15 } });
    const over = plan({ now: at(since) + 29 * 60_000, settings: S({ digest: null }), tasks: [running], events: [], sent: never });
    expect(over.due).toHaveLength(0);
    expect(over.next).toBe(at(since) + 30 * 60_000);
    const due = plan({ now: at(since) + 30 * 60_000, settings: S({ digest: null }), tasks: [running], events: [], sent: never });
    expect(due.due.map((r) => r.kind)).toEqual(["over"]);
    const f = formatter(S());
    expect(compose(due.due[0], f, [], "https://os.archymedes.xyz").title).toBe("Over your 45-min estimate on CMP-0042");
    const startNow = plan({ now: start, settings: S({ digest: null }), tasks: [task()], events: [], sent: (k) => k.startsWith("task:") });
    expect(startNow.due.map((r) => r.kind)).toEqual(["start"]);
    expect(compose(startNow.due[0], f, [], "https://os.archymedes.xyz").title).toBe("Start CMP-0042 now?");
    expect(plan({ now: start, settings: S({ digest: null, timerNudges: false }), tasks: [task()], events: [], sent: (k) => k.startsWith("task:") }).due).toHaveLength(0);
  });
});

describe("briefs and messages", () => {
  const f = formatter(S());
  const rec = (kind: RecordBody["kind"], occurredAt: string, data: Record<string, unknown>, title = ""): RecordBody => ({ recordId: `${kind}:${occurredAt}`, kind, source: kind, account: "a", externalId: occurredAt, occurredAt, authorClass: "internal", trust: "verified", title, data });

  test("a meeting brief says who attends and what the vault knows, in 2-4 lines", () => {
    const ada = partyFacts("ada@acme.com", "Ada Lovelace", [
      rec("payment", "2026-11-01T10:00:00Z", { amount: 40_000, amountRefunded: 0, currency: "usd", status: "succeeded" }),
      rec("payment", "2026-11-20T10:00:00Z", { amount: 40_000, amountRefunded: 0, currency: "usd", status: "succeeded" }),
      rec("message", "2026-11-28T10:00:00Z", { text: "see you Tuesday" }),
      rec("file", "2026-11-25T10:00:00Z", { name: "Acme pilot proposal", modifiedTime: "2026-11-25T10:00:00Z" }, "Acme pilot proposal"),
    ]);
    const bob = partyFacts("bob@acme.com", "bob@acme.com", []);
    const lines = meetingBrief(f, [ada, bob], [{ goal: "Acme pilot revenue", due: "2027-01-01" }], at("2026-12-02T07:00:00Z"));
    expect(lines).toEqual([
      "Meeting starts Wed, 2 Dec, 15:00 (Singapore).",
      "With Ada Lovelace and bob@acme.com.",
      "Ada Lovelace: paid 2 times, last US$400.00 on 20 Nov; 1 Slack message, 28 Nov; document “Acme pilot proposal” (25 Nov).",
      "Open forecast: Acme pilot revenue, due 1 Jan.",
    ]);
    expect(meetingBrief(f, [bob], [], at("2026-12-02T07:00:00Z"))).toEqual(["Meeting starts Wed, 2 Dec, 15:00 (Singapore).", "With bob@acme.com.", "Nothing in your vault about them yet."]);
  });

  test("a task brief: start time with zone, goal and done-when", () => {
    expect(taskBrief(f, task(), at("2026-12-02T06:30:00Z"))).toEqual(["CMP-0042 starts Wed, 2 Dec, 14:30 (Singapore).", "Goal: Win Acme.", "Done when: Call logged."]);
  });

  test("templates: every key in English, plurals by Intl, unknown languages fall back", () => {
    for (const k of TEMPLATE_KEYS) expect(EN.strings[k]).toBeDefined();
    expect(fill(EN, "brief.messages", { n: 1, date: "1 Dec" })).toBe("1 Slack message, 1 Dec");
    expect(fill(EN, "digest.title", { n: 3 })).toBe("Today: 3 things scheduled");
    expect(languageOf("xx")).toBe(EN);
    // A new language is data only.
    const table = { ...TEMPLATES, fr: { locale: "fr-FR", strings: { "test.title": "Les notifications sont actives" } } };
    expect(fill(languageOf("fr-CA", table), "test.title")).toBe("Les notifications sont actives");
    expect(fill(languageOf("fr", table), "untitled")).toBe("(no title)");
  });

  test("email: plain, escaped, one link; Resend request shape with an idempotency key", async () => {
    const m = compose({ kind: "task", key: "task:x", fireAt: 0, startsAt: at("2026-12-02T06:30:00Z"), task: task({ title: "<b>Call</b> Acme" }) }, f, ["CMP-0042 starts soon."], "https://os.archymedes.xyz/");
    expect(m.url).toBe("https://os.archymedes.xyz/app/?task=task_1#compass");
    const mail = emailOf(m, f);
    expect(mail.subject).toBe("14:30 · <b>Call</b> Acme");
    expect(mail.html).toContain("&lt;b&gt;Call&lt;/b&gt;");
    expect(mail.html).not.toContain("<b>Call</b>");
    expect(mail.text).toContain("Open in Archymedes: https://os.archymedes.xyz/app/?task=task_1#compass");
    const seen: { url: string; init: RequestInit }[] = [];
    const r = await sendEmail(async (url, init) => (seen.push({ url, init: init! }), Response.json({ id: "em_1" })), { apiKey: "re_test", from: "Archymedes <notify@archymedes.xyz>" }, "chris@archymedes.xyz", mail, "idem-1");
    expect(r).toEqual({ ok: true, status: 200, id: "em_1" });
    expect(seen[0].url).toBe("https://api.resend.com/emails");
    const h = seen[0].init.headers as Record<string, string>;
    expect(h.Authorization).toBe("Bearer re_test");
    expect(h["Idempotency-Key"]).toBe("idem-1");
    expect(JSON.parse(String(seen[0].init.body))).toEqual({ from: "Archymedes <notify@archymedes.xyz>", to: ["chris@archymedes.xyz"], subject: mail.subject, text: mail.text, html: mail.html });
    const fail = await sendEmail(async () => Response.json({ message: "domain not verified" }, { status: 403 }), { apiKey: "k", from: "f" }, "a@b.co", mail, "i");
    expect(fail).toEqual({ ok: false, status: 403, error: "domain not verified" });
  });
});
