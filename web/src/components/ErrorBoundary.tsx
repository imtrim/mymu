import { Component, type ReactNode } from "react";
import { RotateCw } from "lucide-react";

import { Button } from "@/components/ui/button";

type State = { failed: boolean };

export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidUpdate(previous: { resetKey?: string }) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (!this.state.failed) {
      return this.props.children;
    }
    return (
      <div className="mc-surface mx-auto mt-10 flex max-w-md flex-col items-center gap-3 p-8 text-center">
        <p className="text-lg font-semibold">Something went wrong</p>
        <p className="text-sm text-muted-foreground">
          A new version of the app may have been released. Reload the page.
        </p>
        <Button onClick={() => location.reload()} className="mt-2 rounded-full">
          <RotateCw />
          Reload
        </Button>
      </div>
    );
  }
}
