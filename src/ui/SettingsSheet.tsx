import type { Controller, Snapshot } from '../core/controller';
import { formatDb, SETTINGS, type Choice, type Stepper } from '../core/settings';
import { Sheet } from './Sheet';

/** Tone, subwoofer, M-DAX, sleep timer and the receiver's display and standby behaviour. */
export function SettingsSheet({ controller, snapshot, onMore, onClose }: { controller: Controller; snapshot: Snapshot; onMore(): void; onClose(): void }) {
  const { settings } = snapshot.amp;
  const steppers = SETTINGS.filter((s): s is Stepper => s.kind === 'stepper');
  const choices = SETTINGS.filter((s): s is Choice => s.kind === 'choice');
  return (
    <Sheet title="Tone & extras" onClose={onClose}>
      {steppers.map((def) => {
        const value = settings[def.id];
        const n = Number(value);
        const known = value !== undefined && Number.isFinite(n);
        return (
          <div key={def.id} className="setting stepper" role="group" aria-label={def.label}>
            <span>{def.label}</span>
            <button type="button" className="key small" aria-label={`${def.label} down`} disabled={!known || n - def.step < def.min} onClick={() => controller.stepSetting(def.id, -1)}>
              −
            </button>
            <output aria-live="polite">{formatDb(def, value)}</output>
            <button type="button" className="key small" aria-label={`${def.label} up`} disabled={!known || n + def.step > def.max} onClick={() => controller.stepSetting(def.id, 1)}>
              +
            </button>
          </div>
        );
      })}
      {choices.map((def) => (
        <div key={def.id} className="setting choice" role="group" aria-label={def.label}>
          <span className="label">{def.label}</span>
          <div className="segments">
            {def.options.map((o) => (
              <button key={o.value} type="button" aria-pressed={settings[def.id] === o.value} onClick={() => controller.chooseSetting(def.id, o.value)}>
                {o.label}
              </button>
            ))}
          </div>
        </div>
      ))}
      <button type="button" className="outline wide more" onClick={onMore}>
        More receiver settings
      </button>
    </Sheet>
  );
}
