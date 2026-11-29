"use client";

import { DropdownMenu, Tooltip } from "radix-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BusinessProfile, SessionInfo } from "@archymedes/engine/api-types";
import { BackendError, browserBackend, cloudBackend, HOSTED, SAVE_FAILED_EVENT } from "@/lib/backend";
import type { Backend } from "@/lib/backend";
import { EntProvider, roleLabel, useEnt, useGet } from "@/lib/client";
import { clearLocalFiles } from "@/lib/files";
import { GuideSheet } from "./Guide";
import { Onboarding } from "./Onboarding";
import { AdvantagesPage } from "./pages/Advantages";
import { CompassPage } from "./pages/Compass";
import { DataPage } from "./pages/Data";
import { DecisionSheet, DecisionsPage } from "./pages/Decisions";
import { GoalsPage } from "./pages/Goals";
import { LearningPage } from "./pages/Learning";
import { SettingsPage } from "./pages/Settings";
import { TodayPage } from "./pages/Today";
import { TaskSheet } from "./pages/TaskSheet";
import { Logo } from "./Logo";
import { CommandBar, MicIcon } from "./CommandBar";
import { AgentPanel, MOVE_FORWARD, useAgentStatus, useRevenueFuel, useVaultLink } from "./Agent";
import { useReminders } from "./Reminders";
import { TimerChip } from "./TaskTimer";
import { Hud, InputDock, ProgressSheet, XpToasts } from "./Game";
import { NewTask } from "./pages/Compass";
import { usePref } from "@/lib/prefs";
import { useT } from "@/lib/i18n";

/** How many pages get their own tab on a phone; the rest go under More. */
const PHONE_TABS = 4;

export type Page = "today" | "goals" | "decisions" | "compass" | "learning" | "advantages" | "data" | "settings";
/** 24px line icons for the rail: shown alone when the sidebar is collapsed. */
const ICON: Record<Page, string> = {
  today: "M4 12a8 8 0 1 0 16 0 8 8 0 0 0-16 0M12 7.5V12l3 2",
  goals: "M12 20a8 8 0 1 1 0-16 8 8 0 0 1 0 16M12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8M12 12.5a.5.5 0 1 1 0-1",
  decisions: "M6 4v6a6 6 0 0 0 6 6h0M18 4v6a6 6 0 0 1-6 6v4M4 6l2-2 2 2M16 6l2-2 2 2",
  compass: "M4 6.5h10M4 12h16M4 17.5h7M17 4.5l2 2-2 2",
  learning: "M4 18l5-5 4 3 7-8M15 8h5v5",
  advantages: "M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6zM9 12l2 2 4-4",
  data: "M5 6c0-1.4 3.1-2.5 7-2.5s7 1.1 7 2.5-3.1 2.5-7 2.5S5 7.4 5 6M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7 7 0 0 1-2 1.2L14.8 21h-4l-.3-2.4a7 7 0 0 1-2-1.2l-1.9.7-2-3.4 1.6-1.2a7 7 0 0 1 0-2.4L4.6 9.9l2-3.4 1.9.7a7 7 0 0 1 2-1.2L10.8 3.6h4l.3 2.4a7 7 0 0 1 2 1.2l1.9-.7 2 3.4-1.6 1.2a7 7 0 0 1 0 2.4",
};

/** English labels: the command parser's page names. Screens show t(`nav.${id}`). */
export const NAV: { id: Page; label: string; idx: string }[] = [
  { id: "today", label: "Today", idx: "01" },
  { id: "goals", label: "Goals", idx: "02" },
  { id: "decisions", label: "Decisions", idx: "03" },
  { id: "compass", label: "Compass", idx: "04" },
  { id: "learning", label: "Learning", idx: "05" },
  { id: "advantages", label: "Advantages", idx: "06" },
  { id: "data", label: "Data", idx: "07" },
  { id: "settings", label: "Settings", idx: "08" },
];

export interface Nav {
  go(page: Page): void;
  openDecision(id: string): void;
  openTask(id: string): void;
}

function setHash(p: Page): void {
  window.location.hash = p;
}

function readPage(): Page {
  if (typeof window === "undefined") return "today";
  const h = window.location.hash.slice(1) as Page;
  return NAV.some((n) => n.id === h) ? h : "today";
}

