import { History } from "lucide-react";

import type { AuditRecord } from "@/api";
import { Badge } from "@/components/ui/badge";
import { SettingsGroup } from "@/components/ui/settings";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime, formatRelative } from "@/lib/format";

const actionLabels: Record<string, string> = {
  "user.create": "User created",
  "user.update": "User updated",
  "user.delete": "User deleted",
  "library.create": "Library created",
  "library.delete": "Library deleted",
  "role.create": "Role created",
  "role.update": "Role updated",
  "role.delete": "Role deleted",
  "role.reorder": "Roles reordered",
  "role.assign": "Role assigned",
  "role.unassign": "Role removed",
  "playlist.update": "Playlist updated",
  "playlist.delete": "Playlist deleted",
  "permissions.library.set": "Library access changed",
  "permissions.library.delete": "Library access reset",
  "permissions.playlist.set": "Playlist access changed",
  "permissions.playlist.delete": "Playlist access reset",
};

const targetLabels: Record<string, string> = {
  user: "user",
  library: "library",
  role: "role",
  playlist: "playlist",
};

function tone(action: string) {
  if (action.endsWith(".delete") || action.endsWith(".unassign")) return "danger" as const;
  if (action.endsWith(".create") || action.endsWith(".assign")) return "success" as const;
  return "neutral" as const;
}

export function AuditList({
  entries,
  loading,
  limit,
  title = "Audit log",
}: {
  entries: AuditRecord[];
  loading?: boolean;
  limit?: number;
  title?: string;
}) {
  const visible = limit ? entries.slice(0, limit) : entries;
  return (
    <SettingsGroup title={title}>
      {loading &&
        Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="flex min-h-[52px] items-center gap-3 px-4 py-2.5" aria-hidden="true">
            <Skeleton className="h-8 w-8 rounded-lg" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-2/5" />
              <Skeleton className="h-3 w-1/4" />
            </div>
          </div>
        ))}
      {!loading && visible.length === 0 && (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">No entries yet.</p>
      )}
      {!loading &&
        visible.map((entry) => (
          <div key={entry.id} className="flex min-h-[52px] items-center gap-3 px-4 py-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-foreground/[0.07]">
              <History className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px]">{actionLabels[entry.action] ?? entry.action}</span>
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                {entry.actor ?? "system"} · {targetLabels[entry.target_type] ?? entry.target_type}
              </span>
            </span>
            <Badge tone={tone(entry.action)} className="hidden sm:inline-flex">
              {entry.action.split(".").pop()}
            </Badge>
            <time
              dateTime={entry.created_at}
              title={formatDateTime(entry.created_at)}
              className="w-24 shrink-0 text-right text-xs tabular-nums text-muted-foreground"
            >
              {formatRelative(entry.created_at)}
            </time>
          </div>
        ))}
    </SettingsGroup>
  );
}
