import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import { useScrollRoot } from "@/pageChrome";

export function VirtualList({
  count,
  estimateSize,
  getKey,
  renderItem,
  className,
  overscan = 12,
}: {
  count: number;
  estimateSize: number;
  getKey: (index: number) => string;
  renderItem: (index: number) => ReactNode;
  className?: string;
  overscan?: number;
}) {
  const scrollRoot = useScrollRoot();
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  useLayoutEffect(() => {
    const list = listRef.current;
    const root = scrollRoot.current;
    if (!list || !root) {
      return;
    }
    const measure = () => {
      const offset =
        list.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
      setScrollMargin((current) => (Math.abs(current - offset) > 1 ? offset : current));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root.firstElementChild ?? root);
    const settle = window.setTimeout(measure, 450);
    return () => {
      observer.disconnect();
      window.clearTimeout(settle);
    };
  }, [scrollRoot]);

  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRoot.current,
    estimateSize: () => estimateSize,
    getItemKey: getKey,
    overscan,
    scrollMargin,
  });

  return (
    <div ref={listRef} className={className} style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
      {virtualizer.getVirtualItems().map((item) => (
        <div
          key={item.key}
          data-index={item.index}
          ref={virtualizer.measureElement}
          className="absolute left-0 top-0 w-full"
          style={{ transform: `translateY(${item.start - scrollMargin}px)` }}
        >
          {renderItem(item.index)}
        </div>
      ))}
    </div>
  );
}