/** Archymedes OS: the whole product, running against a browser or cloud backend. */
export function OsApp({ backend: injected }: { backend?: Backend }) {
  const backend = useMemo(() => injected ?? (HOSTED ? cloudBackend() : browserBackend(window.localStorage)), [injected]);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [bootError, setBootError] = useState<Error | null>(null);
  const [creating, setCreating] = useState(false);
  const { t } = useT();
  const load = useCallback(async () => setSession(await backend.session()), [backend]);
  useEffect(() => {
    let live = true;
    void backend.session().then((s) => live && setSession(s)).catch((e: unknown) => {
      if (live) setBootError(e instanceof Error ? e : new Error(String(e)));
    });
    return () => {
      live = false;
    };
  }, [backend]);
  if (bootError) {
    if (backend.kind === "cloud" && bootError instanceof BackendError && bootError.status === 401) {
      return (
        <main className="crash">
          <h1>{t("shell.signInTitle")}</h1>
          <p>{t("shell.signInBody")}</p>
          <a className="btn btn-primary" href="/auth/login">{t("shell.signIn")}</a>
        </main>
      );
    }
    throw bootError;
  }
  if (!session) return <div className="boot" aria-busy="true" />;
  const me = session.identities.find((i) => i.id === session.actorId);
  if (!me || creating)
    return (
      <Onboarding
        onCancel={session.identities.length ? () => setCreating(false) : undefined}
        onCreate={async (input) => {
          await backend.createWorkspace(input);
          setCreating(false);
          setHash("today");
          await load();
        }}
      />
    );
  return (
    <Tooltip.Provider>
      <EntProvider key={me.id} backend={backend} me={me}>
        <Shell
          identities={session.identities}
          onSwitch={async (id) => {
            await backend.selectIdentity(id);
            await load();
          }}
          onNewWorkspace={() => setCreating(true)}
          onReset={async () => {
            await backend.reset();
            await clearLocalFiles().catch(() => undefined);
            await load();
          }}
        />
      </EntProvider>
    </Tooltip.Provider>
  );
}

