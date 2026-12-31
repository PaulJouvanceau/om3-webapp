import { Component, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "../ui/components/Alert";
import { Button } from "../ui/components/Button";

/** What stands for a part that failed to display: why, a new try, and a reload if it fails again. */
function DisplayError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="p-4">
      <Alert
        tone="error"
        action={
          <span className="flex shrink-0 gap-2">
            <Button size="sm" onClick={onRetry}>
              {t("common.retry")}
            </Button>
            <Button size="sm" onClick={() => window.location.reload()}>
              {t("displayError.reload")}
            </Button>
          </span>
        }
      >
        {t("displayError.text", { message })}
      </Alert>
    </div>
  );
}

interface Props {
  children: ReactNode;
  /** What is displayed, an address say: another one is displayed anew, the error of the former gone. */
  resetKey?: string;
  /** What stands for the part instead of the error; null, nothing. */
  fallback?: ReactNode;
}

interface State {
  failed: { message: string } | null;
  resetKey?: string;
}

/**
 * Holds an error of the display of its children in their place, the rest of the
 * webapp still there: without one, React removes the whole page. React logs the error
 * itself. An error of a handler or of a request is not one of the display: not held.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { failed: { message: error instanceof Error ? error.message : String(error) } };
  }

  static getDerivedStateFromProps({ resetKey }: Props, state: State): Partial<State> | null {
    return resetKey === state.resetKey ? null : { failed: null, resetKey };
  }

  render() {
    const { failed } = this.state;
    if (failed === null) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return <DisplayError message={failed.message} onRetry={() => this.setState({ failed: null })} />;
  }
}
