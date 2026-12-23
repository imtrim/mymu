import { useEffect, useRef, useState, type RefObject } from "react";

const THRESHOLD = 72;
const MAX_PULL = 120;

export function usePullToRefresh(
  scrollRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  onRefresh: () => Promise<unknown>,
) {
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const busy = useRef(false);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || !enabled) {
      return;
    }
    let startY = 0;
    let startX = 0;
    let tracking = false;
    let pulling = false;
    let distance = 0;

    const setOffset = (value: number, animate: boolean) => {
      const content = contentRef.current;
      if (content) {
        content.style.transition = animate ? "transform 320ms cubic-bezier(0.32, 0.72, 0, 1)" : "none";
        content.style.transform = value > 0 ? `translate3d(0, ${value}px, 0)` : "";
      }
    };

    const onStart = (event: TouchEvent) => {
      if (busy.current || event.touches.length !== 1 || scroller.scrollTop > 0) {
        tracking = false;
        return;
      }
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select, [data-no-pull]")) {
        tracking = false;
        return;
      }
      tracking = true;
      pulling = false;
      startY = event.touches[0].clientY;
      startX = event.touches[0].clientX;
    };

    const onMove = (event: TouchEvent) => {
      if (!tracking) {
        return;
      }
      const dy = event.touches[0].clientY - startY;
      const dx = event.touches[0].clientX - startX;
      if (!pulling) {
        if (dy < 6 || Math.abs(dx) > dy || scroller.scrollTop > 0) {
          if (dy < -4 || Math.abs(dx) > 10) {
            tracking = false;
          }
          return;
        }
        pulling = true;
      }
      event.preventDefault();
      distance = Math.min(MAX_PULL, dy * 0.5);
      setOffset(distance, false);
      setPull(distance);
    };

    const onEnd = () => {
      if (!tracking || !pulling) {
        tracking = false;
        return;
      }
      tracking = false;
      pulling = false;
      if (distance >= THRESHOLD) {
        busy.current = true;
        setRefreshing(true);
        setOffset(56, true);
        setPull(56);
        const started = Date.now();
        void Promise.resolve(refreshRef.current())
          .catch(() => undefined)
          .then(() => new Promise((resolve) => setTimeout(resolve, Math.max(0, 450 - (Date.now() - started)))))
          .then(() => {
            busy.current = false;
            setRefreshing(false);
            setOffset(0, true);
            setPull(0);
          });
      } else {
        setOffset(0, true);
        setPull(0);
      }
      distance = 0;
    };

    scroller.addEventListener("touchstart", onStart, { passive: true });
    scroller.addEventListener("touchmove", onMove, { passive: false });
    scroller.addEventListener("touchend", onEnd);
    scroller.addEventListener("touchcancel", onEnd);
    return () => {
      scroller.removeEventListener("touchstart", onStart);
      scroller.removeEventListener("touchmove", onMove);
      scroller.removeEventListener("touchend", onEnd);
      scroller.removeEventListener("touchcancel", onEnd);
      setOffset(0, false);
    };
  }, [scrollRef, contentRef, enabled]);

  return { pull, refreshing, progress: Math.min(1, pull / THRESHOLD) };
}
