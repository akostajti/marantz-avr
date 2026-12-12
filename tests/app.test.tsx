// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Controller, Snapshot } from '../src/core/controller';
import { emptyState } from '../src/core/state';
import { App } from '../src/ui/App';

afterEach(cleanup);

const snapshot: Snapshot = {
  link: 'connected',
  device: { mac: '000000000001', model: 'NR1200', name: 'Amp', host: '192.168.1.2', zones: 2, capabilityInputs: [], httpPort: 8080, telnetPort: 23 },
  devices: [],
  amp: { ...emptyState(), power: true, mainZone: true, volume: 40, muted: false },
  inputs: [],
  ceiling: 60,
  browseError: null,
  networkControl: null,
  setup: { values: {}, locked: false, loaded: false, failed: false },
};

describe('arrow keys on the volume reading', () => {
  it('steps no faster than a held button', () => {
    const stepVolume = vi.fn(() => 'send' as const);
    const controller = {
      start() {},
      stop() {},
      subscribe: () => () => {},
      getSnapshot: () => snapshot,
      stepVolume,
      releaseVolume() {},
    } as unknown as Controller;
    render(<App controller={controller} />);
    const reading = screen.getByRole('slider');
    const press = (timeStamp: number, repeat: boolean) => {
      const event = new KeyboardEvent('keydown', { key: 'ArrowUp', repeat, bubbles: true });
      Object.defineProperty(event, 'timeStamp', { value: timeStamp });
      fireEvent(reading, event);
    };
    press(1000, false);
    // 30 repeats a second for one second.
    for (let i = 1; i <= 30; i++) press(1000 + i * 33, true);
    expect(stepVolume.mock.calls.length).toBeLessThanOrEqual(5);
  });

  it('leaves shortcuts with a modifier alone', () => {
    const stepVolume = vi.fn(() => 'send' as const);
    const controller = {
      start() {},
      stop() {},
      subscribe: () => () => {},
      getSnapshot: () => snapshot,
      stepVolume,
      releaseVolume() {},
    } as unknown as Controller;
    render(<App controller={controller} />);
    for (const modifier of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }])
      fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowUp', ...modifier });
    expect(stepVolume).not.toHaveBeenCalled();
  });
});

