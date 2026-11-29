"use client";

import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { backupFromStorage, browserBackend } from "@/lib/backend";
import { downloadText } from "@/lib/memo";
import { tr } from "@/lib/i18n";

/**
 * If a screen fails to render, keep the company's data reachable: offer a reload
 * and a backup read straight from storage, which does not depend on the app.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; recoveryError: string | null }> {
  state: { error: Error | null; recoveryError: string | null } = { error: null, recoveryError: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Archymedes OS crashed", error, info.componentStack);
  }

  private backup = async () => {
    let file: string | null = null;
    try {
      file = await backupFromStorage(window.localStorage);
    } catch {
      file = null;
    }
    if (file) downloadText(`archymedes-backup-${new Date().toISOString().slice(0, 10)}.json`, file, "application/json");
  };

  private restore = async (file: File) => {
    this.setState({ recoveryError: null });
    try {
      await browserBackend(window.localStorage).restore!(await file.text());
      window.location.reload();
    } catch (error) {
      this.setState({ recoveryError: error instanceof Error ? error.message : String(error) });
    }
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="crash" role="alert">
        <h1>{tr("crash.title")}</h1>
        <p>{tr("crash.body")}</p>
        <p className="muted mono">{this.state.error.message}</p>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            {tr("crash.reload")}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => void this.backup()}>
            {tr("crash.backup")}
          </button>
          <label className="btn btn-secondary">
            {tr("crash.restore")}
            <input className="sr-only" type="file" accept="application/json,.json" aria-label={tr("crash.file")} onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void this.restore(file);
            }} />
          </label>
        </div>
        {this.state.recoveryError && <p>{this.state.recoveryError}</p>}
      </main>
    );
  }
}
