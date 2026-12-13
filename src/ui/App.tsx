import { useEffect, useRef, useState } from 'react';
import type { Controller } from '../core/controller';
import { SOUND_MODES } from '../core/protocol';
import { SPEAKER_CHOICES } from '../core/setupSettings';
import { inputName, isStandby } from '../core/state';
import { ARM_MS, type StepResult } from '../core/volume';
import { DeviceSheet } from './DeviceSheet';
import { REPEAT_MS, useAfter, useController } from './hooks';
import { Options, Sheet } from './Sheet';
import { SmartSelectSheet } from './SmartSelectSheet';
import { SettingsSheet } from './SettingsSheet';
import { SetupSheet } from './SetupSheet';
import { TurnOffSheet } from './TurnOffSheet';
import { Zone2Sheet } from './Zone2Sheet';
import { VolumeKeys } from './VolumeKeys';
import { buzz } from './haptics';

type OpenSheet = 'device' | 'source' | 'sound' | 'speakers' | 'smart' | 'extras' | 'setup' | 'zone2' | 'off' | 'off-unknown' | null;
const HELP_AFTER_MS = 15_000;

const soundLabel = (mode: string | null) =>
  SOUND_MODES.find((m) => m.code === mode)?.label ?? mode ?? '—';

export function App({ controller }: { controller: Controller }) {
  const { snapshot, online } = useController(controller);
  const { link, device, amp, inputs, ceiling, devices, browseError, networkControl } = snapshot;
  const [sheet, setSheet] = useState<OpenSheet>(null);
  /** Why the last step was refused, and when; null while no hint is shown. */
  const [hint, setHint] = useState<{ result: StepResult; at: number } | null>(null);
  const lastKeyStep = useRef(0);

  const connected = link === 'connected';
  const standby = connected && isStandby(amp);
  const leavesNetwork = networkControl === 'off-in-standby';
  // Only a receiver wholly in standby leaves the network: with Zone 2 on, the main zone can be off alone.
  const asleep = amp.power === false;
  /** Gone because it was turned off, which is not a fault. */
  const outOfReach = !connected && online && leavesNetwork && asleep;
  const stuck = useAfter(!connected && online && !outOfReach, HELP_AFTER_MS);
  const [checking, setChecking] = useState(false);
  const turnOn = useRef<HTMLButtonElement>(null);
  const deviceButton = useRef<HTMLButtonElement>(null);
  const name = amp.friendlyName ?? device?.name ?? 'No receiver';

  const status = !online
    ? 'No network'
    : connected
      ? standby
        ? 'Standby'
        : 'Connected'
      : outOfReach
        ? 'Standby'
        : link === 'reconnecting'
        ? 'Reconnecting…'
        : link === 'connecting'
          ? 'Connecting…'
          : 'Searching…';

  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => setHint(null), ARM_MS);
    return () => clearTimeout(timer);
  }, [hint]);

  // A choice made now could not be sent, so do not leave the sheet open.
  // "Turn off?" stays through a dropped link, to say that nothing was turned off.
  useEffect(() => {
    setSheet((open) => {
      if (open === 'device') return open;
      // Zone 2 stays usable while only the main zone is off.
      if (open === 'zone2') return connected && amp.power !== false ? open : null;
      if (standby || (!connected && !open?.startsWith('off'))) return null;
      return open;
    });
  }, [connected, standby]);

  // The button that had the focus is gone after turning off.
  useEffect(() => {
    if (!standby && !outOfReach) return;
    const timer = setTimeout(() => {
      if (document.activeElement === document.body) (turnOn.current ?? deviceButton.current)?.focus();
    });
    return () => clearTimeout(timer);
  }, [standby, outOfReach]);

  async function turnOff() {
    setChecking(true);
    const result = await controller.turnOff();
    setChecking(false);
    if (result === 'ask') setSheet('off');
    else if (result === 'ask-unknown') setSheet('off-unknown');
    else if (result === 'dropped') setHint({ result: 'unavailable', at: Date.now() });
  }

  function step(direction: 1 | -1, repeat: boolean): StepResult {
    const result = controller.stepVolume(direction, repeat);
    if (result === 'limit' || result === 'max' || result === 'stale' || result === 'muted') {
      // A held button stops here, so this buzzes once; held keyboard repeats stay quiet.
      if (!repeat || !hint) buzz('refused');
      setHint({ result, at: Date.now() });
    } else if (result === 'send') {
      setHint(null);
      buzz('step');
    }
    return result;
  }

  const volume = connected && amp.volume !== null ? String(amp.volume) : '––';
  const hintText =
    hint?.result === 'max'
      ? `Receiver maximum ${amp.volumeMax}`
      : hint?.result === 'muted'
        ? `Above your limit of ${ceiling} and possibly muted. A step would unmute it.`
      : hint?.result === 'unavailable'
        ? 'Not turned off. Try again.'
        : hint?.result === 'stale'
        ? 'Checking volume…'
        : `Limit ${ceiling}. Press + again to go higher.`;

  const zone2Row = connected && (device?.zones ?? 1) >= 2 && amp.power !== false && (
    <button type="button" className="zone2-button" onClick={() => setSheet('zone2')} aria-haspopup="dialog">
      <small>Zone 2</small>
      {amp.zone2.on === null ? '—' : amp.zone2.on ? `On · ${amp.zone2.volume ?? '––'}${amp.zone2.muted ? ' · Muted' : ''}` : 'Off'}
    </button>
  );

  const permissionDenied = browseError === 'permission-denied' && !connected;
  const empty = !device;

  return (
    <main>
      <header className="top">
        <button
          ref={deviceButton}
          type="button"
          className="device"
          onClick={() => setSheet('device')}
          aria-haspopup="dialog"
        >
          <strong>{name}</strong>
          <span className={`status ${standby || outOfReach ? 'idle' : connected ? 'ok' : 'busy'}`}>
            <i aria-hidden="true" />
            {status}
          </span>
        </button>
        <span className="visually-hidden" role="status">
          {status}
          {standby && leavesNetwork && asleep && '. This receiver leaves the network shortly.'}
          {outOfReach && '. Turn it on at the receiver.'}
        </span>
        {connected && !standby && (
          <button
            type="button"
            className="power"
            disabled={checking}
            onClick={() => void turnOff()}
          >
            {checking ? 'Checking…' : 'Turn off'}
          </button>
        )}
      </header>

      {permissionDenied ? (
        <section className="message">
          <h1>Local network access is off</h1>
          <p>The app needs it to find your receiver. Allow Local Network for Marantz Remote in Settings.</p>
        </section>
      ) : empty ? (
        <section className="message">
          {!online ? (
            <>
              <h1>Not on Wi-Fi</h1>
              <p>Join the same Wi-Fi as your receiver. The app carries on by itself.</p>
            </>
          ) : devices.length > 1 ? (
            <>
              <h1>{devices.length} receivers found</h1>
              <button type="button" className="primary" onClick={() => setSheet('device')}>
                Choose one
              </button>
            </>
          ) : devices.length === 1 ? (
            // Still searching for a second one, which can take a while: no need to wait for it.
            <>
              <h1>Receiver found</h1>
              <button type="button" className="primary" onClick={() => controller.selectDevice(devices[0]!)}>
                Connect to {devices[0]!.name}
              </button>
            </>
          ) : stuck ? (
            <>
              <h1>No Marantz found yet</h1>
              <Checklist />
              <button type="button" className="primary" onClick={() => setSheet('device')}>
                Enter IP address
              </button>
            </>
          ) : (
            <>
              <h1>Looking for your receiver…</h1>
              <div className="pulse" aria-hidden="true" />
            </>
          )}
        </section>
      ) : outOfReach ? (
        <section className="message">
          <h1>Off, and out of reach</h1>
          <p>
            In standby this receiver leaves the network. Turn it on with its remote or power button, and the app
            carries on by itself.
          </p>
          <button type="button" className="outline wide" onClick={() => setSheet('device')}>
            Choose receiver or enter IP
          </button>
        </section>
      ) : standby ? (
        <section className="message standby">
          <p>Last source: {amp.source ? inputName(amp, amp.source) : '—'}</p>
          {leavesNetwork && asleep && (
            <p className="hint">This receiver leaves the network a few seconds after entering standby.</p>
          )}
          <button ref={turnOn} type="button" className="primary turn-on" onClick={() => controller.setPower(true)}>
            Turn on
          </button>
          {zone2Row}
        </section>
      ) : (
        <>
          <section className="readout">
            <div
              role="slider"
              tabIndex={0}
              aria-label="Volume"
              aria-valuemin={0}
              aria-valuemax={amp.volumeMax}
              aria-valuenow={connected ? (amp.volume ?? undefined) : undefined}
              aria-valuetext={volume === '––' ? 'unknown' : `${volume}${amp.muted ? ', muted' : ''}`}
              aria-disabled={!connected}
              onKeyDown={(e) => {
                const direction = ['ArrowUp', 'ArrowRight'].includes(e.key) ? 1 : ['ArrowDown', 'ArrowLeft'].includes(e.key) ? -1 : 0;
                // With a modifier it is a shortcut of the browser or system, not a volume step.
                if (!direction || e.metaKey || e.ctrlKey || e.altKey) return;
                e.preventDefault();
                // The keyboard's own repeat rate is far faster than a held button.
                if (e.repeat && e.timeStamp - lastKeyStep.current < REPEAT_MS) return;
                lastKeyStep.current = e.timeStamp;
                step(direction, e.repeat);
              }}
              onKeyUp={() => controller.releaseVolume()}
              className={`volume ${!connected || amp.muted ? 'muted' : ''}`}
            >
              {volume}
            </div>
            <p className="note" aria-live="polite">
              {!online ? (
                'Not on Wi-Fi. The app carries on by itself.'
              ) : !connected ? (
                // The header already announces this.
                <span aria-hidden="true">{status}</span>
              ) : hint ? (
                hintText
              ) : amp.muted ? (
                <b className="mute-label">Muted</b>
              ) : (
                ''
              )}
            </p>
            <p className="now">
              {connected && amp.source ? inputName(amp, amp.source) : ' '}
            </p>
            {stuck && (
              <>
                <Checklist />
                <button type="button" className="outline" onClick={() => setSheet('device')}>
                  Choose receiver or enter IP
                </button>
              </>
            )}
          </section>

          <fieldset className="controls" disabled={!connected}>
            <legend className="visually-hidden">Controls</legend>
            <VolumeKeys active={connected} muted={amp.muted} onStep={step} onRelease={() => controller.releaseVolume()} onMute={() => controller.toggleMute()} />
            {connected && amp.muted === true && amp.volume !== null && amp.volume > snapshot.ceiling && (
              <p className="hint" role="status">Muted above your limit of {snapshot.ceiling}. Lower it on the receiver, or recall another Smart Select.</p>
            )}
            <div className="selectors">
              <button type="button" onClick={() => setSheet('source')} aria-haspopup="dialog">
                <small>Source</small>
                {connected && amp.source ? inputName(amp, amp.source) : '—'}
              </button>
              <button type="button" onClick={() => setSheet('sound')} aria-haspopup="dialog">
                <small>Sound mode</small>
                {connected ? soundLabel(amp.soundMode) : '—'}
              </button>
            </div>
            <button type="button" className="zone2-button" disabled={!connected || standby} onClick={() => setSheet('smart')} aria-haspopup="dialog">
              <small>Smart Select</small>
              Recall a saved setup
            </button>
            {amp.speakers !== null && (
              <button type="button" className="zone2-button" disabled={!connected || standby} onClick={() => setSheet('speakers')} aria-haspopup="dialog">
                <small>Speakers</small>
                {SPEAKER_CHOICES.find((s) => s.code === amp.speakers)?.label ?? '—'}
              </button>
            )}
            <button type="button" className="zone2-button" onClick={() => setSheet('extras')} aria-haspopup="dialog">
              <small>Tone &amp; extras</small>
              Bass, treble, sub, sleep timer…
            </button>
            {zone2Row}
          </fieldset>
        </>
      )}

      {sheet === 'device' && <DeviceSheet controller={controller} snapshot={snapshot} onClose={() => setSheet(null)} />}
      {(sheet === 'off' || sheet === 'off-unknown') && (
        <TurnOffSheet controller={controller} known={sheet === 'off'} onClose={() => setSheet(null)} />
      )}
      {sheet === 'extras' && <SettingsSheet controller={controller} snapshot={snapshot} onMore={() => setSheet('setup')} onClose={() => setSheet(null)} />}
      {sheet === 'setup' && <SetupSheet controller={controller} snapshot={snapshot} onBack={() => setSheet('extras')} onClose={() => setSheet(null)} />}
      {sheet === 'zone2' && <Zone2Sheet controller={controller} snapshot={snapshot} onClose={() => setSheet(null)} />}
      {sheet === 'source' && (
        <Sheet title="Source" onClose={() => setSheet(null)}>
          <Options
            items={inputs.map((i) => ({ code: i.code, label: i.name }))}
            selected={amp.source}
            onPick={(code) => {
              if (controller.setSource(code)) setSheet(null);
            }}
          />
        </Sheet>
      )}
      {sheet === 'smart' && <SmartSelectSheet controller={controller} snapshot={snapshot} onClose={() => setSheet(null)} />}
      {sheet === 'speakers' && (
        <Sheet title="Speakers" onClose={() => setSheet(null)}>
          <Options
            items={SPEAKER_CHOICES.map((s) => ({ code: s.code, label: s.label }))}
            selected={amp.speakers}
            onPick={(code) => {
              if (controller.setSpeakers(code)) setSheet(null);
            }}
          />
        </Sheet>
      )}
      {sheet === 'sound' && (
        <Sheet title="Sound mode" onClose={() => setSheet(null)}>
          <Options
            items={SOUND_MODES}
            selected={amp.soundMode}
            onPick={(code) => {
              if (controller.setSoundMode(code)) setSheet(null);
            }}
          />
        </Sheet>
      )}
    </main>
  );
}

function Checklist() {
  return (
    <ul className="checklist">
      <li>The receiver is plugged in</li>
      <li>Phone and receiver are on the same Wi-Fi</li>
      <li>On the receiver, Network Control is “Always On”</li>
    </ul>
  );
}
