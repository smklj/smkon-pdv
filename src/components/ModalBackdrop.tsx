import { useEffect, useRef, type ReactNode } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=\"hidden\"])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex=\"-1\"])"
].join(",");

function listFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getClientRects().length > 0 && el.getAttribute("aria-hidden") !== "true"
  );
}

/**
 * Overlay acessível para os modais do aplicativo.
 * Centraliza clique no fundo, fechamento por Esc, foco inicial, restauração de foco
 * e contenção de Tab (focus trap) para não depender de cada modal repetir a lógica.
 */
export function ModalBackdrop({
  children,
  onClose,
  className = ""
}: {
  children: ReactNode;
  onClose?: () => void;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = root.querySelector<HTMLElement>(".modal");
    if (dialog) {
      if (!dialog.hasAttribute("role")) dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      if (!dialog.hasAttribute("aria-label") && !dialog.hasAttribute("aria-labelledby")) {
        const title = dialog.querySelector("h2")?.textContent?.trim();
        dialog.setAttribute("aria-label", title || "Diálogo");
      }
      if (!dialog.contains(document.activeElement)) {
        const preferred =
          dialog.querySelector<HTMLElement>("[autofocus]") ||
          listFocusable(dialog)[0] ||
          dialog;
        if (!preferred.hasAttribute("tabindex") && preferred === dialog) preferred.setAttribute("tabindex", "-1");
        preferred.focus({ preventScroll: true });
      }
    }

    const isTopmost = () => {
      const backdrops = document.querySelectorAll(".modal-backdrop");
      return backdrops.length === 0 || backdrops[backdrops.length - 1] === root;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopmost()) return;
      if (event.key === "Escape") {
        if (!onCloseRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const focusables = listFocusable(dialog);
      if (!focusables.length) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !dialog.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && (active === first || active === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      if (!document.querySelector(".modal-backdrop") && previous && document.contains(previous)) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <div
      ref={rootRef}
      className={`modal-backdrop${className ? ` ${className}` : ""}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current?.();
      }}
    >
      {children}
    </div>
  );
}