function Shell({ identities, onSwitch, onNewWorkspace, onReset }: { identities: SessionInfo["identities"]; onSwitch(id: string): void; onNewWorkspace(): void; onReset(): void }) {
  const { me, setCurrency, backend } = useEnt();
  const { t } = useT();
  const [page, setPage] = useState<Page>(readPage);
  const [decision, setDecision] = useState<string | null>(null);
  const [task, setTask] = useState<string | null>(null);
  const [guide, setGuide] = useState(false);
  const [collapsed, setCollapsed] = usePref("rail-collapsed", false);
  const [cmd, setCmd] = useState<{ open: boolean; listen: boolean; prefill?: string }>({ open: false, listen: false });
  const [progressOpen, setProgressOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [game] = usePref("game", true);
  // The agent: on when the deployment has a key. Once a day, opening the OS starts a short review that moves things forward.
  const [agent, setAgent] = useState<{ open: boolean; kickoff: string | null }>({ open: false, kickoff: null });
  const [lastReview, setLastReview] = usePref("agent-last-review", "");
  const lastReviewRef = useRef(lastReview);
  useEffect(() => {
    lastReviewRef.current = lastReview;
  }, [lastReview]);
  // Once a day, the first open starts a short review; decided when the status arrives, not in an effect body.
  const agentOn = useAgentStatus((enabled) => {
    const today = new Date().toISOString().slice(0, 10);
    if (enabled && me.role !== "auditor" && lastReviewRef.current !== today) {
      setLastReview(today);
      setAgent({ open: true, kickoff: MOVE_FORWARD });
    }
  });
  // Live data in, as soon as the person is signed in with a vault: revenue keeps goals measured, then everything follows.
  const vault = useVaultLink(true);
  const { call: entCall } = useEnt();
  useRevenueFuel(me.role === "admin" ? vault : null, entCall);
  useReminders(vault, setTask);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if (mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setAgent((a) => ({ open: !a.open, kickoff: null }));
      } else if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmd((c) => ({ open: !c.open, listen: false }));
      } else if (mod && e.key.toLowerCase() === "b" && !typing) {
        e.preventDefault();
        setCollapsed((c) => !c);
      } else if (e.key === "/" && !typing && !mod) {
        e.preventDefault();
        setCmd({ open: true, listen: false });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setCollapsed]);
  const [unsaved, setUnsaved] = useState(false);
  useEffect(() => {
    const on = () => setUnsaved(true);
    window.addEventListener(SAVE_FAILED_EVENT, on);
    return () => window.removeEventListener(SAVE_FAILED_EVENT, on);
  }, []);
  const info = useGet<{ profile: BusinessProfile; tenant: { name: string } }>("/me");
  useEffect(() => {
    if (info.data) setCurrency(info.data.profile.currency);
  }, [info.data, setCurrency]);
  useEffect(() => {
    const onHash = () => setPage(readPage());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const nav: Nav = {
    go: (p) => {
      setHash(p);
      setPage(p);
    },
    openDecision: setDecision,
    openTask: setTask,
  };
  const team = identities.filter((i) => i.workspaceId === me.workspaceId);
  const others = identities.filter((i) => i.workspaceId !== me.workspaceId);
  return (
    <div className={`os ${collapsed ? "is-collapsed" : ""}`}>
      <a href="#main" className="skip">
        {t("shell.skip")}
      </a>
      <header className="top">
        <button type="button" className="icon-btn rail-toggle" onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? t("shell.expandSidebar") : t("shell.collapseSidebar")} aria-expanded={!collapsed} aria-controls="rail" title={collapsed ? t("shell.expandTitle") : t("shell.collapseTitle")}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
            <path d="M9.5 4.5v15" />
            <path d={collapsed ? "M13 10l2 2-2 2" : "M16 10l-2 2 2 2"} />
          </svg>
        </button>
        <a className="top-brand" href="/" aria-label={t("shell.home")}>
          <Logo />
        </a>
        <nav className="crumbs" aria-label={t("shell.breadcrumb")}>
          <ol>
            <li>
              <span className="crumb-co">{info.data?.tenant.name ?? me.tenantName}</span>
            </li>
            <li aria-current="page">{t(`nav.${page}`)}</li>
          </ol>
        </nav>
        <div className="top-search">
          <button type="button" className="search-btn" onClick={() => setCmd({ open: true, listen: false })} aria-keyshortcuts="Control+K Meta+K">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="6.5" />
              <path d="M16 16l4.5 4.5" />
            </svg>
            <span className="search-t">{t("shell.search")}</span>
            <kbd>⌘K</kbd>
          </button>
          <button type="button" className="icon-btn search-mic" onClick={() => setCmd({ open: true, listen: true })} aria-label={t("shell.speak")} title={t("shell.speak")}>
            <MicIcon />
          </button>
          {agentOn && me.role !== "auditor" && (
            <button type="button" className="btn btn-primary btn-sm agent-open" onClick={() => setAgent({ open: true, kickoff: null })} aria-keyshortcuts="Control+J Meta+J" title={t("shell.talkTitle")}>
              {t("shell.talk")}
            </button>
          )}
        </div>
        <div className="top-co">
          {unsaved ? (
            <span role="alert">
              <button type="button" className="link save-failed" onClick={() => { setHash("settings"); setPage("settings"); }}>
                {t("shell.notSaved")}
              </button>
            </span>
          ) : (
            <span className="top-saved" title={backend.kind === "browser" ? t("shell.savedBrowser") : t("shell.savedTeam")}>
              <span className="save-dot" aria-hidden="true" />
              <span className="save-t">{backend.kind === "browser" ? t("shell.savedBrowser") : t("shell.teamWorkspace")}</span>
            </span>
          )}
        </div>
        <div className="top-tools">
          {me.role !== "auditor" && <InputDock inline onTask={() => setAdding(true)} onCommand={(prefill) => setCmd({ open: true, listen: false, prefill })} onSpeak={() => setCmd({ open: true, listen: true })} onGo={(p) => nav.go(p)} />}
          <TimerChip onOpen={setTask} />
          {game && <Hud onOpen={() => setProgressOpen(true)} />}
          <button type="button" className="icon-btn" onClick={() => setGuide(true)} aria-label={t("shell.howItWorks")} title={t("shell.howItWorks")}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9.25" />
              <path d="M9.6 9.3a2.5 2.5 0 0 1 4.85.85c0 1.7-2.45 2.2-2.45 3.6" />
              <circle cx="12" cy="17" r="0.6" className="fill" />
            </svg>
          </button>
          <span className="top-div" aria-hidden="true" />
          <DropdownMenu.Root>
            <DropdownMenu.Trigger className="who" aria-label={t("shell.signedInAs", { name: me.name, role: roleLabel(me.role) })}>
              <span className="avatar" aria-hidden>
                {me.name
                  .split(" ")
                  .map((x) => x[0])
                  .join("")
                  .slice(0, 2)}
              </span>
              <span className="who-t">
                <b>{me.name}</b>
                <small>{roleLabel(me.role)}</small>
              </span>
              <svg className="who-chev" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="menu" align="end" sideOffset={6}>
                <DropdownMenu.Label className="menu-label">{backend.kind === "browser" ? t("shell.viewAs") : t("shell.switchIdentity")}</DropdownMenu.Label>
                {team.map((i) => (
                  <DropdownMenu.Item key={i.id} className={`menu-item ${i.id === me.id ? "is-me" : ""}`} onSelect={() => onSwitch(i.id)}>
                    <b>{i.name}</b> <small>{roleLabel(i.role)}</small>
                  </DropdownMenu.Item>
                ))}
                {others.length > 0 && <DropdownMenu.Separator className="menu-sep" />}
                {others.map((i) => (
                  <DropdownMenu.Item key={i.id} className="menu-item" onSelect={() => onSwitch(i.id)}>
                    <b>{i.tenantName}</b> <small>{i.name}</small>
                  </DropdownMenu.Item>
                ))}
                <DropdownMenu.Separator className="menu-sep" />
                <DropdownMenu.Item className="menu-item" onSelect={onNewWorkspace}>
                  {t("shell.newWorkspace")}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </header>
      <nav className="rail" id="rail" aria-label={t("shell.primary")}>
        <ul>
          {NAV.map((n, i) => (
            <li key={n.id} className={i >= PHONE_TABS ? "rail-extra" : undefined}>
              <button type="button" className={page === n.id ? "is-on" : ""} aria-current={page === n.id ? "page" : undefined} onClick={() => nav.go(n.id)} title={collapsed ? t(`nav.${n.id}`) : undefined}>
                <svg className="rail-ico" viewBox="0 0 24 24" aria-hidden="true">
                  <path d={ICON[n.id]} />
                </svg>
                <span className="rail-label">{t(`nav.${n.id}`)}</span>
              </button>
            </li>
          ))}
          {/* Phones show four tabs and More: eight never fit across a phone. */}
          <li className="rail-more">
            <DropdownMenu.Root>
              <DropdownMenu.Trigger className={NAV.slice(PHONE_TABS).some((n) => n.id === page) ? "is-on" : ""} aria-label={t("shell.morePages")}>
                <svg className="rail-ico" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M5 12h.01M12 12h.01M19 12h.01" />
                </svg>
                <span className="rail-label">{NAV.slice(PHONE_TABS).some((n) => n.id === page) ? t(`nav.${page}`) : t("shell.more")}</span>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="menu" side="top" align="end" sideOffset={8}>
                  {NAV.slice(PHONE_TABS).map((n) => (
                    <DropdownMenu.Item key={n.id} className={`menu-item ${page === n.id ? "is-me" : ""}`} onSelect={() => nav.go(n.id)}>
                      {t(`nav.${n.id}`)}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </li>
        </ul>
      </nav>
      <div className="main">
        <main id="main" className="page" key={page} tabIndex={-1}>
          {page === "today" && <TodayPage nav={nav} />}
          {page === "goals" && <GoalsPage />}
          {page === "decisions" && <DecisionsPage nav={nav} />}
          {page === "compass" && <CompassPage nav={nav} />}
          {page === "learning" && <LearningPage nav={nav} />}
          {page === "advantages" && <AdvantagesPage />}
          {page === "data" && <DataPage />}
          {page === "settings" && <SettingsPage onReset={onReset} onNewWorkspace={onNewWorkspace} />}
        </main>
      </div>
      {decision && <DecisionSheet id={decision} onClose={() => setDecision(null)} nav={nav} />}
      {task && <TaskSheet id={task} onClose={() => setTask(null)} nav={nav} />}
      <GuideSheet open={guide} onOpenChange={setGuide} />
      {agentOn && <AgentPanel vault={vault} open={agent.open} onOpenChange={(o) => setAgent((a) => ({ ...a, open: o }))} nav={nav} kickoff={agent.kickoff} onKickoffDone={() => setAgent((a) => ({ ...a, kickoff: null }))} />}
      <CommandBar open={cmd.open} listen={cmd.listen} prefill={cmd.prefill} onOpenChange={(o) => setCmd({ open: o, listen: false })} nav={nav} currentTaskId={task} />
      <ProgressSheet open={progressOpen} onOpenChange={setProgressOpen} />
      {game && <XpToasts />}
      {me.role !== "auditor" && <InputDock onTask={() => setAdding(true)} onCommand={(prefill) => setCmd({ open: true, listen: false, prefill })} onSpeak={() => setCmd({ open: true, listen: true })} onGo={(p) => nav.go(p)} />}
      <NewTask open={adding} onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); setTask(id); }} />
    </div>
  );
}
