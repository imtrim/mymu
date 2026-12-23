import { useEffect, useState } from "react";
import { Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react";

import {
  api,
  ApiError,
  type Library,
  type PermissionOverwrite,
} from "@/api";
import { useAuth } from "@/auth";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Dialog } from "@/components/ui/dialog";
import { P } from "@/permissions";
import { invalidateLibraryData } from "@/queries";
import { useToast } from "@/toast";

type AvailableRole = { id: string; name: string; color: number | null; is_everyone: boolean };
type AvailableUser = { id: string; username: string };

const levels = [
  { key: "deny", label: "Deny", allow: 0, deny: P.LIBRARY_VIEW },
  { key: "view", label: "Listen", allow: P.LIBRARY_VIEW, deny: 0 },
  { key: "download", label: "Download", allow: P.LIBRARY_VIEW | P.LIBRARY_DOWNLOAD, deny: 0 },
  {
    key: "upload",
    label: "Upload",
    allow: P.LIBRARY_VIEW | P.LIBRARY_DOWNLOAD | P.LIBRARY_UPLOAD,
    deny: 0,
  },
  {
    key: "edit",
    label: "Edit",
    allow: P.LIBRARY_VIEW | P.LIBRARY_DOWNLOAD | P.LIBRARY_UPLOAD | P.LIBRARY_EDIT_TAGS,
    deny: 0,
  },
  {
    key: "full",
    label: "Full access",
    allow:
      P.LIBRARY_VIEW |
      P.LIBRARY_DOWNLOAD |
      P.LIBRARY_UPLOAD |
      P.LIBRARY_EDIT_TAGS |
      P.LIBRARY_DELETE_FILES,
    deny: 0,
  },
];

function levelLabel(allow: number, deny: number) {
  if ((deny & P.LIBRARY_VIEW) !== 0) return "Denied";
  if ((allow & P.LIBRARY_DELETE_FILES) !== 0) return "Full access";
  if ((allow & P.LIBRARY_EDIT_TAGS) !== 0) return "Edit";
  if ((allow & P.LIBRARY_UPLOAD) !== 0) return "Upload";
  if ((allow & P.LIBRARY_DOWNLOAD) !== 0) return "Download";
  if ((allow & P.LIBRARY_VIEW) !== 0) return "Listen";
  return "No access";
}

