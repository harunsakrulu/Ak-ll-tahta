import { useEffect, useRef } from 'react';

// Open windows, newest last: Escape closes only the one on top.
const stack: Array<{ current: () => void }> = [];

function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  const top = stack[stack.length - 1];
  if (!top) return;
  event.preventDefault();
  top.current();
}

/** Closes a window with the Escape key (many boards have a keyboard but a broken touch screen). */
export function useEscape(onEscape: () => void, enabled = true): void {
  const handler = useRef(onEscape);
  handler.current = onEscape;
  useEffect(() => {
    if (!enabled) return;
    if (stack.length === 0) window.addEventListener('keydown', onKeyDown);
    stack.push(handler);
    return () => {
      stack.splice(stack.indexOf(handler), 1);
      if (stack.length === 0) window.removeEventListener('keydown', onKeyDown);
    };
  }, [enabled]);
}
