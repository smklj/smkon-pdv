import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

type Props = {
  children: ReactNode;
  scope?: string;
};

type State = {
  hasError: boolean;
  message: string;
};

/**
 * ErrorBoundary resiliente: impede tela branca em caso de exceção inesperada.
 * O carrinho ativo permanece protegido em localStorage.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || "Erro inesperado na interface." };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ErrorBoundary:${this.props.scope || "root"}]`, error, info.componentStack);
  }

  handleRecover = () => {
    this.setState({ hasError: false, message: "" });
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="error-boundary-box" role="alert">
        <AlertTriangle size={28} />
        <h2>Algo deu errado {this.props.scope ? `em ${this.props.scope}` : "nesta tela"}</h2>
        <p>{this.state.message}</p>
        <small>Seus dados e o carrinho atual permanecem salvos com segurança.</small>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={this.handleRecover}>
            <RefreshCw size={15} /> Tentar recuperar tela
          </button>
          <button type="button" className="primary" onClick={() => window.location.reload()}>
            Recarregar aplicativo
          </button>
        </div>
      </div>
    );
  }
}
