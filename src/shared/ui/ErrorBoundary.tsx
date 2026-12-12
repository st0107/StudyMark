import { Component } from "react";
import type { ReactNode } from "react";
import { AlertCircle } from "lucide-react";

function canReloadWorkspace() {
  return navigator.onLine || Boolean(navigator.serviceWorker?.controller);
}

export class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; canReload: boolean }
> {
  state = { hasError: false, canReload: true };

  static getDerivedStateFromError() {
    return { hasError: true, canReload: canReloadWorkspace() };
  }

  updateRecovery = () => this.setState({ canReload: canReloadWorkspace() });

  componentDidCatch() {
    window.addEventListener("online", this.updateRecovery);
    window.addEventListener("offline", this.updateRecovery);
    navigator.serviceWorker?.addEventListener(
      "controllerchange",
      this.updateRecovery,
    );
  }

  componentWillUnmount() {
    window.removeEventListener("online", this.updateRecovery);
    window.removeEventListener("offline", this.updateRecovery);
    navigator.serviceWorker?.removeEventListener(
      "controllerchange",
      this.updateRecovery,
    );
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    const { canReload } = this.state;
    return (
      <main className="fatal-error">
        <AlertCircle size={36} />
        <h1>
          {canReload
            ? "Something interrupted your workspace"
            : "Reconnect to reopen StudyMark"}
        </h1>
        <p>
          {canReload
            ? "Your saved study material is still in this browser. Reload to try again."
            : "This tab went offline before setup finished. Your saved work is still on this device."}
        </p>
        <button
          className="btn btn-primary"
          disabled={!canReload}
          onClick={() => window.location.reload()}
        >
          Reload StudyMark
        </button>
      </main>
    );
  }
}
