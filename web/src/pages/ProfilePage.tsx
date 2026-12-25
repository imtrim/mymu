import { useState, useSyncExternalStore, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AudioLines,
  Code2,
  Copy,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  LockKeyhole,
  LogOut,
  Monitor,
  MonitorSmartphone,
  Moon,
  Plus,
  RefreshCw,
  Server,
  Settings,
  Smartphone,
  Sun,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { useNavigate } from "react-router-dom";

import { api, ApiError, type ApiToken, type CreatedToken, type SessionInfo } from "@/api";
import { useAuth } from "@/auth";
import { useConfirm } from "@/confirm";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Segmented, SettingsGroup, SettingsRow } from "@/components/ui/settings";
import { Skeleton } from "@/components/ui/skeleton";
import { describeClient } from "@/lib/device";
import { formatBytes } from "@/lib/format";
import {
  clearOffline,
  offlineLimit,
  offlineLimits,
  offlineSupported,
  offlineUsage,
  setOfflineLimit,
  subscribeOffline,
} from "@/lib/offlineAudio";
import { tracksLabel } from "@/lib/plural";
import { canManageServer } from "@/permissions";
import { qualityOptions, usePlayerUi } from "@/playerUi";
import { qk } from "@/queries";
import { useTheme } from "@/theme";
import { useToast } from "@/toast";

