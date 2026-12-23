import type { LucideIcon } from "lucide-react";
import { NavLink } from "react-router-dom";

import { cn } from "@/lib/utils";

export function NavItem({
  to,
  label,
  icon: Icon,
  end,
  collapsed,
  compact,
}: {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  collapsed?: boolean;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <NavLink
        to={to}
        end={end}
        className={({ isActive }) =>
          cn(
            "flex flex-col items-center gap-0.5 rounded-md py-1.5 text-[10px] font-medium transition-colors",
            isActive ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
          )
        }
      >
        <Icon className="h-5 w-5" />
        {label}
      </NavLink>
    );
  }

  return (
    <NavLink
      to={to}
      end={end}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        cn(
          "group relative flex items-center gap-3 rounded-xl px-3 py-2 text-[14px] transition-all duration-200 active:scale-[0.98]",
          isActive
            ? "bg-foreground/[0.08] font-semibold text-foreground"
            : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
          collapsed && "justify-center px-0",
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon className="h-[19px] w-[19px] shrink-0" strokeWidth={isActive ? 2.4 : 2} />
          {!collapsed && <span className="truncate">{label}</span>}
        </>
      )}
    </NavLink>
  );
}
