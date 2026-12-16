import type { ComponentProps, ComponentType, ReactNode } from "react";
import { ChevronLeft, Play, Shuffle } from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { usePageTitle } from "@/pageChrome";
import { cn } from "@/lib/utils";

export function EntityHeader({
  kind,
  title,
  meta,
  artwork,
  onPlay,
  onShuffle,
  playDisabled,
  actions,
  backTo,
  backLabel,
  rounded,
  backdrop,
}: {
  kind: string;
  title: string;
  meta?: ReactNode;
  artwork: ReactNode;
  onPlay?: () => void;
  onShuffle?: () => void;
  playDisabled?: boolean;
  actions?: ReactNode;
  backTo?: string;
  backLabel?: string;
  rounded?: boolean;
  backdrop?: string | null;
}) {
  usePageTitle(title);

  return (
    <div className="relative space-y-5">
      {backdrop && (
        <div
          className="pointer-events-none absolute -inset-x-4 -top-24 h-[28rem] overflow-hidden md:-inset-x-8 md:-top-8 md:h-80"
          aria-hidden="true"
        >
          <img
            src={backdrop}
            alt=""
            className="h-full w-full scale-150 object-cover opacity-60 blur-3xl saturate-150 animate-fade-in"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-background/10 via-background/55 to-background" />
        </div>
      )}
      {backTo && backLabel && (
        <Link
          to={backTo}
          className="hidden items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground md:inline-flex"
        >
          <ChevronLeft className="h-4 w-4" />
          {backLabel}
        </Link>
      )}
      <div className="relative flex flex-col items-center gap-4 text-center md:flex-row md:items-end md:gap-7 md:text-left">
        <div
          className={cn(
            "aspect-square w-[68%] max-w-72 shrink-0 overflow-hidden bg-muted shadow-[0_20px_50px_-16px_rgba(0,0,0,0.55)] md:w-60",
            rounded ? "rounded-full" : "rounded-xl",
          )}
        >
          {artwork}
        </div>
        <div className="w-full min-w-0 flex-1 md:pb-1">
          <p className="hidden text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground md:block">
            {kind}
          </p>
          <h1 className="text-balance text-[22px] font-bold leading-tight tracking-[-0.02em] md:mt-2 md:text-[40px] md:leading-[1.05]">
            {title}
          </h1>
          {meta && (
            <div className="mt-1 text-[15px] text-muted-foreground md:mt-2 md:text-sm">{meta}</div>
          )}
          {(onPlay || actions) && (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2 md:justify-start">
              {onPlay && (
                <Button
                  className="h-12 rounded-full px-7 text-[15px] font-semibold shadow-lg shadow-black/20 transition-transform active:scale-95"
                  onClick={onPlay}
                  disabled={playDisabled}
                >
                  <Play className="fill-current" />
                  Слушать
                </Button>
              )}
              {onShuffle && (
                <EntityAction icon={Shuffle} label="Перемешать" onClick={onShuffle} large />
              )}
              {actions}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function EntityAction({
  icon: Icon,
  label,
  onClick,
  href,
  active,
  danger,
  large,
  ...rest
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  onClick?: () => void;
  href?: string;
  active?: boolean;
  danger?: boolean;
  large?: boolean;
} & Omit<ComponentProps<"button">, "onClick" | "children">) {
  const className = cn(
    "flex items-center justify-center rounded-full bg-foreground/[0.08] text-foreground backdrop-blur-md transition hover:bg-foreground/[0.14] active:scale-90",
    large ? "h-12 w-12" : "h-10 w-10",
    danger && "text-destructive",
  );
  const icon = <Icon className={cn("h-[18px] w-[18px]", active && "fill-current")} />;
  if (href) {
    return (
      <a href={href} download className={className} aria-label={label} title={label}>
        {icon}
      </a>
    );
  }
  return (
    <button {...rest} type="button" onClick={onClick} className={className} aria-label={label} title={label}>
      {icon}
    </button>
  );
}
