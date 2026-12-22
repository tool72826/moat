import { useEffect, useRef, RefObject } from 'react';

interface EscapeStackEntry {
  id: symbol;
  onClose: () => void;
}

const escapeStack: EscapeStackEntry[] = [];
let keyListenerAttached = false;

function handleGlobalKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || escapeStack.length === 0) return;
  const top = escapeStack[escapeStack.length - 1];
  if (top) {
    e.preventDefault();
    top.onClose();
  }
}

function ensureGlobalKeyListener() {
  if (!keyListenerAttached && typeof window !== 'undefined') {
    window.addEventListener('keydown', handleGlobalKeyDown);
    keyListenerAttached = true;
  }
}

/**
 * Registers an overlay/modal/drawer/dropdown on a LIFO Escape stack so pressing
 * Escape always closes the topmost active layer cleanly.
 */
export function useEscapeToClose(isOpen: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    ensureGlobalKeyListener();

    const entryId = Symbol('overlay');
    const entry: EscapeStackEntry = {
      id: entryId,
      onClose: () => onCloseRef.current(),
    };

    escapeStack.push(entry);

    return () => {
      const idx = escapeStack.findIndex((item) => item.id === entryId);
      if (idx !== -1) {
        escapeStack.splice(idx, 1);
      }
    };
  }, [isOpen]);
}

/**
 * Dismisses a dropdown or popover whenever a pointer interaction occurs outside
 * its referenced container element.
 */
export function useClickOutside<T extends HTMLElement>(
  ref: RefObject<T | null>,
  isOpen: boolean,
  onClose: () => void
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (ref.current && target && !ref.current.contains(target)) {
        onCloseRef.current();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [ref, isOpen]);
}
