import { AlertTriangle, X } from "lucide-react";
import { ModalBackdrop } from "./ModalBackdrop";

export function ConfirmModal({
  title,
  message,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  danger = true,
  onConfirm,
  onCancel
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ModalBackdrop onClose={onCancel}>
      <div
        className="modal small-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-head">
          <div>
            <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <AlertTriangle size={18} /> {title}
            </h2>
            <p>{message}</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Fechar" onClick={onCancel}>
            <X size={18} />
          </button>
        </div>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            autoFocus
            className={danger ? "primary danger-btn" : "primary"}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
