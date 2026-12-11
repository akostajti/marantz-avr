import { useEffect, useRef, useState } from 'react';
import type { Controller } from '../core/controller';
import type { SetupResult } from '../core/setup';

type Problem = Exclude<SetupResult, 'ok'> | 'unreachable';

const PROBLEMS: Record<Problem, string> = {
  unreachable: 'The receiver cannot be reached right now, so nothing was changed.',
  locked: 'Setup Lock is on at the receiver, so the app cannot change this.',
  failed: 'Could not change it. On the receiver: Setup, Network, Network Control, Always On.',
};

/**
 * Changes the receiver's Network Control setting. `onDone` runs once the receiver confirms it, and not
 * at all if this was closed in the meantime. It is told whether the connection stayed up throughout.
 */
export function KeepReachable({
  controller,
  label,
  className,
  onBusy,
  onDone,
}: {
  controller: Controller;
  label: string;
  className: string;
  onBusy?(busy: boolean): void;
  onDone?(sameConnection: boolean): void;
}) {
  const [state, setState] = useState<'idle' | 'saving' | Problem>('idle');
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);

  async function change() {
    setState('saving');
    onBusy?.(true);
    const unchanged = onDone ? controller.sameConnection() : undefined;
    const result = await controller.keepReachable();
    if (!open.current) return;
    setState(result === 'ok' ? 'idle' : result);
    onBusy?.(false);
    if (result === 'ok') onDone?.(unchanged!());
  }

  return (
    <>
      <button type="button" className={className} disabled={state === 'saving'} onClick={() => void change()}>
        {state === 'saving' ? 'Changing…' : label}
      </button>
      <p className="hint" role="status">
        {state !== 'idle' && state !== 'saving' ? PROBLEMS[state] : ''}
      </p>
    </>
  );
}
