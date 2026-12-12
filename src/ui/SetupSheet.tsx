import { useEffect, useState } from 'react';
import type { Controller, Snapshot } from '../core/controller';
import { SETUP_SETTINGS } from '../core/setupSettings';
import { isStandby } from '../core/state';
import { Sheet } from './Sheet';

const RETRY_MS = 3000;

/** Settings from the receiver's own setup pages. Read when opened; a change is confirmed by reading it back. */
export function SetupSheet({ controller, snapshot, onBack, onClose }: { controller: Controller; snapshot: Snapshot; onBack(): void; onClose(): void }) {
  const { values, locked, loaded, failed: unreadable } = snapshot.setup;
  const { link } = snapshot;
  const standby = isStandby(snapshot.amp);
  /** The setting being changed, so that its row shows the new value dimmed until the receiver confirms it. */
  const [pending, setPending] = useState<{ id: string; value: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  // Reads when opened, again when the link is back, and again a little later if a page could not be read.
  useEffect(() => {
    if (link !== 'connected') return;
    if (loaded && !unreadable) return;
    if (!loaded) {
      const timer = setTimeout(() => void controller.refreshSetup(), 0);
      return () => clearTimeout(timer);
    }
    // Keeps trying until every page has been read: the receiver may be busy for a while.
    const timer = setInterval(() => void controller.refreshSetup(), RETRY_MS);
    return () => clearInterval(timer);
  }, [controller, link, loaded, unreadable]);

  async function change(id: string, value: string) {
    setFailed(null);
    setPending({ id, value });
    const result = await controller.changeSetup(id, value);
    setPending(null);
    if (result !== 'ok') setFailed(id);
  }

  const shown = SETUP_SETTINGS.filter((s) => values[s.id]);
  const groups = [...new Set(shown.map((s) => s.group))];
  return (
    <Sheet title="Receiver settings" closeLabel="Done" onClose={onClose}>
      <button type="button" className="text-button back" onClick={onBack}>
        ‹ Tone &amp; extras
      </button>
      <p className="hint" role="status">
        {locked
          ? 'Setup is locked on the receiver, so these cannot be read or changed.'
          : standby
            ? 'Receiver in standby. Settings can be read, not changed.'
            : !loaded
              ? link === 'connected'
                ? 'Reading…'
                : 'Waiting for the receiver…'
              : shown.length === 0
                ? unreadable
                  ? 'Could not read the settings yet. Trying again.'
                  : 'This receiver does not report any of these settings.'
                : ''}
      </p>
      {groups.map((group) => (
        <section key={group}>
          <h3>{group}</h3>
          {shown
            .filter((s) => s.group === group)
            .map((s) => {
              const current = values[s.id]!;
              const shownValue = pending?.id === s.id ? pending.value : current.value;
              const editable = current.access === 'edit' && !standby && !locked && pending === null;
              return (
                <div key={s.id} className="setting choice" role="group" aria-label={s.label}>
                  <span className="label">
                    {s.label}
                    {s.help && <small>{s.help}</small>}
                  </span>
                  <div className={`segments ${pending?.id === s.id ? 'pending' : ''}`}>
                    {s.options.map((o) => (
                      <button key={o.value} type="button" aria-pressed={shownValue === o.value} disabled={!editable || (o.cap !== undefined && o.cap > snapshot.ceiling)} onClick={() => void change(s.id, o.value)}>
                        {o.label}
                      </button>
                    ))}
                  </div>
                  {current.access === 'read-only' && <small className="hint">{current.reason ?? 'Set by the receiver.'}</small>}
                  {s.options.some((o) => o.cap !== undefined && o.cap > snapshot.ceiling) && <small className="hint">Settings above your volume limit ({snapshot.ceiling}) are not offered.</small>}
                  {failed === s.id && <small className="hint" role="status">Not changed.</small>}
                </div>
              );
            })}
        </section>
      ))}
    </Sheet>
  );
}