describe('turning off', () => {
  function setup(
    result: 'ask' | 'ask-unknown',
    more: { networkControl?: Snapshot['networkControl']; keepReachable?: () => Promise<string> } = {},
  ) {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    const setPower = vi.fn(() => true);
    const state: Snapshot = { ...snapshot, networkControl: 'networkControl' in more ? more.networkControl! : 'off-in-standby' };
    const controller = {
      start() {},
      stop() {},
      subscribe: () => () => {},
      getSnapshot: () => state,
      setPower,
      turnOff: async () => result,
      sameConnection: () => () => true,
      keepReachable: more.keepReachable,
    } as unknown as Controller;
    render(<App controller={controller} />);
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    return setPower;
  }

  it('asks when the receiver would leave the network', async () => {
    const setPower = setup('ask');
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off anyway' }));
    expect(setPower).toHaveBeenCalledWith(false);
  });

  it('keeps it reachable first, then turns off', async () => {
    const setPower = setup('ask', { keepReachable: async () => 'ok' });
    fireEvent.click(await screen.findByRole('button', { name: 'Keep it reachable and turn off' }));
    await vi.waitFor(() => expect(setPower).toHaveBeenCalledWith(false));
  });

  it('does not turn off after the question was dismissed', async () => {
    let confirm = (_: 'ok') => {};
    const setPower = setup('ask', { keepReachable: () => new Promise((r) => (confirm = r)) });
    fireEvent.click(await screen.findByRole('button', { name: 'Keep it reachable and turn off' }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Turn off anyway' }).disabled).toBe(true);
    // What the close button, Escape and the backdrop lead to.
    fireEvent(document.querySelector('dialog')!, new Event('close'));
    confirm('ok');
    await new Promise((r) => setTimeout(r, 20));
    expect(setPower).not.toHaveBeenCalled();
  });

  it('offers no setting change when it could not be read', async () => {
    setup('ask-unknown', { networkControl: 'always-on' });
    await screen.findByRole('button', { name: 'Turn off anyway' });
    expect(screen.queryByRole('button', { name: 'Keep it reachable and turn off' })).toBeNull();
  });
});

describe('the setting changing while "Turn off?" is open', () => {
  it('still turns off once the change is confirmed', async () => {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    let state: Snapshot = { ...snapshot, networkControl: 'off-in-standby' };
    const listeners = new Set<() => void>();
    const setPower = vi.fn(() => true);
    const controller = {
      start() {},
      stop() {},
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => void listeners.delete(l);
      },
      getSnapshot: () => state,
      setPower,
      turnOff: async () => 'ask' as const,
      sameConnection: () => () => true,
      async keepReachable() {
        // As the real controller does: the new value is published before the answer.
        await new Promise((r) => setTimeout(r, 5));
        act(() => {
          state = { ...state, networkControl: 'always-on' };
          listeners.forEach((l) => l());
        });
        return 'ok' as const;
      },
    } as unknown as Controller;
    render(<App controller={controller} />);
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep it reachable and turn off' }));
    await vi.waitFor(() => expect(setPower).toHaveBeenCalledWith(false));
  });
});

describe('a receiver that left the network in standby', () => {
  it('is explained instead of shown as a fault', () => {
    const state: Snapshot = {
      ...snapshot,
      link: 'reconnecting',
      networkControl: 'off-in-standby',
      amp: { ...snapshot.amp, power: false, mainZone: false },
    };
    const controller = { start() {}, stop() {}, subscribe: () => () => {}, getSnapshot: () => state } as unknown as Controller;
    render(<App controller={controller} />);
    expect(screen.getByRole('heading', { name: 'Off, and out of reach' })).toBeTruthy();
  });

  it('is not claimed when only the main zone is off', () => {
    const state: Snapshot = {
      ...snapshot,
      link: 'reconnecting',
      networkControl: 'off-in-standby',
      amp: { ...snapshot.amp, power: true, mainZone: false },
    };
    const controller = { start() {}, stop() {}, subscribe: () => () => {}, getSnapshot: () => state } as unknown as Controller;
    render(<App controller={controller} />);
    expect(screen.queryByRole('heading', { name: 'Off, and out of reach' })).toBeNull();
  });
});

describe('first launch', () => {
  it('offers a receiver already found without waiting for the search to finish', () => {
    const selectDevice = vi.fn();
    const state: Snapshot = { ...snapshot, link: 'searching', device: null, devices: [snapshot.device!] };
    const controller = {
      start() {},
      stop() {},
      subscribe: () => () => {},
      getSnapshot: () => state,
      selectDevice,
    } as unknown as Controller;
    render(<App controller={controller} />);
    fireEvent.click(screen.getByRole('button', { name: 'Connect to Amp' }));
    expect(selectDevice).toHaveBeenCalledWith(snapshot.device);
  });
});

describe('Zone 2', () => {
  /** A controller whose snapshot changes as the real one does. */
  function fake(zone2: Snapshot['amp']['zone2'], power = true, mainZone = true) {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    let current: Snapshot = { ...snapshot, amp: { ...snapshot.amp, power, mainZone, zone2 } };
    const listeners = new Set<() => void>();
    const set = (patch: Partial<Snapshot['amp']['zone2']>) => {
      current = { ...current, amp: { ...current.amp, zone2: { ...current.amp.zone2, ...patch } } };
      listeners.forEach((l) => l());
    };
    const controller = {
      start() {},
      stop() {},
      subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
      getSnapshot: () => current,
      setZone2Power: vi.fn(async (on: boolean) => (set({ on }), 'sent')),
      stepZone2Volume: vi.fn(() => 'send'),
      releaseZone2Volume() {},
      toggleZone2Mute: vi.fn(() => true),
      setZone2Source: vi.fn(() => true),
      releaseVolume() {},
      setChoosing() {},
    } as unknown as Controller;
    return controller;
  }

  it('turns on from its sheet, and the sheet follows the new state', async () => {
    const controller = fake({ on: false, muted: false, volume: 16, source: 'SAT/CBL' });
    render(<App controller={controller} />);
    fireEvent.click(screen.getByRole('button', { name: /Zone 2/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn on Zone 2' }));
    expect(controller.setZone2Power).toHaveBeenCalledWith(true);
    expect(await screen.findByRole('button', { name: 'Turn off Zone 2' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Zone 2 volume' }).hasAttribute('disabled')).toBe(false);
  });

  it('explains a refusal to turn on a loud Zone 2', async () => {
    const controller = fake({ on: false, muted: false, volume: 70, source: 'CD' });
    (controller.setZone2Power as unknown as ReturnType<typeof vi.fn>).mockResolvedValue('loud');
    render(<App controller={controller} />);
    fireEvent.click(screen.getByRole('button', { name: /Zone 2/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn on Zone 2' }));
    expect(await screen.findByText(/above your limit of 60/)).toBeTruthy();
  });

  it('stays reachable while only the main zone is off, and is hidden in full standby', () => {
    const only = fake({ on: true, muted: false, volume: 20, source: 'CD' }, true, false);
    render(<App controller={only} />);
    expect(screen.getByRole('button', { name: /Zone 2/ })).toBeTruthy();
    cleanup();
    render(<App controller={fake({ on: false, muted: false, volume: 20, source: 'CD' }, false, false)} />);
    expect(screen.queryByRole('button', { name: /Zone 2/ })).toBeNull();
  });
});