export function ProfilePage() {
  const { user, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const { toast } = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const client = useQueryClient();
  const subsonicQuery = useQuery({ queryKey: qk.subsonic, queryFn: api.subsonicCredentials });
  const tokensQuery = useQuery({ queryKey: qk.tokens, queryFn: api.tokens });
  const sessionsQuery = useQuery({ queryKey: qk.sessions, queryFn: api.sessions });
  const subsonic = subsonicQuery.data ?? null;
  const tokens = tokensQuery.data ?? [];
  const sessions = sessionsQuery.data ?? [];
  const loading = subsonicQuery.isPending;
  const quality = usePlayerUi((state) => state.quality);
  const setQuality = usePlayerUi((state) => state.setQuality);
  const [limit, setLimit] = useState(offlineLimit);
  const offline = useSyncExternalStore(subscribeOffline, () => {
    const usage = offlineUsage();
    return `${usage.count}:${usage.bytes}`;
  });
  const [offlineCount, offlineBytes] = offline.split(":").map(Number);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [securityBusy, setSecurityBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [tokenName, setTokenName] = useState("");
  const [tokenDays, setTokenDays] = useState("");
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changeLimit = (value: number) => {
    setLimit(value);
    void setOfflineLimit(value);
  };

  const clearSaved = async () => {
    if (
      !(await confirm({
        title: "Delete saved tracks?",
        description: "They download again the next time you play them.",
        confirmLabel: "Delete",
        destructive: true,
      }))
    ) {
      return;
    }
    await clearOffline();
    toast("Saved tracks deleted");
  };

  const fail = (caught: unknown, fallback: string) =>
    toast(caught instanceof ApiError ? caught.message : fallback, "error");

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast(`${label} copied`);
    } catch {
      toast("Could not copy", "error");
    }
  };

  const createToken = async (event: FormEvent) => {
    event.preventDefault();
    if (!tokenName.trim()) {
      return;
    }
    setBusy(true);
    try {
      const token = await api.createToken({
        name: tokenName.trim(),
        ...(tokenDays.trim() ? { expires_in_days: Number(tokenDays) } : {}),
      });
      setCreated(token);
      setCreateOpen(false);
      setTokenName("");
      setTokenDays("");
      await client.invalidateQueries({ queryKey: qk.tokens });
    } catch (caught) {
      fail(caught, "Could not create the token");
    } finally {
      setBusy(false);
    }
  };

  const removeToken = async (token: ApiToken) => {
    if (!(await confirm({ title: `Delete token “${token.name}”?`, description: "Apps that use it will lose access.", confirmLabel: "Delete", destructive: true }))) {
      return;
    }
    try {
      await api.deleteToken(token.id);
      await client.invalidateQueries({ queryKey: qk.tokens });
      toast("Token deleted");
    } catch (caught) {
      fail(caught, "Could not delete the token");
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match");
      return;
    }
    setSecurityBusy(true);
    setError(null);
    try {
      await api.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      toast("Password changed. Sign in again.");
      await logout();
      navigate("/login");
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not change the password");
    } finally {
      setSecurityBusy(false);
    }
  };

  const revokeSession = async (session: SessionInfo) => {
    setSecurityBusy(true);
    try {
      await api.deleteSession(session.id);
      await client.invalidateQueries({ queryKey: qk.sessions });
    } catch (caught) {
      fail(caught, "Could not revoke the session");
    } finally {
      setSecurityBusy(false);
    }
  };

  const revokeOtherSessions = async () => {
    if (
      !(await confirm({
        title: "Sign out on other devices?",
        description: "All sessions except this one will be ended.",
        confirmLabel: "Sign out",
        destructive: true,
      }))
    ) {
      return;
    }
    setSecurityBusy(true);
    try {
      await api.deleteOtherSessions();
      await client.invalidateQueries({ queryKey: qk.sessions });
      toast("Other sessions revoked");
    } catch (caught) {
      fail(caught, "Could not revoke sessions");
    } finally {
      setSecurityBusy(false);
    }
  };

  const rotateSubsonic = async () => {
    if (
      !(await confirm({
        title: "Generate a new password?",
        description: "Subsonic clients using the old password will no longer connect.",
        confirmLabel: "Generate",
      }))
    ) {
      return;
    }
    setSecurityBusy(true);
    try {
      const credentials = await api.rotateSubsonic();
      client.setQueryData(qk.subsonic, credentials);
      toast("Subsonic password updated");
    } catch (caught) {
      fail(caught, "Could not update the password");
    } finally {
      setSecurityBusy(false);
    }
  };

  const signOut = async () => {
    await logout();
    navigate("/login");
  };

  const server = window.location.origin;

  return (
    <div className="mx-auto max-w-2xl space-y-7">
      <PageHeader title="Profile" />

      <section className="mc-surface flex items-center gap-4 p-4">
        <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-foreground text-2xl font-semibold text-background">
          {user?.username.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-semibold">{user?.username}</p>
          <p className="truncate text-sm text-muted-foreground">
            {user?.roles.map((role) => role.name).join(", ") || "Listener"}
          </p>
        </div>
      </section>

      <SettingsGroup title="Appearance">
        <div className="p-3">
          <Segmented
            value={theme}
            onChange={setTheme}
            items={[
              { value: "light", label: "Light", icon: Sun },
              { value: "dark", label: "Dark", icon: Moon },
              { value: "system", label: "Auto", icon: Monitor },
            ]}
          />
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="Playback"
        footer="Compressed versions save data on mobile networks. The server prepares them in the background; until a track's version is ready, it plays the original, and the player shows this."
      >
        <SettingsRow
          icon={AudioLines}
          label="Quality"
          trailing={
            <select
              value={quality}
              onChange={(event) => setQuality(event.target.value)}
              className="h-9 rounded-lg bg-foreground/[0.07] px-2 text-sm"
              aria-label="Audio quality"
            >
              {qualityOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          }
        />
      </SettingsGroup>

      {offlineSupported() && (
        <SettingsGroup
          title="Offline"
          footer="Tracks you play are saved on this device and play without a network. When the limit is reached, the tracks played longest ago are removed. Signing out deletes them."
        >
          <SettingsRow
            icon={HardDrive}
            label="Storage limit"
            trailing={
              <select
                value={limit}
                onChange={(event) => changeLimit(Number(event.target.value))}
                className="h-9 rounded-lg bg-foreground/[0.07] px-2 text-sm"
                aria-label="Offline storage limit"
              >
                {offlineLimits.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            }
          />
          <SettingsRow
            icon={Trash2}
            label="Delete saved tracks"
            value={`${tracksLabel(offlineCount)}, ${formatBytes(offlineBytes)}`}
            onClick={() => void clearSaved()}
            disabled={offlineCount === 0}
            destructive
          />
        </SettingsGroup>
      )}

      <SettingsGroup
        title="Subsonic clients"
        footer="For apps like Substreamer, Feishin and play:Sub. Tap a row to copy it."
      >
        {loading ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-5 w-3/5" />
          </div>
        ) : subsonic ? (
          <>
            <SettingsRow icon={Server} label="Server" value={server} onClick={() => void copy(server, "Address")} />
            <SettingsRow
              icon={UserRound}
              label="Username"
              value={subsonic.username}
              onClick={() => void copy(subsonic.username, "Username")}
            />
            <SettingsRow
              icon={KeyRound}
              label="Password"
              value={revealed ? subsonic.password : "••••••••••••"}
              mono={revealed}
              onClick={() => void copy(subsonic.password, "Password")}
              trailing={
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(event) => {
                    event.stopPropagation();
                    setRevealed((value) => !value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      event.stopPropagation();
                      setRevealed((value) => !value);
                    }
                  }}
                  className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground"
                  aria-label={revealed ? "Hide password" : "Show password"}
                >
                  {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </span>
              }
            />
            <SettingsRow
              icon={RefreshCw}
              label="Generate new password"
              onClick={() => void rotateSubsonic()}
              disabled={securityBusy}
            />
          </>
        ) : (
          <p className="p-4 text-sm text-muted-foreground">Could not load connection details.</p>
        )}
      </SettingsGroup>

      <SettingsGroup title="API tokens" footer="For scripts and integrations such as Home Assistant.">
        {tokens.map((token) => (
          <SettingsRow
            key={token.id}
            icon={Code2}
            label={token.name}
            hint={`created ${new Date(token.created_at).toLocaleDateString("en-US")}${
              token.expires_at
                ? ` · expires ${new Date(token.expires_at).toLocaleDateString("en-US")}`
                : " · never expires"
            }`}
            trailing={
              <button
                type="button"
                onClick={() => void removeToken(token)}
                className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                aria-label={`Delete token ${token.name}`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            }
          />
        ))}
        <SettingsRow icon={Plus} label="Create token" onClick={() => setCreateOpen(true)} chevron />
      </SettingsGroup>

      <SettingsGroup title="Security">
        <SettingsRow icon={LockKeyhole} label="Change password" onClick={() => setPasswordOpen(true)} chevron />
        {sessions.map((session) => (
          <SettingsRow
            key={session.id}
            icon={/iPhone|iPad|Android/.test(session.client_name ?? "") ? Smartphone : MonitorSmartphone}
            label={describeClient(session.client_name)}
            hint={
              session.current
                ? "This device"
                : `Last active ${new Date(session.last_seen_at).toLocaleString("en-US", {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}`
            }
            trailing={
              session.current ? null : (
                <button
                  type="button"
                  onClick={() => void revokeSession(session)}
                  disabled={securityBusy}
                  className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  aria-label="End session"
                >
                  <X className="h-4 w-4" />
                </button>
              )
            }
          />
        ))}
        {sessions.length > 1 && (
          <SettingsRow
            icon={LogOut}
            label="Sign out on other devices"
            onClick={() => void revokeOtherSessions()}
            disabled={securityBusy}
            destructive
          />
        )}
      </SettingsGroup>

      <SettingsGroup>
        {canManageServer(user) && (
          <SettingsRow icon={Settings} label="Server management" onClick={() => navigate("/admin")} chevron />
        )}
        <SettingsRow icon={LogOut} label="Sign out" onClick={() => void signOut()} destructive />
      </SettingsGroup>

      <Dialog
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
        title="Change password"
        description="Changing the password revokes all sessions and API tokens."
        footer={
          <>
            <Button variant="secondary" onClick={() => setPasswordOpen(false)} disabled={securityBusy}>
              Cancel
            </Button>
            <Button type="submit" form="password-form" disabled={securityBusy}>
              Change
            </Button>
          </>
        }
      >
        <form id="password-form" onSubmit={(event) => void changePassword(event)} className="space-y-3">
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Input
            type="password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            placeholder="Current password"
            autoComplete="current-password"
            required
          />
          <Input
            type="password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            placeholder="New password, at least 12 characters"
            autoComplete="new-password"
            minLength={12}
            required
          />
          <Input
            type="password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            placeholder="Repeat new password"
            autoComplete="new-password"
            minLength={12}
            required
          />
        </form>
      </Dialog>

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New API token"
        description="The token is shown only once, right after it is created."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" form="token-form" disabled={busy || !tokenName.trim()}>
              Create
            </Button>
          </>
        }
      >
        <form id="token-form" onSubmit={(event) => void createToken(event)} className="space-y-3">
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Name</span>
            <Input
              value={tokenName}
              onChange={(event) => setTokenName(event.target.value)}
              placeholder="For example, home-assistant"
              autoFocus
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Expires in (days)</span>
            <Input
              value={tokenDays}
              onChange={(event) => setTokenDays(event.target.value.replace(/\D/g, ""))}
              placeholder="Never"
              inputMode="numeric"
            />
          </label>
        </form>
      </Dialog>

      <Dialog
        open={created !== null}
        onClose={() => setCreated(null)}
        title="Token created"
        description="Copy it now — it won't be shown again."
        footer={
          <Button onClick={() => setCreated(null)}>Done</Button>
        }
      >
        {created && (
          <div className="space-y-3">
            <div className="rounded-md border border-border p-3 font-mono text-xs break-all">
              {created.token}
            </div>
            <Button variant="outline" onClick={() => void copy(created.token, "Token")}>
              <Copy className="mr-2 h-4 w-4" />
              Copy
            </Button>
          </div>
        )}
      </Dialog>
    </div>
  );
}
