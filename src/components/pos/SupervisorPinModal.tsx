import { useState, type FormEvent } from "react";
import { ShieldAlert, X } from "lucide-react";
import { ModalBackdrop } from "../ModalBackdrop";

export function SupervisorPinModal({
  title,
  reason,
  onClose,
  onAuthorize
}: {
  title: string;
  reason: string;
  onClose: () => void;
  onAuthorize: (pin: string) => Promise<void>;
}) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pin.length < 6) {
      setError("Informe o PIN numérico de 6 a 12 dígitos.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onAuthorize(pin);
    } catch (err) {
      setError(err instanceof Error ? err.message : "PIN inválido ou sem permissão.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalBackdrop onClose={() => { if (!busy) onClose(); }}>
      <form className="modal small-modal" onSubmit={submit}>
        <div className="modal-head">
          <div>
            <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <ShieldAlert size={18} /> {title}
            </h2>
            <p>{reason}</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Fechar" disabled={busy} onClick={onClose}><X size={18} /></button>
        </div>
        <label>
          PIN do Gerente ou Administrador
          <input
            autoFocus
            required
            type="password"
            inputMode="numeric"
            maxLength={12}
            value={pin}
            disabled={busy}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            placeholder="Digite o PIN de autorização"
          />
        </label>
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="submit" className="primary" disabled={busy}>{busy ? "Verificando..." : "Autorizar operação"}</button>
        </div>
      </form>
    </ModalBackdrop>
  );
}
