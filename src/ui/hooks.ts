import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Controller } from '../core/controller';
import type { StepResult } from '../core/volume';

/** Runs the controller while the app is visible and online; every return re-reads everything. */
export function useController(controller: Controller) {
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const sync = () => {
      setOnline(navigator.onLine);
      controller.stop();
      if (document.visibilityState === 'visible' && navigator.onLine) controller.start();
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
      controller.stop();
    };
  }, [controller]);

  return { online, snapshot: useSyncExternalStore(controller.subscribe, controller.getSnapshot) };
}

/** True once `active` has been true for `ms`. */
export function useAfter(active: boolean, ms: number): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!active) return setElapsed(false);
    const timer = setTimeout(() => setElapsed(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return active && elapsed;
}

const HOLD_DELAY_MS = 450;
export const REPEAT_MS = 250;

/**
 * One step on press, then at most four per second while held. The hold ends on release, when
 * `active` turns false, when the keys leave the screen, and when a step hits a limit.
 */
export function useHold(onStep: (repeat: boolean) => StepResult, active: boolean, onRelease: () => void) {
  const step = useRef(onStep);
  step.current = onStep;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const stop = () => clearTimeout(timer.current);
  useEffect(() => {
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
    return () => {
      stop();
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', stop);
    };
  }, []);
  useEffect(() => {
    if (!active) stop();
  }, [active]);

  const goesOn = (result: StepResult) => result === 'send' || result === 'busy';
  const release = () => {
    stop();
    onRelease();
  };

  return {
    onPointerDown(e: React.PointerEvent) {
      if (e.button !== 0) return;
      stop();
      if (!goesOn(step.current(false))) return;
      const repeat = (delay: number) => {
        timer.current = setTimeout(() => {
          if (goesOn(step.current(true))) repeat(REPEAT_MS);
        }, delay);
      };
      repeat(HOLD_DELAY_MS);
    },
    onPointerUp: release,
    onPointerLeave: release,
    onPointerCancel: release,
    onLostPointerCapture: release,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    // A held Enter repeats clicks, and each would count as a deliberate tap.
    onKeyDown(e: React.KeyboardEvent) {
      if (e.repeat) e.preventDefault();
    },
    // Keyboard and screen readers activate with a click that has no pointer press.
    onClick(e: React.MouseEvent) {
      if (e.detail !== 0) return;
      step.current(false);
      onRelease();
    },
  };
}
