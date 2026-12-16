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
        <p className="text-lg font-semibold">Что-то пошло не так</p>
        <p className="text-sm text-muted-foreground">
          Возможно, вышла новая версия приложения. Перезагрузите страницу.
        </p>
        <Button onClick={() => location.reload()} className="mt-2 rounded-full">
          <RotateCw />
          Перезагрузить
        </Button>
      </div>
    );
  }
}
