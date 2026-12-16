import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AudioLines,
  Code2,
  Copy,
  Eye,
  EyeOff,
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

  const fail = (caught: unknown, fallback: string) =>
    toast(caught instanceof ApiError ? caught.message : fallback, "error");

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast(`${label} скопирован`);
    } catch {
      toast("Не удалось скопировать", "error");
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
      fail(caught, "Не удалось создать токен");
    } finally {
      setBusy(false);
    }
  };

  const removeToken = async (token: ApiToken) => {
    if (!(await confirm({ title: `Удалить токен «${token.name}»?`, description: "Приложения, которые им пользуются, потеряют доступ.", confirmLabel: "Удалить", destructive: true }))) {
      return;
    }
    try {
      await api.deleteToken(token.id);
      await client.invalidateQueries({ queryKey: qk.tokens });
      toast("Токен удалён");
    } catch (caught) {
      fail(caught, "Не удалось удалить токен");
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setError("Новые пароли не совпадают");
      return;
    }
    setSecurityBusy(true);
    setError(null);
    try {
      await api.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      toast("Пароль изменён. Войдите снова.");
      await logout();
      navigate("/login");
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Не удалось изменить пароль");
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
      fail(caught, "Не удалось отозвать сессию");
    } finally {
      setSecurityBusy(false);
    }
  };

  const revokeOtherSessions = async () => {
    if (
      !(await confirm({
        title: "Выйти на других устройствах?",
        description: "Все сессии, кроме этой, будут завершены.",
        confirmLabel: "Выйти",
        destructive: true,
      }))
    ) {
      return;
    }
    setSecurityBusy(true);
    try {
      await api.deleteOtherSessions();
      await client.invalidateQueries({ queryKey: qk.sessions });
      toast("Остальные сессии отозваны");
    } catch (caught) {
      fail(caught, "Не удалось отозвать сессии");
    } finally {
      setSecurityBusy(false);
    }
  };

  const rotateSubsonic = async () => {
    if (
      !(await confirm({
        title: "Сгенерировать новый пароль?",
        description: "Subsonic-клиенты со старым паролем перестанут подключаться.",
        confirmLabel: "Сгенерировать",
      }))
    ) {
      return;
    }
    setSecurityBusy(true);
    try {
      const credentials = await api.rotateSubsonic();
      client.setQueryData(qk.subsonic, credentials);
      toast("Subsonic-пароль обновлён");
    } catch (caught) {
      fail(caught, "Не удалось обновить пароль");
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
      <PageHeader title="Профиль" />

      <section className="mc-surface flex items-center gap-4 p-4">
        <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-foreground text-2xl font-semibold text-background">
          {user?.username.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-semibold">{user?.username}</p>
          <p className="truncate text-sm text-muted-foreground">
            {user?.roles.map((role) => role.name).join(", ") || "Слушатель"}
          </p>
        </div>
      </section>

      <SettingsGroup title="Внешний вид">
        <div className="p-3">
          <Segmented
            value={theme}
            onChange={setTheme}
            items={[
              { value: "light", label: "Светлая", icon: Sun },
              { value: "dark", label: "Тёмная", icon: Moon },
              { value: "system", label: "Авто", icon: Monitor },
            ]}
          />
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="Воспроизведение"
        footer="Сжатые версии экономят трафик в мобильной сети. Сервер готовит их в фоне; пока версии трека нет, он играет в оригинале, и плеер это показывает."
      >
        <SettingsRow
          icon={AudioLines}
          label="Качество"
          trailing={
            <select
              value={quality}
              onChange={(event) => setQuality(event.target.value)}
              className="h-9 rounded-lg bg-foreground/[0.07] px-2 text-sm"
              aria-label="Качество звука"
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

      <SettingsGroup
        title="Subsonic-клиенты"
        footer="Для приложений вроде Substreamer, Feishin, play:Sub. Нажмите на строку, чтобы скопировать."
      >
        {loading ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-5 w-3/5" />
          </div>
        ) : subsonic ? (
          <>
            <SettingsRow icon={Server} label="Сервер" value={server} onClick={() => void copy(server, "Адрес")} />
            <SettingsRow
              icon={UserRound}
              label="Логин"
              value={subsonic.username}
              onClick={() => void copy(subsonic.username, "Логин")}
            />
            <SettingsRow
              icon={KeyRound}
              label="Пароль"
              value={revealed ? subsonic.password : "••••••••••••"}
              mono={revealed}
              onClick={() => void copy(subsonic.password, "Пароль")}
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
                  aria-label={revealed ? "Скрыть пароль" : "Показать пароль"}
                >
                  {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </span>
              }
            />
            <SettingsRow
              icon={RefreshCw}
              label="Сгенерировать новый пароль"
              onClick={() => void rotateSubsonic()}
              disabled={securityBusy}
            />
          </>
        ) : (
          <p className="p-4 text-sm text-muted-foreground">Не удалось загрузить данные подключения.</p>
        )}
      </SettingsGroup>

      <SettingsGroup title="API-токены" footer="Для скриптов и интеграций, например Home Assistant.">
        {tokens.map((token) => (
          <SettingsRow
            key={token.id}
            icon={Code2}
            label={token.name}
            hint={`создан ${new Date(token.created_at).toLocaleDateString("ru-RU")}${
              token.expires_at
                ? ` · до ${new Date(token.expires_at).toLocaleDateString("ru-RU")}`
                : " · бессрочный"
            }`}
            trailing={
              <button
                type="button"
                onClick={() => void removeToken(token)}
                className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                aria-label={`Удалить токен ${token.name}`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            }
          />
        ))}
        <SettingsRow icon={Plus} label="Создать токен" onClick={() => setCreateOpen(true)} chevron />
      </SettingsGroup>

      <SettingsGroup title="Безопасность">
        <SettingsRow icon={LockKeyhole} label="Сменить пароль" onClick={() => setPasswordOpen(true)} chevron />
        {sessions.map((session) => (
          <SettingsRow
            key={session.id}
            icon={/iPhone|iPad|Android/.test(session.client_name ?? "") ? Smartphone : MonitorSmartphone}
            label={describeClient(session.client_name)}
            hint={
              session.current
                ? "Это устройство"
                : `Активность ${new Date(session.last_seen_at).toLocaleString("ru-RU", {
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
                  aria-label="Завершить сессию"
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
            label="Выйти на других устройствах"
            onClick={() => void revokeOtherSessions()}
            disabled={securityBusy}
            destructive
          />
        )}
      </SettingsGroup>

      <SettingsGroup>
        {canManageServer(user) && (
          <SettingsRow icon={Settings} label="Управление сервером" onClick={() => navigate("/admin")} chevron />
        )}
        <SettingsRow icon={LogOut} label="Выйти" onClick={() => void signOut()} destructive />
      </SettingsGroup>

      <Dialog
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
        title="Сменить пароль"
        description="После смены пароля все сессии и API-токены будут отозваны."
        footer={
          <>
            <Button variant="secondary" onClick={() => setPasswordOpen(false)} disabled={securityBusy}>
              Отмена
            </Button>
            <Button type="submit" form="password-form" disabled={securityBusy}>
              Сменить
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
            placeholder="Текущий пароль"
            autoComplete="current-password"
            required
          />
          <Input
            type="password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            placeholder="Новый пароль, минимум 12 символов"
            autoComplete="new-password"
            minLength={12}
            required
          />
          <Input
            type="password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            placeholder="Повторите новый пароль"
            autoComplete="new-password"
            minLength={12}
            required
          />
        </form>
      </Dialog>

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Новый API-токен"
        description="Токен показывается один раз после создания."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)} disabled={busy}>
              Отмена
            </Button>
            <Button type="submit" form="token-form" disabled={busy || !tokenName.trim()}>
              Создать
            </Button>
          </>
        }
      >
        <form id="token-form" onSubmit={(event) => void createToken(event)} className="space-y-3">
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Название</span>
            <Input
              value={tokenName}
              onChange={(event) => setTokenName(event.target.value)}
              placeholder="Например, home-assistant"
              autoFocus
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Срок действия, дней</span>
            <Input
              value={tokenDays}
              onChange={(event) => setTokenDays(event.target.value.replace(/\D/g, ""))}
              placeholder="Бессрочно"
              inputMode="numeric"
            />
          </label>
        </form>
      </Dialog>

      <Dialog
        open={created !== null}
        onClose={() => setCreated(null)}
        title="Токен создан"
        description="Скопируйте его сейчас — позже значение не показывается."
        footer={
          <Button onClick={() => setCreated(null)}>Готово</Button>
        }
      >
        {created && (
          <div className="space-y-3">
            <div className="rounded-md border border-border p-3 font-mono text-xs break-all">
              {created.token}
            </div>
            <Button variant="outline" onClick={() => void copy(created.token, "Токен")}>
              <Copy className="mr-2 h-4 w-4" />
              Скопировать
            </Button>
          </div>
        )}
      </Dialog>
    </div>
  );
}
