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
  { keys: "F2", label: "Nova venda (limpa o carrinho após confirmar)", category: "Operação" },
  { keys: "F3", label: "Localizar produto (pesquisa avançada)", category: "Operação" },
  { keys: "F4", label: "Alterar venda (quantidades, descontos e itens)", category: "Operação" },
  { keys: "F9", label: "Localizar venda concluída", category: "Operação" },
  { keys: "F10", label: "Selecionar cliente", category: "Operação" },
  { keys: "F11", label: "Cancelar / excluir venda em andamento", category: "Operação" },
  { keys: "D", label: "Ir para o campo Descrição", category: "Operação" },
  { keys: "P", label: "Abrir tela de Produtos", category: "Operação" },
  { keys: "2*SKU", label: "Multiplicar quantidade ao bipar (ou balança EAN-13)", category: "Operação" },
  { keys: "Ctrl + K", label: "Busca global de comandos, telas e produtos", category: "Operação" },
  { keys: "Esc", label: "Fechar modal ou limpar busca", category: "Operação" },
  { keys: "F1", label: "Aplicar desconto geral (%)", category: "Carrinho" },
  { keys: "F6", label: "Excluir último produto do carrinho", category: "Carrinho" },
  { keys: "Q", label: "Alterar quantidade do próximo item", category: "Carrinho" },
  { keys: "F7", label: "Imprimir cupom 80mm da última venda", category: "Carrinho" },
  { keys: "F8", label: "Imprimir cupom 58mm da última venda", category: "Carrinho" },
  { keys: "Alt + F", label: "Finalizar venda", category: "Pagamento" },
  { keys: "F5", label: "Ir para Forma de pagamento", category: "Pagamento" }
];
