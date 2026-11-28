"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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

/**
 * Speech to text with the browser's own recognizer: no audio passes through
 * Archymedes, and nothing is billed. Not every browser has one; `supported` says so.
 */
export function useSpeech(onFinal: (text: string) => void) {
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
    rec.current?.stop();
    const r = new C();
    r.lang = navigator.language || "en-US";
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e) => {
      let text = "";
      let done = false;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        text += e.results[i][0].transcript;
        done ||= e.results[i].isFinal;
      }
      setInterim(text);
      if (done) final.current(text.trim());
    };
    r.onerror = (e) => setError(e.error === "not-allowed" ? "Microphone access was refused. Allow it in the browser to speak commands." : e.error === "no-speech" ? "Didn't hear anything. Try again." : `Speech recognition stopped (${e.error}).`);
    r.onend = () => {
      setListening(false);
      setInterim("");
    };
    setError(null);
    setListening(true);
    rec.current = r;
    r.start();
  }, []);
  const stop = useCallback(() => rec.current?.stop(), []);
  return { supported, listening, interim, error, start, stop };
}
