import React, { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR =
  'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

const FIELD_SELECTOR =
  'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

function isElementVisible(el: HTMLElement): boolean {
  if (el.getClientRects().length === 0) return false;
  const style = getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

export function useDialogA11y(open: boolean, onClose: () => void) {
  const overlayMouseDownRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const prevFocused = document.activeElement as HTMLElement | null;
    const mountedDialog = dialogRef.current;

    const raf = requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (dialog.contains(document.activeElement)) return;

      const visibleFields = Array.from(dialog.querySelectorAll<HTMLElement>(FIELD_SELECTOR)).filter(
        isElementVisible
      );
      if (visibleFields.length > 0) {
        visibleFields[0].focus();
        return;
      }

      const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        isElementVisible
      );
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        dialog.focus();
      }
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const allDialogs = document.querySelectorAll('[role="dialog"]');
      if (allDialogs.length > 0 && allDialogs[allDialogs.length - 1] !== dialog) return;

      const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        isElementVisible
      );
      if (focusables.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!active || !dialog.contains(active) || active === first) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || !dialog.contains(active) || active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKeyDown);

      // Restore focus ONLY after React commit settles, and NEVER steal focus from CommandBar or a newly opened dialog
      const closingDialog = dialogRef.current || mountedDialog;
      queueMicrotask(() => {
        if (!prevFocused || !prevFocused.isConnected || typeof prevFocused.focus !== 'function') {
          return;
        }
        const active = document.activeElement as HTMLElement | null;
        const focusIsLost =
          !active ||
          active === document.body ||
          active === document.documentElement ||
          Boolean(closingDialog && closingDialog.contains(active));
        if (!focusIsLost) return;

        const openDialog = document.querySelector('[role="dialog"]');
        if (openDialog && !openDialog.contains(prevFocused)) {
          return;
        }

        try {
          prevFocused.focus();
        } catch {
          // ignore unfocusable restored target
        }
      });
    };
  }, [open]);

  const overlayProps = {
    onMouseDown: (e: React.MouseEvent<HTMLDivElement>) => {
      overlayMouseDownRef.current = e.target === e.currentTarget;
    },
    onClick: (e: React.MouseEvent<HTMLDivElement>) => {
      if (overlayMouseDownRef.current && e.target === e.currentTarget) {
        onClose();
      }
      overlayMouseDownRef.current = false;
    },
  };

  return { dialogRef, overlayProps };
}
