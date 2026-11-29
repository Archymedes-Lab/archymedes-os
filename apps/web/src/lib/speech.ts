"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getLocale, localeInfo, tr, type Locale } from "./i18n";

interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type Ctor = new () => Recognition;

/** The speech tags for a locale, best first (ms-SG then ms-MY; ta-SG then ta-IN). */
export const speechTags = (locale: Locale = getLocale()) => localeInfo(locale).speech;

/**
 * Speech to text with the browser's own recognizer: no audio passes through
 * Archymedes, and nothing is billed. Not every browser has one; `supported` says so.
 * It listens in the person's chosen language; when the recognizer does not know the
 * first tag (ms-SG), it tries the next (ms-MY).
 */
export function useSpeech(onFinal: (text: string) => void, locale?: Locale) {
  const [supported] = useState(() => typeof window !== "undefined" && !!((window as unknown as { SpeechRecognition?: Ctor }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: Ctor }).webkitSpeechRecognition));
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const final = useRef(onFinal);
  useEffect(() => {
    final.current = onFinal;
  });
  useEffect(() => () => rec.current?.stop(), []);
  const start = useCallback(() => {
    const w = window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor };
    const C = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!C) return;
    const tags = speechTags(locale ?? getLocale());
    const listen = (i: number) => {
      rec.current?.stop();
      const r = new C();
      r.lang = tags[i] ?? tags[0];
      r.interimResults = true;
      r.continuous = false;
      let retrying = false;
      r.onresult = (e) => {
        let text = "";
        let done = false;
        for (let j = e.resultIndex; j < e.results.length; j++) {
          text += e.results[j][0].transcript;
          done ||= e.results[j].isFinal;
        }
        setInterim(text);
        if (done) final.current(text.trim());
      };
      r.onerror = (e) => {
        if (e.error === "language-not-supported" && i + 1 < tags.length) {
          retrying = true;
          return;
        }
        setError(e.error === "not-allowed" ? tr("speech.denied") : e.error === "no-speech" ? tr("speech.noSpeech") : tr("speech.stopped", { error: e.error }));
      };
      r.onend = () => {
        if (retrying) return listen(i + 1);
        setListening(false);
        setInterim("");
      };
      rec.current = r;
      r.start();
    };
    setError(null);
    setListening(true);
    listen(0);
  }, [locale]);
  const stop = useCallback(() => rec.current?.stop(), []);
  return { supported, listening, interim, error, start, stop };
}

/**
 * Reads text aloud in the locale's language. Picks a voice for the first tag that has one (ms-SG, then ms-MY, then
 * any Malay voice). When the device lists voices but none speaks the language, it stays silent and returns false
 * rather than reading the text with a voice for another language.
 */
export function speakText(text: string, locale: Locale = getLocale()): boolean {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
  const synth = window.speechSynthesis;
  const tags = speechTags(locale);
  const voices = typeof synth.getVoices === "function" ? synth.getVoices() : [];
  const norm = (s: string) => s.toLowerCase().replace("_", "-");
  const voice = tags.map((t) => voices.find((v) => norm(v.lang) === norm(t))).find(Boolean) ?? voices.find((v) => norm(v.lang).split("-")[0] === locale);
  if (voices.length && !voice) return false;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = voice?.lang ?? tags[0];
  if (voice) u.voice = voice;
  synth.speak(u);
  return true;
}
