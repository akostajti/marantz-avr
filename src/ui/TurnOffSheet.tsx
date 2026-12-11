import { useState } from 'react';
import type { Controller } from '../core/controller';
import { KeepReachable } from './KeepReachable';
import { Sheet } from './Sheet';

/** Asked before turning off a receiver that the app might not be able to turn on again. */
export function TurnOffSheet({
  controller,
  known,
  onClose,
}: {
  controller: Controller;
  /** False if the receiver's setting could not be read. */
  known: boolean;
  onClose(): void;
}) {
  const [saving, setSaving] = useState(false);
  /** Set when the receiver was not turned off after all. */
  const [problem, setProblem] = useState('');

  function turnOff() {
    if (controller.setPower(false)) onClose();
    else setProblem('Nothing was sent: the receiver cannot be reached right now.');
  }

  /** A command is not sent into a later connection, possibly long after the tap. */
  function afterChange(sameConnection: boolean) {
    if (sameConnection) turnOff();
    else setProblem('Network Control is now Always On. The connection dropped, so the receiver was not turned off.');
  }

  return (
    // Once the change has been sent it cannot be taken back; closing only keeps the receiver on.
    <Sheet title="Turn off?" closeLabel={saving ? 'Keep it on' : 'Cancel'} onClose={onClose}>
      <p>
        {known
          ? 'In standby this receiver leaves the network, so the app cannot turn it back on. Keeping it reachable changes its Network Control setting to Always On, which uses more power in standby.'
          : 'The app could not check whether this receiver stays reachable in standby. If it does not, you will need its remote to turn it on.'}
      </p>
      {known && (
        <KeepReachable
          controller={controller}
          label="Keep it reachable and turn off"
          className="primary wide"
          onBusy={setSaving}
          onDone={afterChange}
        />
      )}
      <button type="button" className="outline wide" disabled={saving} onClick={turnOff}>
        Turn off anyway
      </button>
      <p className="hint" role="status">
        {problem}
      </p>
    </Sheet>
  );
}
