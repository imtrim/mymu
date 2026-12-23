import type { ComponentType, ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

export function SettingsGroup({
  title,
  footer,
  action,
  children,
  className,
}: {
  title?: ReactNode;
  footer?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("space-y-2", className)}>
      {(title || action) && (
        <div className="flex items-end justify-between gap-3 px-1">
          {title && (
            <h2 className="text-[13px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              {title}
            </h2>
          )}
          {action}
        </div>
      )}
      <div className="mc-surface divide-y divide-border/70 overflow-hidden">{children}</div>
      {footer && <p className="px-1 text-xs leading-relaxed text-muted-foreground">{footer}</p>}
    </section>
  );
}

type RowProps = {
  icon?: ComponentType<{ className?: string }>;
  leading?: ReactNode;
  label: ReactNode;
  value?: ReactNode;
  hint?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  destructive?: boolean;
  disabled?: boolean;
  chevron?: boolean;
  mono?: boolean;
};

export function SettingsRow({
  icon: Icon,
  leading,
  label,
  value,
  hint,
  trailing,
  onClick,
  destructive,
  disabled,
  chevron,
  mono,
}: RowProps) {
  const content = (
    <>
      {leading}
      {Icon && (
        <span
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-foreground/[0.07]",
            destructive && "bg-destructive/10 text-destructive",
          )}
        >
          <Icon className="h-[17px] w-[17px]" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate text-[15px]", destructive && "text-destructive")}>{label}</span>
        {hint && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{hint}</span>}
      </span>
      {value !== undefined && (
        <span
          className={cn(
            "min-w-0 max-w-[55%] truncate text-right text-sm text-muted-foreground",
            mono && "font-mono text-[13px]",
          )}
        >
          {value}
        </span>
      )}
      {trailing}
      {chevron && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/70" />}
    </>
  );

  const className = "flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left";

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={cn(className, "transition-colors hover:bg-foreground/[0.04] active:bg-foreground/[0.07] disabled:opacity-50")}
      >
        {content}
      </button>
    );
  }

  return <div className={className}>{content}</div>;
}

export function Segmented<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T;
  onChange: (value: T) => void;
  items: { value: T; label: string; icon?: ComponentType<{ className?: string }> }[];
}) {
  const index = Math.max(
    0,
    items.findIndex((item) => item.value === value),
  );
  return (
    <div className="relative grid rounded-xl bg-foreground/[0.07] p-1" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      <span
        aria-hidden="true"
        className="absolute bottom-1 top-1 rounded-lg bg-background shadow-sm transition-[left] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
        style={{ width: `calc((100% - 0.5rem) / ${items.length})`, left: `calc(0.25rem + (100% - 0.5rem) * ${index} / ${items.length})` }}
      />
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            onClick={() => onChange(item.value)}
            aria-pressed={active}
            className={cn(
              "relative z-10 flex h-9 items-center justify-center gap-1.5 rounded-lg text-[13px] font-medium transition-colors",
              active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon && <Icon className="h-4 w-4" />}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
