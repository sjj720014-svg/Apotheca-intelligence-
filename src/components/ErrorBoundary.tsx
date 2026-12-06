import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { reportClientError } from '../utils/safeUrl.ts';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected interface rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportClientError('ReactErrorBoundary', error, {
      componentStack: info.componentStack?.slice(0, 400),
    });
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  handleResetHome = (): void => {
    window.history.replaceState({}, '', window.location.pathname);
    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      let displayMessage = this.state.errorMessage;
      let firestoreDetails: { operationType?: string; path?: string | null; error?: string } | null = null;
      if (displayMessage.startsWith('{') && displayMessage.includes('"operationType"')) {
        try {
          const parsed = JSON.parse(displayMessage) as {
            operationType?: string;
            path?: string | null;
            error?: string;
          };
          if (parsed && parsed.operationType) {
            firestoreDetails = parsed;
            displayMessage = parsed.error || displayMessage;
          }
        } catch {
          // keep original string
        }
      }

      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F5F7FA] p-6 text-[#101B2D] dark:bg-[#101B2D] dark:text-[#F5F7FA]">
          <div className="w-full max-w-lg rounded-2xl border border-rose-200 bg-white p-6 shadow-sm dark:border-rose-900/60 dark:bg-[#15233A]">
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-rose-50 p-2.5 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="font-display text-lg font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                  Apotheca Intelligence Recovered from an Unexpected View Error
                </h1>
                <p className="mt-1 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                  {firestoreDetails
                    ? `Cloud sync (${firestoreDetails.operationType}${firestoreDetails.path ? ` on ${firestoreDetails.path}` : ''}) encountered a permission or configuration issue. Your local research workspace remains safe.`
                    : 'Your saved research projects, reports, and active monitors remain safely stored. You can retry rendering the current screen or reload the workspace.'}
                </p>
                <div className="mt-3 break-words rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 font-mono text-[11px] text-rose-800 dark:border-[#233552] dark:bg-[#0D1625] dark:text-rose-300">
                  {displayMessage}
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-white px-4 py-2 text-xs font-semibold text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Retry View</span>
              </button>
              <button
                type="button"
                onClick={this.handleResetHome}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#247BFA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE]"
              >
                <Home className="h-3.5 w-3.5" />
                <span>Reload Workspace</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