export function LibraryAccessDialog({
  library,
  open,
  onClose,
}: {
  library: Library | null;
  open: boolean;
  onClose: () => void;
}) {
  const { refresh } = useAuth();
  const accessChanged = () => {
    void refresh().then(() => invalidateLibraryData());
  };
  const { toast } = useToast();
  const [overwrites, setOverwrites] = useState<PermissionOverwrite[]>([]);
  const [roles, setRoles] = useState<AvailableRole[]>([]);
  const [users, setUsers] = useState<AvailableUser[]>([]);
  const [targetType, setTargetType] = useState<"role" | "user">("role");
  const [targetId, setTargetId] = useState("");
  const [level, setLevel] = useState("view");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (!library) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [loadedOverwrites, loadedRoles, loadedUsers] = await Promise.all([
        api.libraryPermissions(library.id),
        api.availableRoles(),
        api.availableUsers(),
      ]);
      setOverwrites(loadedOverwrites);
      setRoles(loadedRoles);
      setUsers(loadedUsers);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not load access");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void load();
    }
  }, [open, library?.id]);

  const everyoneRole = roles.find((role) => role.is_everyone);
  const everyoneOverwrite = overwrites.find(
    (item) => item.target_type === "role" && item.target_id === everyoneRole?.id,
  );
  const isPublic = Boolean(everyoneOverwrite && (everyoneOverwrite.allow & P.LIBRARY_VIEW));
  const customOverwrites = overwrites.filter(
    (item) => !(item.target_type === "role" && item.target_id === everyoneRole?.id),
  );

  const targetOptions =
    targetType === "role"
      ? roles.filter((role) => !role.is_everyone).map((role) => ({ id: role.id, label: role.name }))
      : users.map((user) => ({ id: user.id, label: user.username }));

  const targetName = (overwrite: PermissionOverwrite) => {
    if (overwrite.target_type === "role") {
      return roles.find((role) => role.id === overwrite.target_id)?.name ?? "Role";
    }
    return users.find((user) => user.id === overwrite.target_id)?.username ?? "User";
  };

  const togglePublic = async () => {
    if (!library || !everyoneRole) return;
    setBusy(true);
    setError(null);
    try {
      if (isPublic) {
        await api.deleteLibraryPermission(library.id, "role", everyoneRole.id);
      } else {
        await api.setLibraryPermission(library.id, "role", everyoneRole.id, {
          allow: P.LIBRARY_VIEW | P.LIBRARY_DOWNLOAD,
          deny: 0,
        });
      }
      await load();
      accessChanged();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not change access");
    } finally {
      setBusy(false);
    }
  };

  const addAccess = async () => {
    if (!library || !targetId) return;
    const preset = levels.find((item) => item.key === level) ?? levels[0];
    setBusy(true);
    setError(null);
    try {
      await api.setLibraryPermission(library.id, targetType, targetId, {
        allow: preset.allow,
        deny: preset.deny,
      });
      setTargetId("");
      await load();
      accessChanged();
      toast("Access updated");
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not grant access");
    } finally {
      setBusy(false);
    }
  };

  const removeAccess = async (overwrite: PermissionOverwrite) => {
    if (!library) return;
    setBusy(true);
    try {
      await api.deleteLibraryPermission(
        library.id,
        overwrite.target_type,
        overwrite.target_id,
      );
      await load();
      accessChanged();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not remove access");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={library ? `Access: ${library.name}` : "Library access"}
      description="Who can see and listen to this library. Administrators see everything."
      size="lg"
    >
      {loading ? (
        <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          Loading…
        </div>
      ) : (
        <div className="space-y-5">
          {error && <p className="text-sm text-destructive">{error}</p>}

          <div className="flex items-center justify-between gap-4 rounded-md bg-secondary/40 px-4 py-3">
            <div>
              <p className="text-sm font-medium">Available to everyone</p>
              <p className="text-xs text-muted-foreground">
                The @everyone role can view and download.
              </p>
            </div>
            <Switch
              checked={isPublic}
              onChange={() => void togglePublic()}
              disabled={busy || !everyoneRole}
              label="Library available to everyone"
            />
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold">Individual access</h3>
            {customOverwrites.length === 0 ? (
              <p className="text-sm text-muted-foreground">Not granted to anyone yet.</p>
            ) : (
              <div className="divide-y divide-border/40 rounded-md bg-card/40 px-2">
                {customOverwrites.map((overwrite) => (
                  <div
                    key={`${overwrite.target_type}-${overwrite.target_id}`}
                    className="flex items-center gap-3 py-2"
                  >
                    <ShieldCheck className="h-4 w-4 text-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{targetName(overwrite)}</p>
                      <p className="text-xs text-muted-foreground">
                        {overwrite.target_type === "role" ? "Role" : "User"} ·{" "}
                        {levelLabel(overwrite.allow, overwrite.deny)}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      onClick={() => void removeAccess(overwrite)}
                      disabled={busy}
                      aria-label="Remove access"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[7rem_1fr_1fr_auto]">
            <select
              value={targetType}
              onChange={(event) => {
                setTargetType(event.target.value as "role" | "user");
                setTargetId("");
              }}
              className="mc-select"
            >
              <option value="role">Role</option>
              <option value="user">User</option>
            </select>
            <select
              value={targetId}
              onChange={(event) => setTargetId(event.target.value)}
              className="mc-select"
            >
              <option value="">Choose…</option>
              {targetOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <select
              value={level}
              onChange={(event) => setLevel(event.target.value)}
              className="mc-select"
            >
              {levels.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </select>
            <Button onClick={() => void addAccess()} disabled={busy || !targetId}>
              <Plus className="mr-2 h-4 w-4" />
              Grant
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
