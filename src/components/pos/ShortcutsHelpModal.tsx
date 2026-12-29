import { Keyboard, X } from "lucide-react";
import { POS_SHORTCUTS } from "../../constants/pos";
import { ModalBackdrop } from "../ModalBackdrop";

export function ShortcutsHelpModal({ onClose }: { onClose: () => void }) {
  const categories = ["Operação", "Carrinho", "Pagamento"] as const;

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="modal small-modal" aria-label="Atalhos de teclado do PDV">
        <div className="modal-head">
          <div>
            <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Keyboard size={18} /> Atalhos do Caixa
            </h2>
            <p>Na Frente de caixa em tela cheia os atalhos seguem o mapa oficial. O leitor de código de barras funciona sem clicar na busca.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="shortcuts-modal-groups">
          {categories.map((cat) => (
            <div key={cat} className="shortcuts-group">
              <h4>{cat}</h4>
              {POS_SHORTCUTS.filter((s) => s.category === cat).map((item) => (
                <div key={item.keys} className="shortcut-row">
                  <span>{item.label}</span>
                  <kbd>{item.keys}</kbd>
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="modal-actions">
          <button type="button" className="primary" onClick={onClose}>Entendi</button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
