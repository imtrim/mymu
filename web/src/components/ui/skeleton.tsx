import { cn } from "@/lib/utils";

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("mc-shimmer rounded-md", className)} aria-hidden="true" />;
}

export function CardGridSkeleton({
  count = 10,
  round,
  className,
}: {
  count?: number;
  round?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid gap-x-3 gap-y-5 sm:grid-cols-3 md:gap-4 lg:grid-cols-5 xl:grid-cols-6",
        round ? "grid-cols-3" : "grid-cols-2",
        className,
      )}
      role="status"
      aria-label="Загрузка"
    >
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="space-y-2" style={{ animationDelay: `${index * 40}ms` }}>
          <Skeleton className={cn("aspect-square", round ? "rounded-full" : "rounded-lg")} />
          <Skeleton className={cn("h-3.5 w-3/4", round && "mx-auto")} />
          <Skeleton className={cn("h-3 w-1/2", round && "mx-auto")} />
        </div>
      ))}
    </div>
  );
}

export function RailSkeleton({ count = 6, round }: { count?: number; round?: boolean }) {
  return (
    <div className="no-scrollbar -mx-4 flex gap-3 overflow-hidden px-4 md:mx-0 md:gap-4 md:px-0" aria-hidden="true">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className={cn("shrink-0 space-y-2", round ? "w-[30vw] max-w-36 sm:w-32" : "w-[42vw] max-w-44 sm:w-40")}>
          <Skeleton className={cn("aspect-square", round ? "rounded-full" : "rounded-lg")} />
          <Skeleton className="h-3.5 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

const trackWidths = ["w-2/5", "w-3/5", "w-1/2", "w-2/3", "w-1/3", "w-3/5", "w-2/5", "w-1/2"];

export function TrackListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="divide-y divide-border/60 md:mc-surface md:overflow-hidden" role="status" aria-label="Загрузка">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex h-14 items-center gap-3 md:h-12 md:px-3">
          <Skeleton className="h-3.5 w-5 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className={cn("h-3.5", trackWidths[index % trackWidths.length])} />
            <Skeleton className="h-3 w-1/4" />
          </div>
          <Skeleton className="hidden h-3 w-8 md:block" />
        </div>
      ))}
    </div>
  );
}

export function EntityHeaderSkeleton({ round }: { round?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-4 md:flex-row md:items-end md:gap-7" aria-hidden="true">
      <Skeleton
        className={cn(
          "aspect-square w-[68%] max-w-72 shrink-0 md:w-60",
          round ? "rounded-full" : "rounded-xl",
        )}
      />
      <div className="flex w-full flex-1 flex-col items-center gap-2.5 md:items-start md:pb-1">
        <Skeleton className="hidden h-3 w-16 md:block" />
        <Skeleton className="h-7 w-2/3 md:h-10" />
        <Skeleton className="h-4 w-1/2 md:w-1/3" />
        <div className="mt-3 flex gap-2">
          <Skeleton className="h-12 w-36 rounded-full" />
          <Skeleton className="h-12 w-12 rounded-full" />
          <Skeleton className="h-10 w-10 rounded-full" />
        </div>
      </div>
    </div>
  );
}

export function EntityPageSkeleton({ round }: { round?: boolean }) {
  return (
    <div className="space-y-8" role="status" aria-label="Загрузка">
      <EntityHeaderSkeleton round={round} />
      <TrackListSkeleton rows={6} />
    </div>
  );
}
