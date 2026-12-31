import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { normalizeErrorMessage } from "../../utils/errorUtils";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    let message = normalizeErrorMessage(error, "An unexpected display error occurred.");
    if (error instanceof Error && typeof error.message === "string") {
      try {
        const parsed = JSON.parse(error.message) as {
          error?: unknown;
          operationType?: unknown;
          path?: unknown;
        };
        if (parsed && typeof parsed === "object" && parsed.error && parsed.operationType) {
          const parsedErr = normalizeErrorMessage(parsed.error, "Database operation failed");
          const op = typeof parsed.operationType === "string" ? parsed.operationType : "operation";
          const path = typeof parsed.path === "string" && parsed.path ? ` (${parsed.path})` : "";
          message = `Database ${op} error${path}: ${parsedErr}`;
        }
      } catch {
        // Keep normalized message
      }
    }
    return {
      hasError: true,
      message,
    };
  }

  componentDidCatch(error: unknown) {
    console.error("OVARA ErrorBoundary caught:", error);
  }

  render() {
    if (this.state.hasError) {
      const safeMessage = normalizeErrorMessage(
        this.state.message,
        "An unexpected display error occurred."
      );
      return (
        <div className="min-h-[60vh] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-3xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.1] p-7 text-center space-y-4 shadow-lg dark:shadow-none">
            <div className="w-12 h-12 rounded-2xl bg-[#FF1738]/12 dark:bg-[#FF253A]/15 flex items-center justify-center mx-auto text-[#FF1738]">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Something went wrong</h2>
            <p className="text-sm text-[#666666] dark:text-[#A1A1A1] leading-relaxed">{safeMessage}</p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: "" });
                window.location.href = "/";
              }}
              className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-sm font-semibold transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Return Home</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
