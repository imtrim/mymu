import { useState, type FormEvent } from "react";
import { Loader2, ShieldCheck } from "lucide-react";

import { api, ApiError } from "@/api";
import { AuthShell } from "@/components/AuthShell";
import { Button } from "@/components/ui/button";

export function Setup({ onComplete }: { onComplete: () => void }) {
  const [username, setUsername] = useState("admin");
  const [setupToken, setSetupToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    if (password !== confirm) {
      setError("Passwords do not match");
      return;
    }

    setLoading(true);
    try {
      await api.setup(username, password, setupToken.trim());
      onComplete();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "Could not create the administrator",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="First run"
      subtitle="Create the mymu administrator. It only takes a minute."
    >
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">Setup token</span>
          <input
            value={setupToken}
            onChange={(event) => setSetupToken(event.target.value)}
            autoComplete="off"
            required
            className="mc-field font-mono"
          />
          <span className="block text-xs text-muted-foreground">
            The token is printed in the mc-api logs on first start:
            <code className="ml-1">docker compose logs mc-api | grep setup_token</code>
          </span>
        </label>

        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">Username</span>
          <input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="username"
            required
            className="mc-field"
          />
        </label>

        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">Password</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            minLength={12}
            required
            className="mc-field"
          />
        </label>

        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">Repeat password</span>
          <input
            type="password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            autoComplete="new-password"
            minLength={12}
            required
            className="mc-field"
          />
        </label>

        {error && <p className="text-sm text-destructive">{error}</p>}

        <Button type="submit" size="lg" className="w-full" disabled={loading}>
          {loading ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <ShieldCheck className="mr-2 h-4 w-4" />
          )}
          {loading ? "Creating…" : "Create administrator"}
        </Button>
      </form>
    </AuthShell>
  );
}
