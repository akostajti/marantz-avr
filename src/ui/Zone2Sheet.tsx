import { useEffect, useState } from 'react';
import type { Controller, Snapshot } from '../core/controller';
import { ZONE2_SOURCES } from '../core/protocol';
import { inputName } from '../core/state';
import type { StepResult } from '../core/volume';
import { Options, Sheet } from './Sheet';
import { VolumeKeys } from './VolumeKeys';

/** Long enough to read why Zone 2 did not turn on. */
const HINT_MS = 8000;

/** Zone 2: its own power, volume (step 1) and source. It stays usable while the main zone is off. */
export function Zone2Sheet({ controller, snapshot, onClose }: { controller: Controller; snapshot: Snapshot; onClose(): void }) {
  const { amp, ceiling } = snapshot;
  const zone = amp.zone2;
  const [hint, setHint] = useState<string | null>(null);

  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => setHint(null), HINT_MS);
    return () => clearTimeout(timer);
  }, [hint]);

  function step(direction: 1 | -1, repeat: boolean): StepResult {
    const result = controller.stepZone2Volume(direction, repeat);
    if (result === 'limit') setHint(`Limit ${ceiling}. Press + again to go higher.`);
    else if (result === 'max') setHint('Receiver maximum');
    else if (result === 'stale') setHint('Checking volume…');
    else if (result === 'send') setHint(null);
    else if (result === 'unavailable' && zone.on && zone.muted !== false)
      setHint(`Zone 2 is muted above your limit of ${ceiling}. Lower it on the receiver.`);
    return result;
  }

  async function power(on: boolean) {
    const result = await controller.setZone2Power(on);
    if (result === 'loud') setHint(`Zone 2 was left at ${controller.getSnapshot().amp.zone2.volume}, above your limit of ${ceiling}. Lower it on the receiver or raise the limit.`);
    else if (result === 'unavailable') setHint('Could not reach Zone 2.');
    else setHint(null);
  }

  const on = zone.on === true;
  return (
    <Sheet title="Zone 2" onClose={onClose}>
      <p className="zone2-state">
        <span className={`volume small ${!on || zone.muted ? 'muted' : ''}`}>{zone.volume ?? '––'}</span>
        <span className="note" aria-live="polite">
          {hint ?? (on ? (zone.muted ? 'Muted' : '') : 'Off')}
        </span>
      </p>
      <button type="button" className={on ? 'outline wide' : 'primary wide'} onClick={() => void power(!on)} disabled={zone.on === null}>
        {on ? 'Turn off Zone 2' : 'Turn on Zone 2'}
      </button>
      <fieldset className="controls" disabled={!on}>
        <legend className="visually-hidden">Zone 2 volume</legend>
        <VolumeKeys
          active={on}
          muted={zone.muted}
          onStep={step}
          onRelease={() => controller.releaseZone2Volume()}
          onMute={() => controller.toggleZone2Mute()}
        />
      </fieldset>
      <h3>Source</h3>
      <Options
        items={ZONE2_SOURCES.filter((c) => c === 'SOURCE' || amp.sourceUsed[c] !== false).map((code) => ({ code, label: inputName(amp, code) }))}
        selected={zone.source}
        onPick={(code) => void (on && controller.setZone2Source(code))}
      />
    </Sheet>
  );
}
