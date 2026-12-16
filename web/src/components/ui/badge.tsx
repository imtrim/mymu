import { cn } from "@/lib/utils";

export function StatusDot({ active }: { active: boolean }) {
  return (
    <span
      className={cn(
        "inline-block h-2 w-2 rounded-full",
        active ? "bg-foreground" : "border border-muted-foreground/60",
      )}
      aria-hidden="true"
    />
  );
}
