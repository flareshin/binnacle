import { Component, type ErrorInfo, type ReactNode } from 'react';

export const WINDOW_ERROR_TEXT = 'Something in the window stopped working.';
export const RELOAD_WINDOW_LABEL = 'Reload Window';

interface WindowErrorBoundaryState {
  failed: boolean;
}

interface WindowErrorBoundaryProps {
  children: ReactNode;
  onReload: () => void;
}

export class WindowErrorBoundary extends Component<WindowErrorBoundaryProps, WindowErrorBoundaryState> {
  state: WindowErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): WindowErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`renderer error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}${info.componentStack ?? ''}`);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="app-window">
        <header className="titlebar">
          <div className="titlebar-left">
            <span className="app-name">binnacle</span>
          </div>
        </header>
        <main className="window-error" role="alert">
          <h1 className="welcome-title">{WINDOW_ERROR_TEXT}</h1>
          <button type="button" className="btn-ui primary" onClick={this.props.onReload}>
            {RELOAD_WINDOW_LABEL}
          </button>
        </main>
      </div>
    );
  }
}
