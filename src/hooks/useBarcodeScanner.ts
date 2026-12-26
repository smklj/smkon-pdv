import { useEffect, useRef } from "react";

type BarcodeScannerOptions = {
  enabled: boolean;
  onScan: (code: string) => void;
  minLength?: number;
  maxIntervalMs?: number;
};

/**
 * Captura global para leitores de código de barras USB/Bluetooth (HID keyboard wedge).
 * Permite bipar produtos a qualquer momento na Frente de Caixa sem precisar clicar no campo de busca.
 * Ignora digitação humana normal em inputs/textareas/selects.
 */
export function useBarcodeScanner({
  enabled,
  onScan,
  minLength = 4,
  maxIntervalMs = 55
}: BarcodeScannerOptions) {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;

    let buffer = "";
    let lastKeyTime = 0;

    const reset = () => {
      buffer = "";
      lastKeyTime = 0;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;

      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase();
      const isEditable = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable;
      if (isEditable) return;

      const now = performance.now();
      if (lastKeyTime && now - lastKeyTime > maxIntervalMs) {
        buffer = "";
      }

      if (event.key === "Enter") {
        if (buffer.length >= minLength) {
          event.preventDefault();
          const code = buffer;
          reset();
          onScanRef.current(code);
        } else {
          reset();
        }
        return;
      }

      if (event.key.length === 1) {
        buffer += event.key;
        lastKeyTime = now;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled, minLength, maxIntervalMs]);
}

/**
 * Feedback sonoro sutil via Web Audio API (zero dependências externas).
 */
export function playScanBeep(kind: "ok" | "error" = "ok") {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === "ok" ? "sine" : "triangle";
    osc.frequency.value = kind === "ok" ? 1320 : 320;
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (kind === "ok" ? 0.08 : 0.16));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (kind === "ok" ? 0.09 : 0.17));
    osc.onended = () => { ctx.close().catch(() => {}); };
  } catch {
    // Silencioso caso o ambiente bloqueie áudio
  }
}
