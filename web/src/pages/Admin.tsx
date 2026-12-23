import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Cpu,
  Database,
  Disc3,
  FolderTree,
  HardDrive,
  Library as LibraryIcon,
  ListChecks,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Server,
  ShieldCheck,
  Sparkles,
  Tags,
  Trash2,
  UserRound,
  Waves,
} from "lucide-react";

import {
  api,
  ApiError,
  type AdminUser,
  type FailedJob,
  type Library,
  type Role,
  type ScanRunRecord,
  type Storage,
  type ServerSettings,
} from "@/api";
import { useAuth } from "@/auth";
import { AuditList } from "@/components/AuditList";
import { LibraryAccessDialog } from "@/components/LibraryAccessDialog";
import { Badge, RoleBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { Segmented, SettingsGroup, SettingsRow } from "@/components/ui/settings";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs } from "@/components/ui/tabs";
import { useConfirm } from "@/confirm";
import { formatBytes, formatDateTime, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { can, canAnyLibrary, P } from "@/permissions";
import { invalidateLibraryData, qk } from "@/queries";
import { useToast } from "@/toast";

const jobKindLabels: Record<string, string> = {
  writeback: "Tag writeback",
  import: "File import",
  scan: "Scan",
  transcode: "Transcoding",
  unknown: "Unknown job",
};

const queueLabels: Record<string, string> = {
  worker: "Worker",
  transcoder: "Transcoder",
};

const roleLabels: Record<Role, string> = {
  listener: "Listener",
  uploader: "Uploader",
  admin: "Administrator",
};

const scanModeLabels: Record<string, string> = {
  full: "Full",
  paths: "Changes",
};

function scanStatus(status: string) {
  if (status === "running") return { tone: "info" as const, label: "Running", pulse: true };
  if (status === "completed") return { tone: "success" as const, label: "Done", pulse: false };
  if (status === "failed") return { tone: "danger" as const, label: "Failed", pulse: false };
  return { tone: "neutral" as const, label: status, pulse: false };
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

function StatTile({ label, value, loading }: { label: string; value: ReactNode; loading?: boolean }) {
  return (
    <div className="mc-surface px-4 py-3.5">
      <p className="truncate text-xs text-muted-foreground">{label}</p>
      {loading ? (
        <Skeleton className="mt-2 h-6 w-14" />
      ) : (
        <p className="mt-1 truncate text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      )}
    </div>
  );
}

function RowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex min-h-[52px] items-center gap-3 px-4 py-2.5" aria-hidden="true">
          <Skeleton className="h-8 w-8 rounded-lg" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-1/5" />
          </div>
        </div>
      ))}
    </>
  );
}

function EmptyRow({ children }: { children: ReactNode }) {
  return <p className="px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

function AddButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      <Plus />
      {children}
    </Button>
  );
}

