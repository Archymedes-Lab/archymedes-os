"use client";

import { useState } from "react";
import type { AuditEvent, BusinessProfile, Member, PolicyVersion } from "@archymedes/engine/api-types";
import { minorDigits } from "@archymedes/engine/money";
import { date, roleLabel, useAction, useEnt, useGet } from "@/lib/client";
import { downloadText } from "@/lib/memo";
import { SharedContextSettings } from "../SharedContext";
import { AiSettings } from "../Ai";
import { NotificationsSettings } from "../NotificationsSettings";
import { usePref } from "@/lib/prefs";
import { useT, type Key } from "@/lib/i18n";
import { LanguagePicker } from "../LanguagePicker";
import { Button, ErrorLine, Facts, Field, PageHead, Section, Select, Sheet } from "../ui";

const ROLES: Member["role"][] = ["executive", "lead", "operator", "finance", "auditor", "admin"];
/** In-page jump links, in page order: each scrolls to the section whose heading starts with its title. */
const JUMP: Key[] = ["settings.company", "settings.team", "settings.rules", "settings.shared", "settings.ai", "settings.backup", "settings.display", "settings.audit"];

export function SettingsPage({ onReset, onNewWorkspace }: { onReset(): void; onNewWorkspace(): void }) {
  const info = useGet<{ profile: BusinessProfile; policy: PolicyVersion }>("/me");
  const members = useGet<{ members: Member[] }>("/members");
  const { me, call, backend, workspaceId } = useEnt();
  const audit = useGet<{ events: AuditEvent[] }>(["auditor", "admin", "finance"].includes(me.role) ? "/audit?limit=500" : null);
  const { busy, error, run } = useAction();
  const [adding, setAdding] = useState(false);
  const [profile, setProfile] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [invite, setInvite] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<File | null>(null);
  const [includeKey, setIncludeKey] = useState(true);
  const [game, setGame] = usePref("game", true);
  const { t } = useT();
  const backup = async () => {
    if (!backend.backup) return;
    downloadText(`archymedes-backup-${new Date().toISOString().slice(0, 10)}.json`, await backend.backup({ includeKey }), "application/json");
  };
  const restore = async (f: File) => {
    setRestoreError(null);
    try {
      await backend.restore!(await f.text());
      window.location.reload();
    } catch (e) {
      setRestoreError(e instanceof Error ? e.message : String(e));
      setRestoring(null);
    }
  };
  const p = info.data?.policy;
  const cur = info.data?.profile.currency ?? "USD";
  const unit = 10 ** minorDigits(cur);
  const admin = me.role === "admin";
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const d = draft ?? (p ? { maxLoss: String(Math.round(p.evaluation.maxLossProbability * 100)), maxSpend: String(p.evaluation.maxSpendMinor / unit), maxDown: String(p.evaluation.maxDownsideExposureMinor / unit), finance: String(p.financeApprovalOverMinor / unit), rankBy: p.evaluation.rankBy ?? "p_win" } : null);
  const exportAudit = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(audit.data?.events ?? [], null, 2)], { type: "application/json" }));
    a.download = `audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  return (
    <>
      <PageHead index="08" title={t("settings.title")} lede={t("settings.lede")} />
      {/* Jump within the page. Buttons, not #links: the hash is the app's page route. */}
      <nav className="jump" aria-label={t("settings.sections")}>
        {JUMP.map((k) => (
          <button
            key={k}
            type="button"
            className="jump-link"
            onClick={() => [...document.querySelectorAll<HTMLElement>("main section[aria-labelledby] h2")].find((h) => h.textContent?.startsWith(t(k)))?.closest("section")?.scrollIntoView({ behavior: "smooth", block: "start" })}
          >
            {t(k)}
          </button>
        ))}
      </nav>
      <div className="cols">
        <div>
          <Section title={t("settings.company")} aside={admin && <Button size="sm" onClick={() => setProfile(true)}>{t("common.edit")}</Button>}>
            {info.data && (
              <Facts
                rows={[
                  [t("settings.name"), info.data.profile.name],
                  [t("settings.business"), info.data.profile.businessModel],
                  [t("settings.currency"), info.data.profile.currency],
                  [t("settings.timezone"), info.data.profile.timezone],
                  [t("settings.margin"), info.data.profile.grossMarginBps === null ? "—" : `${info.data.profile.grossMarginBps / 100}%`],
                  [t("settings.stored"), backend.kind === "browser" ? t("settings.browserOnly") : t("shell.teamWorkspace")],
                ]}
              />
            )}
          </Section>
          <Section title={t("settings.display")} aside={<span className="muted">{t("settings.thisBrowser")}</span>}>
            <Field label={t("settings.language")} htmlFor="settings-lang" hint={t("settings.languageHint")}>
              <LanguagePicker id="settings-lang" />
            </Field>
            <label className="check-line">
              <input type="checkbox" checked={game} onChange={(e) => setGame(e.target.checked)} /> {t("settings.showXp")}
            </label>
            <p className="note">
              {t("settings.designNote")} <a href="/design/">{t("settings.designLink")}</a>.
            </p>
          </Section>
          <SharedContextSettings />
          <NotificationsSettings />
          <AiSettings />
          {backend.kind === "browser" && backend.backup && (
            <Section title={t("settings.backup")}>
              <p className="note">{t("settings.backupNote")}</p>
              <label className="check-line">
                <input type="checkbox" checked={includeKey} onChange={(e) => setIncludeKey(e.target.checked)} /> {t("settings.includeKey")}
              </label>
              <p className="note">{includeKey ? t("settings.keyIn") : t("settings.keyOut")}</p>
              <div className="actions">
                <Button variant="primary" disabled={busy} onClick={() => void run(backup)}>
                  {t("settings.download")}
                </Button>
                {admin && (
                  <label className="btn btn-secondary">
                    {t("settings.restore")}
                    <input
                      type="file"
                      accept="application/json,.json"
                      className="sr-only"
                      aria-label={t("settings.backupFile")}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (f) setRestoring(f);
                      }}
                    />
                  </label>
                )}
              </div>
              {restoring && (
                <div className="confirm">
                  <p>
                    <b>{t("settings.replaceQ", { file: restoring.name })}</b> {t("settings.replaceWhy")}
                  </p>
                  <div className="actions">
                    <Button variant="danger" onClick={() => void restore(restoring)}>
                      {t("settings.replace")}
                    </Button>
                    <Button variant="ghost" onClick={() => setRestoring(null)}>
                      {t("common.cancel")}
                    </Button>
                  </div>
                </div>
              )}
              <ErrorLine error={restoreError} />
              <ErrorLine error={error} />
            </Section>
          )}
          <Section title={t("settings.rulesV", { version: p?.version ?? "…" })}>
            {d && (
              <form
                className="form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await run(() => call("POST", "/policy", { maxLossProbability: Number(d.maxLoss) / 100, maxSpendMinor: Math.round(Number(d.maxSpend) * unit), maxDownsideExposureMinor: Math.round(Number(d.maxDown) * unit), financeApprovalOverMinor: Math.round(Number(d.finance) * unit), rankBy: d.rankBy }))) setDraft(null);
                }}
              >
                <Field label={t("settings.rankBy")}>
                  <Select label={t("settings.rankRule")} value={d.rankBy} onValueChange={(v) => setDraft({ ...d, rankBy: v })} options={[{ value: "p_win", label: t("settings.rankWin") }, { value: "expected_profit", label: t("settings.rankProfit") }]} />
                </Field>
                <div className="grid-2">
                  <Field label={t("settings.maxLoss")} htmlFor="p-loss">
                    <input id="p-loss" className="input" type="number" min={0} max={100} disabled={!admin} value={d.maxLoss} onChange={(e) => setDraft({ ...d, maxLoss: e.target.value })} />
                  </Field>
                  <Field label={t("settings.maxSpend", { currency: cur })} htmlFor="p-spend">
                    <input id="p-spend" className="input" type="number" disabled={!admin} value={d.maxSpend} onChange={(e) => setDraft({ ...d, maxSpend: e.target.value })} />
                  </Field>
                  <Field label={t("settings.maxDown", { currency: cur })} htmlFor="p-down">
                    <input id="p-down" className="input" type="number" disabled={!admin} value={d.maxDown} onChange={(e) => setDraft({ ...d, maxDown: e.target.value })} />
                  </Field>
                  <Field label={t("settings.finance", { currency: cur })} htmlFor="p-fin">
                    <input id="p-fin" className="input" type="number" disabled={!admin} value={d.finance} onChange={(e) => setDraft({ ...d, finance: e.target.value })} />
                  </Field>
                </div>
                {admin && (
                  <Button type="submit" variant="primary" disabled={busy || !draft}>
                    {t("settings.saveAs", { version: (p?.version ?? 0) + 1 })}
                  </Button>
                )}
                <ErrorLine error={error} />
              </form>
            )}
          </Section>
        </div>
        <div>
          <Section title={t("settings.team")} aside={admin && <Button size="sm" onClick={() => setAdding(true)}>{t("settings.addPerson")}</Button>}>
            <ul className="rows rows-tight">
              {(members.data?.members ?? []).map((m) => (
                <li key={m.id} className="row row-static">
                  <span className="row-main">
                    <b>{m.name}</b>
                    <span className="muted">
                      {roleLabel(m.role)} — {t(`roleHelp.${m.role}`)}
                    </span>
                  </span>
                  {admin && backend.kind === "cloud" && backend.invite && m.id !== me.id && (
                    <Button size="sm" variant="ghost" onClick={() => run(async () => setInvite((await backend.invite!(workspaceId, m.id)).url))}>
                      {t("settings.inviteLink")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {invite && (
              <p className="ok" role="status">
                {t("settings.invite")} <code>{invite}</code>
              </p>
            )}
            {backend.kind === "browser" && <p className="note">{t("settings.browserTeam")}</p>}
          </Section>
          {audit.data && (
            <Section title={t("settings.audit")} aside={<Button size="sm" variant="ghost" onClick={exportAudit}>{t("common.export")}</Button>}>
              <ul className="rows rows-tight audit">
                {[...audit.data.events].reverse().slice(0, 30).map((e) => (
                  <li key={e.id} className="row row-static">
                    <span className="row-main">
                      <b>{e.action}</b>
                      <span className="muted">
                        {date(e.at)} · {members.data?.members.find((m) => m.id === e.actorId)?.name ?? e.actorId}
                        {e.detail ? ` · ${e.detail}` : ""}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title={t("settings.workspace")}>
            <div className="actions">
              <Button onClick={onNewWorkspace}>{t("settings.newWorkspace")}</Button>
              {!confirmReset ? (
                <Button variant="danger" onClick={() => setConfirmReset(true)}>
                  {backend.kind === "browser" ? t("settings.deleteAll") : t("settings.signOut")}
                </Button>
              ) : (
                <>
                  <Button variant="danger" onClick={onReset}>
                    {t("settings.yesDelete")}
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmReset(false)}>
                    {t("settings.keepIt")}
                  </Button>
                </>
              )}
            </div>
          </Section>
        </div>
      </div>
      <AddPerson open={adding} onClose={() => setAdding(false)} />
      {info.data && <ProfileSheet open={profile} onClose={() => setProfile(false)} profile={info.data.profile} />}
    </>
  );
}

function AddPerson({ open, onClose }: { open: boolean; onClose(): void }) {
  const { call } = useEnt();
  const { busy, error, run } = useAction();
  const [name, setName] = useState("");
  const [role, setRole] = useState<string>("lead");
  const { t } = useT();
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title={t("settings.addPerson")} description={t("settings.addPersonWhy")}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => call("POST", "/members", { name, title: "", role, department: "" }))) {
            setName("");
            onClose();
          }
        }}
      >
        <Field label={t("settings.name")} htmlFor="ap-name">
          <input id="ap-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t("settings.role")} hint={t(`roleHelp.${role as Member["role"]}`)}>
          <Select label={t("settings.role")} value={role} onValueChange={setRole} options={ROLES.map((r) => ({ value: r, label: roleLabel(r) }))} />
        </Field>
        <ErrorLine error={error} />
        <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
          {t("settings.add")}
        </Button>
      </form>
    </Sheet>
  );
}

function ProfileSheet({ open, onClose, profile }: { open: boolean; onClose(): void; profile: BusinessProfile }) {
  const { call } = useEnt();
  const { busy, error, run } = useAction();
  const [name, setName] = useState(profile.name);
  const [tz, setTz] = useState(profile.timezone);
  const [margin, setMargin] = useState(profile.grossMarginBps === null ? "" : String(profile.grossMarginBps / 100));
  const { t } = useT();
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title={t("settings.company")} description={t("settings.currencyFixed")}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => call("POST", "/profile", { name: name.trim(), timezone: tz.trim(), grossMarginBps: margin === "" ? null : Math.round(Number(margin) * 100) }))) onClose();
        }}
      >
        <Field label={t("settings.name")} htmlFor="pf-name">
          <input id="pf-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t("settings.timezone")} htmlFor="pf-tz">
          <input id="pf-tz" className="input" value={tz} onChange={(e) => setTz(e.target.value)} />
        </Field>
        <Field label={t("settings.marginField")} htmlFor="pf-m" hint={t("settings.marginHint")}>
          <input id="pf-m" className="input" type="number" min={0} max={100} value={margin} onChange={(e) => setMargin(e.target.value)} />
        </Field>
        <ErrorLine error={error} />
        <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
          {t("common.save")}
        </Button>
      </form>
    </Sheet>
  );
}
