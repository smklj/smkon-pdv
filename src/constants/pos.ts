export const PAYMENT_METHODS = ["PIX", "Dinheiro", "Débito", "Crédito"] as const;
export const ALL_PAYMENT_METHODS = ["PIX", "Dinheiro", "Débito", "Crédito", "Crediário", "Crédito Loja"] as const;
export type PaymentMethod = (typeof ALL_PAYMENT_METHODS)[number];

export const CARD_BRANDS = ["Visa", "Mastercard", "Elo", "Amex", "Hipercard"] as const;

export const POS_STORAGE_KEY = "smkon_pdv_active_cart_v1";
export const POS_SOUND_KEY = "smkon_pdv_scanner_sound_v1";
export const POS_THEME_KEY = "smkon_pdv_theme_v1";
export const POS_DENSITY_KEY = "smkon_pdv_density_v1";

export type ShortcutItem = {
  keys: string;
  label: string;
  category: "Operação" | "Pagamento" | "Carrinho";
};

export const POS_SHORTCUTS: ShortcutItem[] = [
  { keys: "Ctrl + K", label: "Busca global de comandos, telas e produtos", category: "Operação" },
  { keys: "F2", label: "Focar busca / leitor", category: "Operação" },
  { keys: "2*SKU", label: "Multiplicar quantidade ao bipar (ou balança EAN-13)", category: "Operação" },
  { keys: "F4", label: "Finalizar venda", category: "Pagamento" },
  { keys: "F8", label: "Aplicar desconto na venda", category: "Carrinho" },
  { keys: "F9", label: "Pausar venda / ver vendas em espera", category: "Operação" },
  { keys: "Alt + 1..4", label: "Selecionar PIX / Dinheiro / Débito / Crédito", category: "Pagamento" },
  { keys: "+ / -", label: "Ajustar quantidade do último item", category: "Carrinho" },
  { keys: "Esc", label: "Fechar modal ou limpar busca", category: "Operação" },
  { keys: "F1 ou ?", label: "Abrir mapa de atalhos", category: "Operação" }
];