export function AdminPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const confirm = useConfirm();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const canScans = can(user, P.RUN_SCANS);
  const canStorages = can(user, P.MANAGE_STORAGES);
  const canLibraries = can(user, P.MANAGE_LIBRARIES);
  const canUsers = can(user, P.MANAGE_USERS);
  const canRoles = can(user, P.MANAGE_ROLES);
  const canAudit = can(user, P.VIEW_AUDIT_LOG);
  const canEditAny =
    canAnyLibrary(user, P.LIBRARY_EDIT_TAGS) || canAnyLibrary(user, P.LIBRARY_UPLOAD);

  const statusQuery = useQuery({ queryKey: qk.admin.status, queryFn: api.status, refetchInterval: 30_000 });
  const statsQuery = useQuery({ queryKey: qk.admin.stats, queryFn: api.admin.stats, enabled: canScans });
  const jobsQuery = useQuery({
    queryKey: qk.admin.jobs,
    queryFn: api.admin.jobs,
    enabled: canScans,
    refetchInterval: 10_000,
  });
  const storagesQuery = useQuery({
    queryKey: qk.admin.storages,
    queryFn: api.admin.storages,
    enabled: canStorages || canLibraries,
  });
  const librariesQuery = useQuery({
    queryKey: qk.admin.libraries,
    queryFn: api.admin.libraries,
    enabled: canLibraries,
  });
  const settingsQuery = useQuery({
    queryKey: ["admin", "settings"],
    queryFn: api.admin.settings,
    enabled: canLibraries,
  });
  const saveSettings = (change: Partial<ServerSettings>) => {
    const current = settingsQuery.data ?? {
      metadata_lookup: true,
      album_choice: "latest" as const,
      organize_files: true,
      artist_photos: true,
    };
    void api.admin
      .saveSettings({ ...current, ...change })
      .then((saved) => client.setQueryData(["admin", "settings"], saved))
      .catch(() => toast("Could not save the setting", "error"));
  };
  const usersQuery = useQuery({ queryKey: qk.admin.users, queryFn: api.admin.users, enabled: canUsers });
  const auditQuery = useQuery({ queryKey: qk.admin.audit, queryFn: api.auditLog, enabled: canAudit });

  const status = statusQuery.data;
  const stats = statsQuery.data;
  const jobs = jobsQuery.data;
  const storages = storagesQuery.data ?? [];
  const libraries = librariesQuery.data ?? [];
  const users = usersQuery.data ?? [];

  const [scanRuns, setScanRuns] = useState<ScanRunRecord[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"storage" | "library" | "user" | null>(null);
  const [accessLibrary, setAccessLibrary] = useState<Library | null>(null);

  const [storageName, setStorageName] = useState("");
  const [storageKind, setStorageKind] = useState<"local" | "s3">("local");
  const [storageAccess, setStorageAccess] = useState<"rw" | "ro">("rw");
  const [localRoot, setLocalRoot] = useState("/library");
  const [s3Endpoint, setS3Endpoint] = useState("");
  const [s3Region, setS3Region] = useState("us-east-1");
  const [s3Bucket, setS3Bucket] = useState("");
  const [s3AccessKey, setS3AccessKey] = useState("");
  const [s3SecretKey, setS3SecretKey] = useState("");
  const [s3Root, setS3Root] = useState("");

  const [libraryName, setLibraryName] = useState("");
  const [libraryStorage, setLibraryStorage] = useState("");
  const [libraryPrefix, setLibraryPrefix] = useState("");
  const [libraryPublic, setLibraryPublic] = useState(false);

  const [userName, setUserName] = useState("");
  const [userPassword, setUserPassword] = useState("");
  const [userRole, setUserRole] = useState<Role>("listener");

  const fail = (caught: unknown, fallback = "Operation failed") =>
    toast(caught instanceof ApiError ? caught.message : fallback, "error");

  const refresh = (...keys: (readonly string[])[]) =>
    Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));

  useEffect(() => {
    if (!canScans) {
      return;
    }
    const source = new EventSource("/api/v1/admin/scan/events");
    let wasRunning = false;
    source.onmessage = (event) => {
      try {
        const runs = JSON.parse(event.data) as ScanRunRecord[];
        setScanRuns(runs);
        const running = runs.some((run) => run.status === "running");
        if (wasRunning && !running) {
          void client.invalidateQueries({ queryKey: qk.admin.stats });
          void invalidateLibraryData();
        }
        wasRunning = running;
      } catch {
        return;
      }
    };
    return () => source.close();
  }, [canScans, client]);

  const run = async (action: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await action();
      if (done) toast(done);
      return true;
    } catch (caught) {
      fail(caught);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const scan = () =>
    run(async () => {
      await api.admin.scan();
      toast(status?.worker ? "Scan queued" : "The scan will start when the worker is available");
      await refresh(qk.admin.jobs);
    });

  const createStorage = async (event: FormEvent) => {
    event.preventDefault();
    const config =
      storageKind === "local"
        ? { root: localRoot }
        : {
            endpoint: s3Endpoint,
            region: s3Region,
            bucket: s3Bucket,
            access_key_id: s3AccessKey,
            secret_access_key: s3SecretKey,
            root: s3Root,
            virtual_host_style: false,
            presign_seconds: 3600,
          };
    const ok = await run(
      () => api.admin.createStorage({ name: storageName, kind: storageKind, access: storageAccess, config }),
      "Storage added",
    );
    if (ok) {
      setStorageName("");
      setS3SecretKey("");
      setDialog(null);
      await refresh(qk.admin.storages);
    }
  };

  const createLibrary = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await run(
      () =>
        api.admin.createLibrary({
          name: libraryName,
          storage_id: libraryStorage,
          root_prefix: libraryPrefix,
          access: { everyone: libraryPublic, roles: [], users: [] },
        }),
      "Library created",
    );
    if (ok) {
      setLibraryName("");
      setLibraryPrefix("");
      setLibraryPublic(false);
      setDialog(null);
      await Promise.all([refresh(qk.admin.libraries, qk.admin.stats, qk.libraries), invalidateLibraryData()]);
    }
  };

  const createUser = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await run(
      () => api.admin.createUser({ username: userName, password: userPassword, role: userRole }),
      "User created",
    );
    if (ok) {
      setUserName("");
      setUserPassword("");
      setUserRole("listener");
      setDialog(null);
      await refresh(qk.admin.users, qk.admin.stats, qk.admin.audit);
    }
  };

  const retryJob = (job: FailedJob) =>
    run(async () => {
      await api.admin.retryJob(job.seq);
      await refresh(qk.admin.jobs);
    }, "Job resubmitted");

  const setActive = async (target: AdminUser, isActive: boolean) => {
    client.setQueryData<AdminUser[]>(qk.admin.users, (current) =>
      current?.map((item) => (item.id === target.id ? { ...item, is_active: isActive } : item)),
    );
    try {
      await api.admin.updateUser(target.id, { is_active: isActive });
    } catch (caught) {
      fail(caught);
    } finally {
      await refresh(qk.admin.users, qk.admin.audit);
    }
  };

  const remove = async (
    title: string,
    description: string,
    action: () => Promise<unknown>,
    keys: (readonly string[])[],
  ) => {
    if (!(await confirm({ title, description, confirmLabel: "Delete", destructive: true }))) {
      return;
    }
    if (await run(action, "Deleted")) {
      await refresh(...keys, qk.admin.stats, qk.admin.audit);
    }
  };

  const deleteUser = (target: AdminUser) =>
    remove(
      `Delete user ${target.username}?`,
      "Their playlists, favorites and sessions will be deleted.",
      () => api.admin.deleteUser(target.id),
      [qk.admin.users],
    );

  const deleteStorage = (storage: Storage) =>
    remove(
      `Delete storage ${storage.name}?`,
      "Files in the storage itself are not deleted.",
      () => api.admin.deleteStorage(storage.id),
      [qk.admin.storages],
    );

  const deleteLibrary = async (library: Library) => {
    await remove(
      `Delete library ${library.name}?`,
      "Tracks will disappear from the catalog; files on disk will remain.",
      () => api.admin.deleteLibrary(library.id),
      [qk.admin.libraries, qk.libraries],
    );
    await invalidateLibraryData();
  };

  const tabs = [
    { value: "overview", label: "Overview" },
    ...(canLibraries ? [{ value: "libraries", label: "Libraries", count: librariesQuery.data?.length }] : []),
    ...(canStorages ? [{ value: "storages", label: "Storage", count: storagesQuery.data?.length }] : []),
    ...(canUsers ? [{ value: "users", label: "Users", count: usersQuery.data?.length }] : []),
    ...(canScans ? [{ value: "jobs", label: "Jobs", count: jobs?.failed.length || undefined }] : []),
    ...(canAudit ? [{ value: "audit", label: "Audit log" }] : []),
  ];
  const requested = params.get("tab") ?? "overview";
  const tab = tabs.some((item) => item.value === requested) ? requested : "overview";

  const queueCards: { name: string; pending?: number; in_progress?: number }[] = jobs?.queues ?? [
    { name: "worker" },
    { name: "transcoder" },
  ];
  const pending = (jobs?.queues ?? []).reduce((sum, item) => sum + item.pending + item.in_progress, 0);
  const storageLabel = (id: string) => storages.find((storage) => storage.id === id)?.name ?? "storage";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Management"
        description="Libraries, storage, users and background jobs."
        actions={
          <>
            {canRoles && (
              <Button asChild variant="outline" size="sm">
                <Link to="/admin/roles">
                  <ShieldCheck />
                  Roles
                </Link>
              </Button>
            )}
            {canEditAny && (
              <Button asChild variant="outline" size="sm">
                <Link to="/admin/tags">
                  <Tags />
                  Tag editor
                </Link>
              </Button>
            )}
          </>
        }
      />

      <Tabs items={tabs} value={tab} onChange={(next) => setParams({ tab: next }, { replace: true })} />

      <div key={tab} className="animate-fade-in space-y-6">
        {tab === "overview" && (
          <>
            {canScans && (
              <div className="grid grid-cols-2 gap-2.5 md:gap-3 lg:grid-cols-4">
                <StatTile label="Tracks" value={stats?.tracks ?? 0} loading={statsQuery.isPending} />
                <StatTile label="Albums" value={stats?.albums ?? 0} loading={statsQuery.isPending} />
                <StatTile label="Artists" value={stats?.artists ?? 0} loading={statsQuery.isPending} />
                <StatTile
                  label="Media size"
                  value={formatBytes(stats?.media_bytes ?? 0)}
                  loading={statsQuery.isPending}
                />
              </div>
            )}

            {canLibraries && (
              <SettingsGroup
                title="Tags"
                footer="On upload and via the Find tags button, the server looks up the track in MusicBrainz by artist and title and fills in empty fields: album, year, track number, cover. An album that is not in MusicBrainz is left unchanged. Only the artist and track title are sent to MusicBrainz."
              >
                <SettingsRow
                  icon={Sparkles}
                  label="Look up tags in MusicBrainz"
                  hint={settingsQuery.data?.metadata_lookup === false ? "Off" : "On"}
                  trailing={
                    settingsQuery.isPending ? (
                      <Skeleton className="h-[26px] w-[44px] rounded-full" />
                    ) : (
                      <Switch
                        label="Look up tags in MusicBrainz"
                        checked={settingsQuery.data?.metadata_lookup ?? true}
                        onChange={(checked) => saveSettings({ metadata_lookup: checked })}
                      />
                    )
                  }
                />
                <SettingsRow
                  icon={Disc3}
                  label="If a track appears on several albums"
                  hint={
                    settingsQuery.data?.album_choice === "keep"
                      ? "The album from the file tags is kept"
                      : "The track moves to the most recent album, such as a deluxe edition"
                  }
                  trailing={
                    <select
                      aria-label="If a track appears on several albums"
                      value={settingsQuery.data?.album_choice ?? "latest"}
                      disabled={settingsQuery.isPending || settingsQuery.data?.metadata_lookup === false}
                      onChange={(event) =>
                        saveSettings({ album_choice: event.target.value === "keep" ? "keep" : "latest" })
                      }
                      className="mc-field h-9 w-auto py-0"
                    >
                      <option value="latest">Latest album</option>
                      <option value="keep">Keep as is</option>
                    </select>
                  }
                />
                <SettingsRow
                  icon={FolderTree}
                  label="Organize files into folders"
                  hint="After a tag edit, the file moves to the “Album artist/Year - Album” folder, as on upload"
                  trailing={
                    settingsQuery.isPending ? (
                      <Skeleton className="h-[26px] w-[44px] rounded-full" />
                    ) : (
                      <Switch
                        label="Organize files into folders"
                        checked={settingsQuery.data?.organize_files ?? true}
                        onChange={(checked) => saveSettings({ organize_files: checked })}
                      />
                    )
                  }
                />
                <SettingsRow
                  icon={UserRound}
                  label="Look up artist photos"
                  hint="For artists without a photo: Deezer first, then Wikimedia. Only the artist name is sent; a manually set photo is never replaced"
                  trailing={
                    settingsQuery.isPending ? (
                      <Skeleton className="h-[26px] w-[44px] rounded-full" />
                    ) : (
                      <Switch
                        label="Look up artist photos"
                        checked={settingsQuery.data?.artist_photos ?? true}
                        onChange={(checked) => saveSettings({ artist_photos: checked })}
                      />
                    )
                  }
                />
              </SettingsGroup>
            )}

            <SettingsGroup title="Services">
              <SettingsRow
                icon={Server}
                label="API"
                hint="Catalog, streaming, Subsonic"
                trailing={
                  <Badge tone={statusQuery.isError ? "danger" : "success"} dot>
                    {statusQuery.isError ? "Not responding" : "Running"}
                  </Badge>
                }
              />
              {(
                [
                  ["worker", "Worker", "Scans, import, tag writeback", Cpu],
                  ["transcoder", "Transcoder", "Track versions in other qualities", Waves],
                ] as const
              ).map(([key, label, hint, icon]) => (
                <SettingsRow
                  key={key}
                  icon={icon}
                  label={label}
                  hint={hint}
                  trailing={
                    statusQuery.isPending ? (
                      <Skeleton className="h-[22px] w-20 rounded-full" />
                    ) : (
                      <Badge tone={status?.[key] ? "success" : "danger"} dot>
                        {status?.[key] ? "Running" : "Not responding"}
                      </Badge>
                    )
                  }
                />
              ))}
              {canScans && (
                <SettingsRow
                  icon={ListChecks}
                  label="Job queue"
                  hint={jobs && jobs.failed.length > 0 ? `${jobs.failed.length} failed` : "No errors"}
                  value={jobsQuery.isPending ? undefined : pending > 0 ? `${pending} in progress` : "Empty"}
                  chevron
                  onClick={() => setParams({ tab: "jobs" }, { replace: true })}
                />
              )}
            </SettingsGroup>

            {canScans && (
              <SettingsGroup
                title="Scan"
                action={
                  <Button size="sm" onClick={() => void scan()} disabled={busy}>
                    <RefreshCw className={cn(busy && "animate-spin")} />
                    Start scan
                  </Button>
                }
                footer="A full scan goes through all libraries. New and changed files are picked up without it."
              >
                {scanRuns === null && <RowsSkeleton rows={2} />}
                {scanRuns?.length === 0 && <EmptyRow>No scans yet.</EmptyRow>}
                {scanRuns?.slice(0, 8).map((scanRun) => {
                  const state = scanStatus(scanRun.status);
                  const counters = scanRun.counters;
                  return (
                    <SettingsRow
                      key={scanRun.id}
                      icon={ScanLine}
                      label={scanRun.library_name}
                      hint={[
                        scanModeLabels[scanRun.mode] ?? scanRun.mode,
                        `${counters.files_seen ?? 0} files`,
                        `+${counters.added ?? 0}`,
                        counters.errors ? `${counters.errors} errors` : null,
                        formatRelative(scanRun.started_at),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      trailing={
                        <Badge tone={state.tone} dot pulse={state.pulse}>
                          {state.label}
                        </Badge>
                      }
                    />
                  );
                })}
              </SettingsGroup>
            )}
          </>
        )}

        {tab === "jobs" && canScans && (
          <>
            <div className="grid grid-cols-2 gap-2.5 md:gap-3">
              {queueCards.map((item) => (
                <div key={item.name} className="mc-surface px-4 py-3.5">
                  <p className="truncate text-xs text-muted-foreground">{queueLabels[item.name] ?? item.name}</p>
                  {item.pending !== undefined ? (
                    <p className="mt-1 flex items-baseline gap-1.5">
                      <span className="text-2xl font-semibold tabular-nums tracking-tight">{item.pending}</span>
                      <span className="text-sm text-muted-foreground">queued</span>
                    </p>
                  ) : (
                    <Skeleton className="mt-2 h-6 w-20" />
                  )}
                  {item.in_progress !== undefined && item.in_progress > 0 && (
                    <Badge tone="info" dot pulse className="mt-2">
                      {item.in_progress} in progress
                    </Badge>
                  )}
                </div>
              ))}
            </div>

            <SettingsGroup
              title="Failures"
              action={
                <Button variant="ghost" size="sm" onClick={() => void refresh(qk.admin.jobs)}>
                  <RefreshCw className={cn(jobsQuery.isFetching && "animate-spin")} />
                  Refresh
                </Button>
              }
              footer="A job lands here after three failed attempts. Entries are kept for 30 days."
            >
              {jobsQuery.isPending && <RowsSkeleton rows={2} />}
              {jobs?.failed.length === 0 && <EmptyRow>No failed jobs.</EmptyRow>}
              {jobs?.failed.map((job) => (
                <div key={job.seq} className="flex min-h-[52px] items-center gap-3 px-4 py-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
                    <AlertTriangle className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-[15px]">
                      <span className="truncate">{jobKindLabels[job.kind] ?? job.kind}</span>
                      <Badge>attempts {job.attempts}</Badge>
                    </p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground" title={job.error}>
                      {formatDateTime(job.failed_at * 1000)} · {job.error}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => void retryJob(job)} disabled={busy}>
                    <RotateCcw />
                    Retry
                  </Button>
                </div>
              ))}
            </SettingsGroup>
          </>
        )}

        {tab === "libraries" && canLibraries && (
          <SettingsGroup
            title="Libraries"
            action={<AddButton onClick={() => setDialog("library")}>Library</AddButton>}
            footer="A library is a folder in storage. Access is granted to roles and individual people."
          >
            {librariesQuery.isPending && <RowsSkeleton />}
            {librariesQuery.isSuccess && libraries.length === 0 && <EmptyRow>No libraries yet.</EmptyRow>}
            {libraries.map((library) => (
              <SettingsRow
                key={library.id}
                icon={LibraryIcon}
                label={library.name}
                hint={`${storageLabel(library.storage_id)}${library.root_prefix ? ` · ${library.root_prefix}` : ""}`}
                trailing={
                  <div className="flex shrink-0 items-center gap-1.5">
                    {library.is_import_target && (
                      <Badge tone="info" className="hidden sm:inline-flex">
                        Uploads
                      </Badge>
                    )}
                    <Button variant="outline" size="sm" onClick={() => setAccessLibrary(library)}>
                      Access
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => void deleteLibrary(library)}
                      aria-label={`Delete library ${library.name}`}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                }
              />
            ))}
          </SettingsGroup>
        )}

        {tab === "storages" && canStorages && (
          <SettingsGroup
            title="Storage"
            action={<AddButton onClick={() => setDialog("storage")}>Storage</AddButton>}
            footer="Storage is a server disk or an S3-compatible bucket that holds the files."
          >
            {storagesQuery.isPending && <RowsSkeleton />}
            {storagesQuery.isSuccess && storages.length === 0 && <EmptyRow>No storage yet.</EmptyRow>}
            {storages.map((storage) => (
              <SettingsRow
                key={storage.id}
                icon={storage.kind === "s3" ? Database : HardDrive}
                label={storage.name}
                hint={String(storage.config.root || storage.config.bucket || "—")}
                trailing={
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge className="uppercase">{storage.kind}</Badge>
                    <Badge tone={storage.access === "ro" ? "warning" : "neutral"}>
                      {storage.access === "ro" ? "Read-only" : "Read and write"}
                    </Badge>
                    {storage.status !== "active" && <Badge tone="danger">{storage.status}</Badge>}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => void deleteStorage(storage)}
                      aria-label={`Delete storage ${storage.name}`}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                }
              />
            ))}
          </SettingsGroup>
        )}

        {tab === "users" && canUsers && (
          <SettingsGroup
            title="Users"
            action={<AddButton onClick={() => setDialog("user")}>User</AddButton>}
            footer={
              canRoles ? (
                <>
                  Permissions are set through{" "}
                  <Link to="/admin/roles" className="underline underline-offset-2">
                    roles
                  </Link>
                  . A disabled user cannot sign in; their data is kept.
                </>
              ) : (
                "A disabled user cannot sign in; their data is kept."
              )
            }
          >
            {usersQuery.isPending && <RowsSkeleton />}
            {users.map((item) => (
              <SettingsRow
                key={item.id}
                leading={
                  <span
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-foreground/[0.08] text-sm font-semibold",
                      !item.is_active && "opacity-50",
                    )}
                  >
                    {item.username.slice(0, 1).toUpperCase()}
                  </span>
                }
                label={
                  <span className={cn(!item.is_active && "text-muted-foreground")}>
                    {item.username}
                    {item.id === user?.id && <span className="ml-1.5 text-xs text-muted-foreground">you</span>}
                  </span>
                }
                hint={
                  <span className="flex flex-wrap gap-1 pt-0.5">
                    {item.roles.length === 0 ? (
                      <span>no roles</span>
                    ) : (
                      item.roles.map((role) => <RoleBadge key={role.id} name={role.name} color={role.color} />)
                    )}
                  </span>
                }
                trailing={
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Switch
                      checked={item.is_active}
                      disabled={item.id === user?.id}
                      onChange={(checked) => void setActive(item, checked)}
                      label={item.is_active ? `Disable ${item.username}` : `Enable ${item.username}`}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={item.id === user?.id}
                      onClick={() => void deleteUser(item)}
                      aria-label={`Delete user ${item.username}`}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                }
              />
            ))}
          </SettingsGroup>
        )}

        {tab === "audit" && canAudit && (
          <AuditList entries={auditQuery.data ?? []} loading={auditQuery.isPending} />
        )}
      </div>

      <Dialog
        open={dialog === "storage"}
        onClose={() => setDialog(null)}
        title="New storage"
        description="Where the music files live."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" form="storage-form" disabled={busy || !storageName.trim()}>
              Add
            </Button>
          </>
        }
      >
        <form id="storage-form" onSubmit={(event) => void createStorage(event)} className="space-y-4">
          <Field label="Name">
            <Input
              value={storageName}
              onChange={(event) => setStorageName(event.target.value)}
              placeholder="For example, nas"
              required
              autoFocus
            />
          </Field>
          <Segmented
            value={storageKind}
            onChange={setStorageKind}
            items={[
              { value: "local", label: "Server disk", icon: HardDrive },
              { value: "s3", label: "S3", icon: Database },
            ]}
          />
          {storageKind === "local" ? (
            <Field label="Path" hint="Path inside the container; by default the library is mounted at /library.">
              <Input
                value={localRoot}
                onChange={(event) => setLocalRoot(event.target.value)}
                className="font-mono"
                required
              />
            </Field>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Endpoint">
                <Input
                  value={s3Endpoint}
                  onChange={(event) => setS3Endpoint(event.target.value)}
                  placeholder="https://s3.example.com"
                  required
                />
              </Field>
              <Field label="Region">
                <Input value={s3Region} onChange={(event) => setS3Region(event.target.value)} />
              </Field>
              <Field label="Bucket">
                <Input value={s3Bucket} onChange={(event) => setS3Bucket(event.target.value)} required />
              </Field>
              <Field label="Prefix">
                <Input
                  value={s3Root}
                  onChange={(event) => setS3Root(event.target.value)}
                  placeholder="music/"
                />
              </Field>
              <Field label="Access key">
                <Input
                  value={s3AccessKey}
                  onChange={(event) => setS3AccessKey(event.target.value)}
                  autoComplete="off"
                  required
                />
              </Field>
              <Field label="Secret key">
                <Input
                  type="password"
                  value={s3SecretKey}
                  onChange={(event) => setS3SecretKey(event.target.value)}
                  autoComplete="new-password"
                  required
                />
              </Field>
            </div>
          )}
          <Segmented
            value={storageAccess}
            onChange={setStorageAccess}
            items={[
              { value: "rw", label: "Read and write" },
              { value: "ro", label: "Read-only" },
            ]}
          />
        </form>
      </Dialog>

      <Dialog
        open={dialog === "library"}
        onClose={() => setDialog(null)}
        title="New library"
        description="A folder in storage that the server scans."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="library-form"
              disabled={busy || !libraryName.trim() || !libraryStorage}
            >
              Create
            </Button>
          </>
        }
      >
        <form id="library-form" onSubmit={(event) => void createLibrary(event)} className="space-y-4">
          <Field label="Name">
            <Input
              value={libraryName}
              onChange={(event) => setLibraryName(event.target.value)}
              placeholder="For example, My music"
              required
              autoFocus
            />
          </Field>
          <Field label="Storage">
            <Select value={libraryStorage} onChange={(event) => setLibraryStorage(event.target.value)} required>
              <option value="">Choose storage</option>
              {storages.map((storage) => (
                <option key={storage.id} value={storage.id}>
                  {storage.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Folder" hint="Path inside the storage. Leave empty for the whole storage.">
            <Input
              value={libraryPrefix}
              onChange={(event) => setLibraryPrefix(event.target.value)}
              placeholder="albums/"
              className="font-mono"
            />
          </Field>
          <div className="flex items-center justify-between gap-4 rounded-xl bg-foreground/[0.05] px-4 py-3">
            <div>
              <p className="text-sm font-medium">Available to everyone</p>
              <p className="text-xs text-muted-foreground">Any user on the server can listen.</p>
            </div>
            <Switch checked={libraryPublic} onChange={setLibraryPublic} label="Library available to everyone" />
          </div>
        </form>
      </Dialog>

      <Dialog
        open={dialog === "user"}
        onClose={() => setDialog(null)}
        title="New user"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="user-form"
              disabled={busy || !userName.trim() || userPassword.length < 12}
            >
              Create
            </Button>
          </>
        }
      >
        <form id="user-form" onSubmit={(event) => void createUser(event)} className="space-y-4">
          <Field label="Username">
            <Input
              value={userName}
              onChange={(event) => setUserName(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              required
              autoFocus
            />
          </Field>
          <Field label="Password" hint="At least 12 characters.">
            <Input
              type="password"
              value={userPassword}
              onChange={(event) => setUserPassword(event.target.value)}
              autoComplete="new-password"
              minLength={12}
              required
            />
          </Field>
          <Field label="Role">
            <Select value={userRole} onChange={(event) => setUserRole(event.target.value as Role)}>
              {(Object.keys(roleLabels) as Role[]).map((role) => (
                <option key={role} value={role}>
                  {roleLabels[role]}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </Dialog>

      <LibraryAccessDialog
        library={accessLibrary}
        open={accessLibrary !== null}
        onClose={() => setAccessLibrary(null)}
      />

      {!canScans && !canLibraries && !canStorages && !canUsers && !canAudit && (
        <SettingsGroup>
          <SettingsRow icon={FolderTree} label="No sections available" hint="Ask an administrator to grant you permissions." />
        </SettingsGroup>
      )}
    </div>
  );
}
