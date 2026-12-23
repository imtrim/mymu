import { cn } from "@/lib/utils";

type TabItem = {
  value: string;
  label: string;
  count?: number;
};

export function Tabs({
  items,
  value,
  onChange,
  className,
}: {
  items: TabItem[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "no-scrollbar -mx-4 overflow-x-auto px-4 md:mx-0 md:px-0",
        className,
      )}
    >
      <div className="inline-flex min-w-full gap-1 rounded-full bg-muted p-1 md:min-w-0 md:rounded-none md:border-b md:border-border md:bg-transparent md:p-0">
        {items.map((item) => {
          const active = item.value === value;
          return (
            <button
              key={item.value}
              type="button"
              onClick={() => onChange(item.value)}
              className={cn(
                "relative flex-1 shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors md:-mb-px md:flex-none md:rounded-none md:border-b-2 md:px-3 md:py-2 md:text-sm md:font-normal",
                active
                  ? "bg-background text-foreground shadow-xs md:border-foreground md:bg-transparent md:font-medium md:shadow-none"
                  : "text-muted-foreground hover:text-foreground md:border-transparent",
              )}
            >
              {item.label}
              {item.count !== undefined && (
                <span className="ml-1.5 text-xs tabular-nums text-muted-foreground">{item.count}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
