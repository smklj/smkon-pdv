import { useEffect, useState } from "react";

/**
 * Debounce inteligente: evita re-filtragens custosas a cada tecla digitada em catálogos grandes,
 * mas responde instantaneamente quando o campo é limpo.
 */
export function useDebouncedValue<T>(value: T, delayMs = 120): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    if (value === "" || delayMs <= 0) {
      setDebounced(value);
      return;
    }
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
