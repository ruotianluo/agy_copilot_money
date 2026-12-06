import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '../i18n';

export interface HorizontalDragStripProps {
  as?: 'div' | 'nav';
  className?: string;
  scrollClassName?: string;
  ariaLabel?: string;
  activeKey?: string;
  ignoreInteractive?: boolean;
  children: React.ReactNode;
}

const DRAG_THRESHOLD_PX = 5;
const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, label';

export const HorizontalDragStrip: React.FC<HorizontalDragStripProps> = ({
  as = 'div',
  className = '',
  scrollClassName = '',
  ariaLabel,
  activeKey,
  ignoreInteractive = false,
  children,
}) => {
  const { tr } = useI18n();
  const scrollRef = useRef<HTMLElement>(null);
  const wasDraggedRef = useRef(false);
  const resetDragTimerRef = useRef<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateOverflow = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setCanScrollLeft(prev => (prev === left ? prev : left));
    setCanScrollRight(prev => (prev === right ? prev : right));
  }, []);

  // Track overflow state via scroll listener, ResizeObserver, MutationObserver, and window resize
  // Note: intentionally NOT depending on `children` so observers are never torn down/rebuilt on every render
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let scheduledRaf: number | null = null;
    const scheduleUpdate = () => {
      if (scheduledRaf !== null) return;
      scheduledRaf = requestAnimationFrame(() => {
        scheduledRaf = null;
        updateOverflow();
      });
    };

    updateOverflow();
    scheduleUpdate();

    const onScroll = () => updateOverflow();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', scheduleUpdate);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleUpdate);
      ro.observe(el);
      if (el.firstElementChild) {
        ro.observe(el.firstElementChild);
      }
    }

    let mo: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver(() => {
        if (ro && el.firstElementChild) {
          ro.observe(el.firstElementChild);
        }
        scheduleUpdate();
      });
      mo.observe(el, { childList: true, subtree: true });
    }

    return () => {
      if (scheduledRaf !== null) cancelAnimationFrame(scheduledRaf);
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', scheduleUpdate);
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [updateOverflow]);

  // Translate vertical mouse wheel into horizontal scroll ONLY when the strip can actually scroll in that direction
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const canLeft = el.scrollLeft > 0;
        const canRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
        if ((e.deltaY < 0 && canLeft) || (e.deltaY > 0 && canRight)) {
          el.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  // Pure horizontal auto-scroll for active item (never shifts ancestor vertical scroll!)
  useEffect(() => {
    if (activeKey === undefined) return;
    const el = scrollRef.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => {
      const activeEl = el.querySelector<HTMLElement>('[aria-current="page"], .active');
      if (activeEl) {
        const elRect = el.getBoundingClientRect();
        const itemRect = activeEl.getBoundingClientRect();
        const pad = 34;
        let targetLeft: number | null = null;
        if (itemRect.left < elRect.left + pad) {
          targetLeft = el.scrollLeft - (elRect.left + pad - itemRect.left);
        } else if (itemRect.right > elRect.right - pad) {
          targetLeft = el.scrollLeft + (itemRect.right - (elRect.right - pad));
        }
        if (targetLeft !== null) {
          const clamped = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, targetLeft));
          try {
            el.scrollTo({ left: clamped, behavior: 'smooth' });
          } catch {
            el.scrollLeft = clamped;
          }
        }
      }
      updateOverflow();
    });
    return () => cancelAnimationFrame(raf);
  }, [activeKey, updateOverflow]);

  // Cleanup any in-flight drag listeners / timers on unmount
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      if (resetDragTimerRef.current !== null) {
        window.clearTimeout(resetDragTimerRef.current);
      }
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    // Let touch devices use native momentum scrolling; enable click-and-drag for mouse/pen primary button
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth + 1) return;

    if (ignoreInteractive) {
      const target = e.target as HTMLElement | null;
      if (target?.closest(INTERACTIVE_SELECTOR)) return;
    }

    dragCleanupRef.current?.();
    if (resetDragTimerRef.current !== null) {
      window.clearTimeout(resetDragTimerRef.current);
      resetDragTimerRef.current = null;
    }

    const startX = e.clientX;
    const startScrollLeft = el.scrollLeft;
    let moved = false;
    wasDraggedRef.current = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) > DRAG_THRESHOLD_PX) {
        moved = true;
        wasDraggedRef.current = true;
        setIsDragging(true);
        try {
          window.getSelection()?.removeAllRanges();
        } catch {
          // ignore
        }
      }
      if (moved) {
        ev.preventDefault();
        el.scrollLeft = startScrollLeft - dx;
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      dragCleanupRef.current = null;
    };

    const onUp = () => {
      cleanup();
      setIsDragging(false);
      if (moved) {
        resetDragTimerRef.current = window.setTimeout(() => {
          wasDraggedRef.current = false;
          resetDragTimerRef.current = null;
        }, 50);
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLElement>) => {
    if (wasDraggedRef.current) {
      e.preventDefault();
      e.stopPropagation();
      wasDraggedRef.current = false;
      if (resetDragTimerRef.current !== null) {
        window.clearTimeout(resetDragTimerRef.current);
        resetDragTimerRef.current = null;
      }
    }
  };

  const scrollByStep = (dir: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const delta = Math.max(140, Math.round(el.clientWidth * 0.65)) * dir;
    try {
      el.scrollBy({ left: delta, behavior: 'smooth' });
    } catch {
      el.scrollLeft += delta;
    }
  };

  const Tag = as;
  const hasOverflow = canScrollLeft || canScrollRight;
  const stripClasses = [
    'drag-strip',
    scrollClassName,
    hasOverflow ? 'is-scrollable' : '',
    isDragging ? 'is-dragging' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={`drag-strip-wrap ${ignoreInteractive ? 'drag-strip-block' : ''} ${className}`.trim()}>
      {canScrollLeft && (
        <div className="drag-strip-edge drag-strip-edge-left">
          <button
            type="button"
            className="drag-strip-arrow"
            aria-label={tr('Scroll left', '向左滚动')}
            onPointerDown={e => e.stopPropagation()}
            onClick={() => scrollByStep(-1)}
          >
            <ChevronLeft size={14} />
          </button>
        </div>
      )}

      <Tag
        ref={scrollRef as any}
        className={stripClasses}
        aria-label={ariaLabel}
        onPointerDown={handlePointerDown}
        onClickCapture={handleClickCapture}
        onDragStart={e => e.preventDefault()}
      >
        {children}
      </Tag>

      {canScrollRight && (
        <div className="drag-strip-edge drag-strip-edge-right">
          <button
            type="button"
            className="drag-strip-arrow"
            aria-label={tr('Scroll right', '向右滚动')}
            onPointerDown={e => e.stopPropagation()}
            onClick={() => scrollByStep(1)}
          >
            <ChevronRight size={14} />
          </button>
        </div>
      )}
    </div>
  );
};
