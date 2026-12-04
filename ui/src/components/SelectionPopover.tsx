import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Sparkles, Paperclip, MessageSquare, Copy } from 'lucide-react';
import { bridge } from '../api';

interface Props {
  enabled: boolean;
  canMessage?: boolean;
  onLookup: (text: string) => void;
  onAskWithSelection: (text: string) => void;
  onAttachOnly: (text: string) => void;
  onNotify: (msg: string) => void;
}

interface PopPos {
  text: string;
  anchorX: number;
  anchorTop: number;
  anchorBottom: number;
  top: number;
  left: number;
}

export const SelectionPopover: React.FC<Props> = ({
  enabled,
  canMessage,
  onLookup,
  onAskWithSelection,
  onAttachOnly,
  onNotify,
}) => {
  const [pop, setPop] = useState<PopPos | null>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const effectiveCanMessage = canMessage ?? bridge.getCapabilities().canMessage;

  // Measure actual rendered popover dimensions via useLayoutEffect so it centers & clamps cleanly
  useLayoutEffect(() => {
    if (!pop || !popRef.current) return;
    const rect = popRef.current.getBoundingClientRect();
    const clampedLeft = Math.max(
      12,
      Math.min(window.innerWidth - rect.width - 12, pop.anchorX - rect.width / 2)
    );
    const preferredTop = pop.anchorTop - rect.height - 8;
    const clampedTop =
      preferredTop >= 12
        ? preferredTop
        : Math.max(12, Math.min(window.innerHeight - rect.height - 12, pop.anchorBottom + 8));

    if (Math.abs(clampedLeft - pop.left) > 1 || Math.abs(clampedTop - pop.top) > 1) {
      setPop(prev => (prev ? { ...prev, left: clampedLeft, top: clampedTop } : null));
    }
  }, [pop]);

  useEffect(() => {
    if (!enabled) {
      setPop(null);
      return;
    }

    const inspectSelection = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setPop(null);
        return;
      }
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT')
      ) {
        setPop(null);
        return;
      }
      const text = sel.toString().replace(/\s+/g, ' ').trim();
      if (text.length < 2 || text.length > 400) {
        setPop(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setPop(null);
        return;
      }
      const anchorX = rect.left + rect.width / 2;
      const estW = Math.min(340, Math.max(200, window.innerWidth - 24));
      const left = Math.max(12, Math.min(window.innerWidth - estW - 12, anchorX - estW / 2));
      const top = rect.top > 56 ? rect.top - 44 : rect.bottom + 8;
      setPop({ text, anchorX, anchorTop: rect.top, anchorBottom: rect.bottom, top, left });
    };

    const onMouseUp = () => setTimeout(inspectSelection, 20);
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPop(null);
        return;
      }
      setTimeout(inspectSelection, 20);
    };
    const onContextMenu = () => setPop(null);
    const onScroll = () => setPop(null);
    const onResize = () => setPop(null);

    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('keyup', onKeyUp);
    document.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [enabled]);

  if (!pop) return null;

  const clearDomSel = () => {
    window.getSelection()?.removeAllRanges();
    setPop(null);
  };

  return (
    <div
      ref={popRef}
      className="sel-popover"
      style={{ top: pop.top, left: pop.left }}
      onMouseDown={(e) => e.preventDefault()}
      role="toolbar"
      aria-label="Actions for selected text"
    >
      <button
        type="button"
        className="sel-pop-btn"
        onClick={async () => {
          const t = pop.text;
          clearDomSel();
          const ok = await bridge.copyText(t);
          onNotify(ok ? 'Copied to clipboard' : 'Copy failed');
        }}
      >
        <Copy size={12} /> Copy
      </button>
      <button
        type="button"
        className="sel-pop-btn primary"
        onClick={() => {
          const t = pop.text;
          clearDomSel();
          onLookup(t);
        }}
      >
        <Sparkles size={12} /> {effectiveCanMessage ? 'Lookup' : 'Copy Prompt'}
      </button>
      <button
        type="button"
        className="sel-pop-btn"
        onClick={() => {
          const t = pop.text;
          clearDomSel();
          onAskWithSelection(t);
        }}
      >
        <MessageSquare size={12} /> {effectiveCanMessage ? 'Ask…' : 'Draft…'}
      </button>
      <button
        type="button"
        className="sel-pop-btn"
        onClick={() => {
          const t = pop.text;
          clearDomSel();
          onAttachOnly(t);
        }}
      >
        <Paperclip size={12} /> Attach
      </button>
    </div>
  );
};
