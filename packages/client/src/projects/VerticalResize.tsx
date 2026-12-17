import { useEffect, useRef, type RefObject } from 'react';

// Drags the top edge of a bottom panel to change its height and keeps the size locally.
export default function VerticalResize({
  panel,
  storageKey,
  minHeight,
  maxHeight,
  label,
  controls,
}: {
  panel: RefObject<HTMLElement | null>;
  storageKey: string;
  minHeight: number;
  maxHeight: number | (() => number);
  label: string;
  controls?: string;
}) {
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(null);

  const limit = () => {
    const max = typeof maxHeight === 'function' ? maxHeight() : maxHeight;
    return Math.max(minHeight, max);
  };
  const save = (height: number) => {
    try {
      localStorage.setItem(storageKey, String(Math.round(height)));
    } catch {
      // Layout remains usable when storage is unavailable.
    }
  };
  const size = (height: number, persist: boolean) => {
    const element = panel.current;
    if (!element) return;
    const next = Math.min(limit(), Math.max(minHeight, height));
    element.style.height = next + 'px';
    if (persist) save(next);
  };

  useEffect(() => {
    const element = panel.current;
    const grip = handle.current;
    if (!element || !grip) return;
    let saved = 0;
    try {
      saved = Number(localStorage.getItem(storageKey));
    } catch {
      saved = 0;
    }
    if (Number.isFinite(saved) && saved >= minHeight)
      element.style.height = Math.min(limit(), saved) + 'px';
    const sync = () => {
      grip.setAttribute('aria-valuemax', String(limit()));
      grip.setAttribute('aria-valuenow', String(Math.round(element.offsetHeight)));
    };
    const observer = new ResizeObserver(sync);
    observer.observe(element, { box: 'border-box' });
    sync();
    return () => observer.disconnect();
    // The panel mounts once per open/close; size is restored from storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={handle}
      className="studio-height-resize"
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="horizontal"
      aria-controls={controls}
      aria-valuemin={minHeight}
      onPointerDown={(event) => {
        if (!panel.current || drag.current || event.button !== 0) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointerId: event.pointerId,
          startY: event.clientY,
          startHeight: panel.current.offsetHeight,
        };
        event.currentTarget.dataset.resizing = '';
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (active?.pointerId !== event.pointerId) return;
        size(active.startHeight - (event.clientY - active.startY), false);
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        drag.current = null;
        delete event.currentTarget.dataset.resizing;
        if (panel.current) save(panel.current.offsetHeight);
      }}
      onKeyDown={(event) => {
        const element = panel.current;
        if (!element) return;
        const height = element.offsetHeight;
        switch (event.key) {
          case 'ArrowUp':
            size(height + 16, true);
            break;
          case 'ArrowDown':
            size(height - 16, true);
            break;
          case 'Home':
            size(minHeight, true);
            break;
          case 'End':
            size(limit(), true);
            break;
          default:
            return;
        }
        event.preventDefault();
      }}
    />
  );
}
