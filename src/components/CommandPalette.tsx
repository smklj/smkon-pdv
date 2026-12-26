import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Command, Search, X } from "lucide-react";
import type { Customer, Product } from "../types";
import { money } from "./PosModals";

export type CommandAction = {
  id: string;
  label: string;
  group: "Navegação" | "Ações rápidas" | "Produtos" | "Clientes";
  hint?: string;
  run: () => void;
};

export function CommandPalette({
  open,
  onClose,
  pages,
  products,
  customers,
  onNavigate,
  onAddProduct,
  quickActions
}: {
  open: boolean;
  onClose: () => void;
  pages: string[];
  products: Product[];
  customers: Customer[];
  onNavigate: (page: string) => void;
  onAddProduct: (product: Product) => void;
  quickActions: Array<{ id: string; label: string; hint?: string; run: () => void }>;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  const actions = useMemo<CommandAction[]>(() => {
    const term = query.trim().toLowerCase();
    const list: CommandAction[] = [];

    for (const qa of quickActions) {
      if (!term || qa.label.toLowerCase().includes(term) || (qa.hint || "").toLowerCase().includes(term)) {
        list.push({ id: `qa-${qa.id}`, label: qa.label, hint: qa.hint, group: "Ações rápidas", run: qa.run });
      }
    }

    for (const p of pages) {
      if (!term || p.toLowerCase().includes(term)) {
        list.push({ id: `nav-${p}`, label: p, hint: "Abrir módulo", group: "Navegação", run: () => onNavigate(p) });
      }
    }

    if (term.length >= 2) {
      const matchedProds = products
        .filter((p) => `${p.name} ${p.sku} ${p.barcode || ""}`.toLowerCase().includes(term))
        .slice(0, 6);
      for (const prod of matchedProds) {
        list.push({
          id: `prod-${prod.id}`,
          label: prod.name,
          hint: `${prod.sku} · ${money(prod.price)} · Adicionar ao caixa`,
          group: "Produtos",
          run: () => {
            onNavigate("Frente de caixa");
            onAddProduct(prod);
          }
        });
      }

      const matchedCust = customers
        .filter((c) => `${c.name} ${c.document || ""} ${c.phone || ""}`.toLowerCase().includes(term))
        .slice(0, 4);
      for (const cust of matchedCust) {
        list.push({
          id: `cust-${cust.id}`,
          label: cust.name,
          hint: cust.phone || cust.document || "Ver em Clientes",
          group: "Clientes",
          run: () => onNavigate("Clientes")
        });
      }
    }

    return list.slice(0, 14);
  }, [query, pages, products, customers, quickActions, onNavigate, onAddProduct]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const execute = (item: CommandAction | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal command-palette" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Busca rápida de comandos">
        <div className="cmd-search-bar">
          <Search size={17} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ir para tela, buscar produto, cliente ou comando..."
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); onClose(); }
              else if (e.key === "ArrowDown") { e.preventDefault(); setActiveIndex((i) => Math.min(actions.length - 1, i + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIndex((i) => Math.max(0, i - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); execute(actions[activeIndex]); }
            }}
          />
          <kbd>ESC</kbd>
          <button type="button" className="icon-btn" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="cmd-list">
          {actions.length === 0 ? (
            <div className="empty" style={{ minHeight: 90 }}>Nenhum comando ou registro encontrado.</div>
          ) : (
            actions.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`cmd-item ${idx === activeIndex ? "active" : ""}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => execute(item)}
              >
                <div>
                  <span className="cmd-group">{item.group}</span>
                  <b>{item.label}</b>
                </div>
                <span className="cmd-hint">{item.hint} <ArrowRight size={13} /></span>
              </button>
            ))
          )}
        </div>
        <div className="cmd-footer">
          <span><Command size={12} /> Use <kbd>↑</kbd> <kbd>↓</kbd> e <kbd>Enter</kbd> para executar</span>
        </div>
      </div>
    </div>
  );
}
