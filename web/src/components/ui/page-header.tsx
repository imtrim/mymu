import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { useAuth } from "@/auth";
import { usePageTitle } from "@/pageChrome";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  const { user } = useAuth();
  usePageTitle(typeof title === "string" ? title : null);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <h1 className="mc-large-title min-w-0 flex-1 wrap-break-word">{title}</h1>
        {actions && <div className="hidden flex-wrap items-center gap-2 md:flex">{actions}</div>}
        <Link
          to="/profile"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold md:hidden"
          aria-label="Profile"
        >
          {user?.username.slice(0, 1).toUpperCase()}
        </Link>
      </div>
      {description && <p className="hidden text-sm text-muted-foreground md:block">{description}</p>}
      {actions && (
        <div className="no-scrollbar -mx-4 flex items-center gap-2 overflow-x-auto px-4 md:hidden">
          {actions}
        </div>
      )}
    </div>
  );
}
