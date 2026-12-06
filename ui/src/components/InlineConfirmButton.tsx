import React, { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';

interface InlineConfirmButtonProps {
  label?: string;
  ariaLabel: string;
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  icon?: React.ReactNode;
  className?: string;
  wrapStyle?: React.CSSProperties;
  disabled?: boolean;
  onConfirm: () => Promise<void> | void;
}

export const InlineConfirmButton: React.FC<InlineConfirmButtonProps> = ({
  label,
  ariaLabel,
  title,
  confirmLabel,
  cancelLabel,
  icon,
  className,
  wrapStyle,
  disabled = false,
  onConfirm,
}) => {
  const { tr } = useI18n();
  const effectiveConfirmLabel = confirmLabel ?? tr('Confirm?', '确认？');
  const effectiveCancelLabel = cancelLabel ?? tr('Cancel', '取消');
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const restoreFocusOnDisarmRef = useRef(false);

  // Move focus into Cancel when armed, and restore to trigger on Cancel/Escape
  useEffect(() => {
    if (armed) {
      const raf = requestAnimationFrame(() => {
        cancelRef.current?.focus();
      });
      return () => cancelAnimationFrame(raf);
    }
    if (restoreFocusOnDisarmRef.current) {
      restoreFocusOnDisarmRef.current = false;
      const raf = requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [armed]);

  useEffect(() => {
    if (!armed) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        restoreFocusOnDisarmRef.current = false;
        setArmed(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        restoreFocusOnDisarmRef.current = true;
        setArmed(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [armed]);

  const handleConfirm = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (busy || disabled) return;
    setBusy(true);
    try {
      await onConfirm();
      restoreFocusOnDisarmRef.current = false;
      setArmed(false);
    } catch {
      // error feedback handled by caller
    } finally {
      setBusy(false);
    }
  };

  if (armed) {
    return (
      <span
        ref={wrapRef}
        className="inline-confirm"
        style={wrapStyle}
        onClick={e => e.stopPropagation()}
      >
        <button
          type="button"
          className="btn btn-danger btn-sm"
          disabled={busy || disabled}
          onClick={handleConfirm}
          aria-label={tr(`Confirm ${ariaLabel}`, `确认${ariaLabel}`)}
        >
          {busy ? '…' : effectiveConfirmLabel}
        </button>
        <button
          ref={cancelRef}
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={e => {
            e.stopPropagation();
            restoreFocusOnDisarmRef.current = true;
            setArmed(false);
          }}
        >
          {effectiveCancelLabel}
        </button>
      </span>
    );
  }

  return (
    <span ref={wrapRef} style={{ display: 'inline-flex', ...wrapStyle }}>
      <button
        ref={triggerRef}
        type="button"
        className={className || (label ? 'btn btn-sm text-rose' : 'icon-btn')}
        aria-label={ariaLabel}
        title={title || ariaLabel}
        disabled={disabled || busy}
        onClick={e => {
          e.stopPropagation();
          setArmed(true);
        }}
      >
        {icon}
        {label}
      </button>
    </span>
  );
};
