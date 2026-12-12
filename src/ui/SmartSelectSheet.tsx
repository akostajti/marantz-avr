import { useState } from 'react';
import type { Controller, Snapshot } from '../core/controller';
import { Sheet } from './Sheet';

type Outcome = 'restored' | 'muted-loud' | 'muted-unconfirmed' | 'unavailable';

/** Smart Select 1-4. A preset can carry a volume, so the receiver is muted around the recall (see the controller). */
export function SmartSelectSheet({ controller, snapshot, onClose }: { controller: Controller; snapshot: Snapshot; onClose(): void }) {
  const [busy, setBusy] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<{ n: number; result: Outcome } | null>(null);
  const { ceiling, amp } = snapshot;

  async function recall(n: number) {
    setOutcome(null);
    setBusy(n);
    const result = await controller.recallSmartSelect(n);
    setBusy(null);
    if (result === 'restored') onClose();
    else setOutcome({ n, result });
  }

  const message =
    outcome?.result === 'muted-loud'
      ? `Smart Select ${outcome.n} sets the volume to ${amp.volume ?? 'a level'}, above your limit of ${ceiling}. The receiver is muted.`
      : outcome?.result === 'muted-unconfirmed'
        ? `Smart Select ${outcome.n} was recalled, but the volume could not be confirmed. The receiver is muted.`
        : outcome?.result === 'unavailable'
          ? 'Not recalled.'
          : '';
  return (
    <Sheet title="Smart Select" onClose={() => busy === null && onClose()}>
      <p className="hint" role="status">
        {busy !== null ? `Recalling ${busy}…` : message}
      </p>
      <div className="segments">
        {[1, 2, 3, 4].map((n) => (
          <button key={n} type="button" disabled={busy !== null || amp.power !== true || amp.mainZone !== true} onClick={() => void recall(n)}>
            {n}
          </button>
        ))}
      </div>
      <p className="hint">Muted while it recalls, and unmuted only if the volume is within your limit.</p>
    </Sheet>
  );
}
