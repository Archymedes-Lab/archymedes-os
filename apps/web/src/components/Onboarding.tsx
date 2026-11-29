"use client";

import { RadioGroup } from "radix-ui";
import { useState } from "react";
import type { BusinessModel } from "@archymedes/engine/api-types";
import { BUSINESS_TEMPLATES } from "@archymedes/engine/templates";
import type { WorkspaceInput } from "@archymedes/engine/templates";
import { Button, ErrorLine, Field } from "./ui";
import { Logo } from "./Logo";
import { useT } from "@/lib/i18n";

const CURRENCIES = ["USD", "EUR", "GBP", "CHF", "JPY", "CAD", "AUD", "SEK", "NOK", "DKK", "PLN", "INR", "SGD", "HKD", "BRL", "MXN", "ZAR", "NGN", "KES", "AED"];

function localTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** One screen: who you are and how you make money. Everything else has defaults you can change later. */
export function Onboarding({ onCreate, onCancel }: { onCreate(input: WorkspaceInput): Promise<void>; onCancel?: () => void }) {
  const [company, setCompany] = useState("");
  const [model, setModel] = useState<BusinessModel>("subscription");
  const [currency, setCurrency] = useState("USD");
  const [name, setName] = useState("");
  const [start, setStart] = useState<"empty" | "sample">("sample");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = company.trim() && name.trim();
  const { t } = useT();
  const tGoal = (goal: string) => t("ob.goal", { goal });
  return (
    <div className="ob">
      <header className="ob-head">
        <a href="/" className="top-brand" aria-label={t("shell.home")}>
          <Logo />
        </a>
      </header>
      <main className="ob-main" id="main">
        <h1>{t("ob.title")}</h1>
        <p className="ob-lede">{t("ob.lede")}</p>
        <form
          className="ob-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ready) return;
            setBusy(true);
            setError(null);
            try {
              await onCreate({ companyName: company.trim(), businessModel: model, currency, timezone: localTimezone(), fiscalYearStartMonth: 1, admin: { name: name.trim(), title: "" }, sampleData: start === "sample" });
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
              setBusy(false);
            }
          }}
        >
          <div className="ob-row">
            <Field label={t("ob.company")} htmlFor="ob-company">
              <input id="ob-company" className="input" value={company} onChange={(e) => setCompany(e.target.value)} placeholder={t("ob.companyPh")} autoComplete="organization" />
            </Field>
            <Field label={t("ob.name")} htmlFor="ob-name">
              <input id="ob-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("ob.namePh")} autoComplete="name" />
            </Field>
            <Field label={t("ob.currency")} htmlFor="ob-currency">
              <select id="ob-currency" className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
          </div>
          <fieldset className="ob-set">
            <legend>{t("ob.model")}</legend>
            <RadioGroup.Root className="cards" value={model} onValueChange={(v) => setModel(v as BusinessModel)} aria-label={t("ob.modelAria")}>
              {BUSINESS_TEMPLATES.map((t) => (
                <RadioGroup.Item key={t.model} value={t.model} className="card-opt" aria-label={t.label}>
                  <b>{t.label}</b>
                  <span>{t.description}</span>
                  <small>{tGoal(t.objectiveName)}</small>
                </RadioGroup.Item>
              ))}
            </RadioGroup.Root>
          </fieldset>
          <fieldset className="ob-set">
            <legend>{t("ob.start")}</legend>
            <RadioGroup.Root className="cards cards-2" value={start} onValueChange={(v) => setStart(v as "empty" | "sample")} aria-label={t("ob.start")}>
              <RadioGroup.Item value="sample" className="card-opt" aria-label={t("ob.sample")}>
                <b>{t("ob.sample")}</b>
                <span>{t("ob.sampleBody")}</span>
              </RadioGroup.Item>
              <RadioGroup.Item value="empty" className="card-opt" aria-label={t("ob.empty")}>
                <b>{t("ob.empty")}</b>
                <span>{t("ob.emptyBody")}</span>
              </RadioGroup.Item>
            </RadioGroup.Root>
          </fieldset>
          <ErrorLine error={error} />
          <div className="actions">
            <Button variant="primary" type="submit" disabled={!ready || busy}>
              {t("ob.create")}
            </Button>
            {onCancel && (
              <Button variant="ghost" onClick={onCancel}>
                {t("common.cancel")}
              </Button>
            )}
          </div>
        </form>
      </main>
    </div>
  );
}
