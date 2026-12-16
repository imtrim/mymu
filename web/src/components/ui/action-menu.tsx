import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";

import { cn } from "@/lib/utils";

type TriggerProps = {
  ref: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
  "aria-haspopup": "menu";
  "aria-expanded": boolean;
};

type Position = { left: number; top?: number; bottom?: number; maxHeight: number };

export function ActionMenu({
  trigger,
  header,
  children,
  width = 240,
  onClosed,
}: {
  trigger: (props: TriggerProps) => ReactNode;
  header?: ReactNode;
  children: (close: () => void) => ReactNode;
  width?: number;
  onClosed?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<Position | null>(null);
  const [sheet, setSheet] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;

  const close = () => {
    setOpen(false);
    closedRef.current?.();
  };

  const toggle = () => {
    if (open) {
      close();
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }
    if (window.matchMedia("(max-width: 767px)").matches) {
      setSheet(true);
      setPosition({ left: 0, maxHeight: 0 });
      setOpen(true);
      return;
    }
    setSheet(false);
    const margin = 8;
    const left = Math.min(Math.max(margin, rect.right - width), window.innerWidth - width - margin);
    const spaceBelow = window.innerHeight - rect.bottom;
    setPosition(
      spaceBelow < 340
        ? { left, bottom: window.innerHeight - rect.top + 6, maxHeight: Math.max(180, rect.top - 12) }
        : { left, top: rect.bottom + 6, maxHeight: Math.max(180, spaceBelow - 12) },
    );
    setOpen(true);
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!buttonRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
        closedRef.current?.();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        closedRef.current?.();
      }
    };
    const onScroll = (event: Event) => {
      const target = event.target;
      if (menuRef.current && target instanceof Node && menuRef.current.contains(target)) {
        return;
      }
      setOpen(false);
      closedRef.current?.();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    if (!sheet) {
      window.addEventListener("scroll", onScroll, true);
      window.addEventListener("resize", onScroll);
    }
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open, sheet]);

  return (
    <>
      {trigger({ ref: buttonRef, onClick: toggle, "aria-haspopup": "menu", "aria-expanded": open })}
      {open &&
        position &&
        createPortal(
          sheet ? (
            <div className="fixed inset-0 z-[130]">
              <div className="absolute inset-0 bg-black/40 animate-fade-in" aria-hidden="true" />
              <div
                ref={menuRef}
                role="menu"
                className="absolute inset-x-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] max-h-[78dvh] overflow-y-auto rounded-[28px] border border-foreground/10 bg-popover/95 p-2 text-[15px] shadow-2xl backdrop-blur-2xl animate-slide-up"
              >
                {header && <div className="mb-1 border-b border-border/60 px-2 pb-3 pt-1">{header}</div>}
                {children(close)}
              </div>
            </div>
          ) : (
            <div
              ref={menuRef}
              role="menu"
              style={{
                position: "fixed",
                left: position.left,
                top: position.top,
                bottom: position.bottom,
                width,
                maxHeight: position.maxHeight,
                overflowY: "auto",
                zIndex: 130,
              }}
              className={cn(
                "rounded-xl border border-border bg-popover p-1 text-sm shadow-xl animate-scale-in",
                position.bottom !== undefined ? "origin-bottom-right" : "origin-top-right",
              )}
            >
              {children(close)}
            </div>
          ),
          document.body,
        )}
    </>
  );
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-border" />;
}

export function MenuItem({
  icon: Icon,
  children,
  onClick,
  destructive,
}: {
  icon: ComponentType<{ className?: string }>;
  children: ReactNode;
  onClick: () => void;
  destructive?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-muted md:gap-2 md:rounded-md md:px-2.5 md:py-2",
        destructive && "text-destructive hover:bg-destructive/10",
      )}
    >
      <Icon className="h-4 w-4" />
      {children}
    </button>
  );
}

export function MenuLink({
  to,
  icon: Icon,
  children,
  onClick,
}: {
  to: string;
  icon: ComponentType<{ className?: string }>;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <Link
      to={to}
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-muted md:gap-2 md:rounded-md md:px-2.5 md:py-2"
    >
      <Icon className="h-4 w-4 text-muted-foreground" />
      {children}
    </Link>
  );
}

export function MenuAnchor({
  href,
  icon: Icon,
  children,
  onClick,
}: {
  href: string;
  icon: ComponentType<{ className?: string }>;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <a
      href={href}
      download
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-muted md:gap-2 md:rounded-md md:px-2.5 md:py-2"
    >
      <Icon className="h-4 w-4 text-muted-foreground" />
      {children}
    </a>
  );
}
