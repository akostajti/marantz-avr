import { useEffect, useState } from 'react';
import type { Controller, Snapshot } from '../core/controller';
import { KeepReachable } from './KeepReachable';
import { Sheet } from './Sheet';

export function DeviceSheet({ controller, snapshot, onClose }: { controller: Controller; snapshot: Snapshot; onClose(): void }) {
  const [address, setAddress] = useState('');
  const [result, setResult] = useState<'idle' | 'checking' | 'failed'>('idle');
  const { devices, device, ceiling, networkControl } = snapshot;

  // It may have been changed in the receiver's own menu since the app connected.
  useEffect(() => void controller.refreshSettings(), [controller]);
  useEffect(() => {
    controller.setChoosing(true);
    return () => controller.setChoosing(false);
  }, [controller]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setResult('checking');
    if (await controller.addByAddress(address)) onClose();
    else setResult('failed');
  }

  return (
    <Sheet title="Receiver" onClose={onClose}>
      {devices.length === 0 && <p className="hint">Searching this Wi-Fi…</p>}
      <ul className="options">
        {devices.map((d) => (
          <li key={d.mac}>
            <button
              type="button"
              aria-pressed={d.mac === device?.mac}
              onClick={() => {
                controller.selectDevice(d);
                onClose();
              }}
            >
              <span>
                {d.name}
                <small>
                  {d.model} · {d.host}
                </small>
              </span>
              {d.mac === device?.mac && <span aria-hidden="true">●</span>}
            </button>
          </li>
        ))}
      </ul>

      <form onSubmit={add}>
        <label htmlFor="address">Add by IP address</label>
        <div className="row">
          <input
            id="address"
            inputMode="url"
            autoComplete="off"
            placeholder="192.168.1.20"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              setResult('idle');
            }}
          />
          <button type="submit" className="outline" disabled={!address.trim() || result === 'checking'}>
            {result === 'checking' ? 'Checking…' : 'Add'}
          </button>
        </div>
        <p className="hint" role="status">
          {result === 'failed' && 'No receiver answered at that address.'}
        </p>
      </form>

      {/* Stays through a dropped link, so that the outcome of a change is not lost. */}
      {networkControl && (
        <>
          <div className="setting">
            <span>
              Network Control
              <small role="status">{networkControl === 'always-on' ? 'Always On' : 'Off In Standby'}</small>
            </span>
          </div>
          {networkControl === 'off-in-standby' && (
            <>
              <p className="hint">
                Once off, the receiver cannot be turned on from here. Always On uses more power in standby.
              </p>
              <KeepReachable controller={controller} label="Set to Always On" className="outline wide" />
            </>
          )}
        </>
      )}

      <div className="setting">
        <span>
          Volume limit<small>Going higher takes separate taps</small>
        </span>
        <button type="button" className="outline" aria-label="Lower the volume limit" onClick={() => controller.setCeiling(ceiling - 5)}>
          −
        </button>
        <output aria-label="Volume limit">{ceiling}</output>
        <button type="button" className="outline" aria-label="Raise the volume limit" onClick={() => controller.setCeiling(ceiling + 5)}>
          +
        </button>
      </div>
    </Sheet>
  );
}
