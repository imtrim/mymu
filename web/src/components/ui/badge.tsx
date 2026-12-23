import type { CSSProperties, ReactNode } from "react";

import { cn } from "@/lib/utils";

type Tone = "neutral" | "success" | "warning" | "danger" | "info";

const tones: Record<Tone, string> = {
  neutral: "bg-foreground/[0.07] text-muted-foreground",
  success: "bg-emerald-500/[0.12] text-emerald-700 dark:text-emerald-400",
  warning: "bg-amber-500/[0.14] text-amber-700 dark:text-amber-400",
  danger: "bg-destructive/[0.12] text-destructive",
  info: "bg-sky-500/[0.12] text-sky-700 dark:text-sky-400",
};

const dots: Record<Tone, string> = {
  neutral: "bg-muted-foreground/70",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-destructive",
  info: "bg-sky-500",
};

export function Badge({
  tone = "neutral",
  dot,
  pulse,
  className,
  style,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  pulse?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[11px] font-medium leading-none",
        tones[tone],
        className,
      )}
      style={style}
    >
      {dot && (
        <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
          {pulse && (
            <span
              className={cn(
                "absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 motion-reduce:hidden",
                dots[tone],
              )}
            />
          )}
          <span className={cn("relative inline-flex h-1.5 w-1.5 rounded-full", dots[tone])} />
        </span>
      )}
      {children}
    </span>
  );
}

export function roleColor(color: number | null) {
  return color === null ? undefined : `#${color.toString(16).padStart(6, "0")}`;
}

export function RoleBadge({ name, color }: { name: string; color: number | null }) {
  const value = roleColor(color);
  return (
    <Badge
      className={value ? undefined : "text-foreground/80"}
      style={value ? { color: value, backgroundColor: `${value}1f` } : undefined}
    >
      {name}
    </Badge>
  );
}
