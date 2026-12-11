import type { StepResult } from '../core/volume';
import { useHold } from './hooks';

export function VolumeKeys({
  active,
  muted,
  onStep,
  onRelease,
  onMute,
}: {
  /** Turning false ends any held key: a disabled button may never see the finger lift. */
  active: boolean;
  muted: boolean | null;
  onStep(direction: 1 | -1, repeat: boolean): StepResult;
  onRelease(): void;
  onMute(): void;
}) {
  const down = useHold((repeat) => onStep(-1, repeat), active, onRelease);
  const up = useHold((repeat) => onStep(1, repeat), active, onRelease);
  return (
    <div className="volume-keys">
      <button type="button" className="key" aria-label="Volume down" {...down}>
        −
      </button>
      <button type="button" className="mute" aria-pressed={!!muted} disabled={muted === null} onClick={onMute}>
        {muted ? 'Unmute' : 'Mute'}
      </button>
      <button type="button" className="key" aria-label="Volume up" {...up}>
        +
      </button>
    </div>
  );
}
