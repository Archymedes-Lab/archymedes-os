"use client";

import { isLocale, LOCALES, useT } from "@/lib/i18n";

/** The interface (and agent) language, each named in itself. A native select: it works on every phone. */
export function LanguagePicker({ id, className = "input lang-pick" }: { id: string; className?: string }) {
  const { locale, setLocale, t } = useT();
  return (
    <select id={id} className={className} value={locale} aria-label={t("settings.language")} onChange={(e) => isLocale(e.target.value) && setLocale(e.target.value)}>
      {LOCALES.map((l) => (
        <option key={l.id} value={l.id} lang={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  );
}
