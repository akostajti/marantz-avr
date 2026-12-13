import type { BrowseError, Transport } from '../transport/types';
import { connect, DEFAULT_TIMING, type Connection, type LinkStatus, type Timing } from './connection';
import { DEFAULT_HTTP_PORT, DEFAULT_TELNET_PORT, discover, verify, type Device, type DiscoveryOptions } from './discovery';
import { readNetworkControl, readSetupPage, setAlwaysOn, writeSetupSetting, type NetworkControl, type SetupResult } from './setup';
import { parseSetupValue, SETUP_SETTINGS, SPEAKER_CODES, SPEAKER_SETTING, settingByKey, getPath, type SetupValue } from './setupSettings';
import { ZONE2_SOURCES } from './protocol';
import { settingById } from './settings';
import { emptyState, emptyZone2, inputs, isStandby, reduce, type AmpState, type Input } from './state';
import { createVolumeGuard, DEFAULT_CEILING, ZONE2_STEP, type StepResult } from './volume';

export interface Storage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export interface Snapshot {
  /** "searching" until a receiver is known. */
  link: 'searching' | LinkStatus;
  device: Device | null;
  devices: Device[];
  amp: AmpState;
  inputs: Input[];
  ceiling: number;
  browseError: BrowseError | null;
  /** Null until read. Kept while disconnected, to explain why a receiver in standby is gone. */
  networkControl: NetworkControl | null;
  /** Settings of the receiver's setup pages; read when the settings sheet opens. */
  setup: { values: Record<string, SetupValue>; locked: boolean; loaded: boolean; failed: boolean };
}

const STORAGE_DEVICE = 'device';
const STORAGE_CEILING = 'ceiling';
const ZONE2_READ_MS = 1500;
const SMART_MUTE_MS = 1500;
const SMART_QUIET_MS = 1000;
const SMART_QUIET_MAX_MS = 6000;
const SMART_READ_MS = 2000;
const SPEAKER_READ_TRIES = 6;
const SPEAKER_READ_GAP_MS = 3000;

function loadDevice(storage: Storage): Device | null {
  try {
    const d = JSON.parse(storage.get(STORAGE_DEVICE) ?? 'null') as Partial<Device> | null;
    if (!d || typeof d.mac !== 'string' || typeof d.host !== 'string' || typeof d.model !== 'string') return null;
    return {
      mac: d.mac,
      host: d.host,
      model: d.model,
      name: d.name ?? `Marantz ${d.model}`,
      zones: d.zones ?? 1,
      capabilityInputs: Array.isArray(d.capabilityInputs) ? d.capabilityInputs : [],
      httpPort: d.httpPort ?? DEFAULT_HTTP_PORT,
      telnetPort: d.telnetPort ?? DEFAULT_TELNET_PORT,
      ...(typeof d.setupPort === 'number' && { setupPort: d.setupPort }),
    };
  } catch {
    return null;
  }
}

export function createController(
  transport: Transport,
  storage: Storage,
  options: DiscoveryOptions & { timing?: Timing } = {},
) {
  const timing = options.timing ?? DEFAULT_TIMING;
  const guard = createVolumeGuard();
  const zone2Guard = createVolumeGuard(Date.now, ZONE2_STEP);
  const listeners = new Set<() => void>();
  const found = new Map<string, Device>();

  let device = loadDevice(storage);
  let connection: Connection | null = null;
  let discovery: ReturnType<typeof discover> | null = null;
  /** True while the list of receivers is on screen. */
  let choosing = false;
  let running = false;
  /** Invalidates verifications started before the target changed. */
  let epoch = 0;
  /** Order of settings reads and changes: an answer older than the one already applied is dropped. */
  let settingsIssued = 0;
  let settingsApplied = 0;
  let setupIssued = 0;
  let setupApplied = 0;
  /** Counts volume reports from the receiver, to tell a fresh one from one already seen. */
  let volumeReports = 0;
  let volumeAt = 0;
  let smartSelecting = false;
  /** True from the first speaker read until it has succeeded or given up. */
  let speakersReading = false;
  let setupChanging: Promise<SetupResult | 'unavailable'> | null = null;
  /** Changes whenever the connection does, so that a delayed command is not sent into a later one. */
  let session = 0;
  /** Whether the current receiver has answered since it was chosen. */
  let hadLink = false;
  /** Called when a fresh Zone 2 level arrives; used to read it before turning Zone 2 on. */
  let zone2Fresh: (() => void) | null = null;
  let zone2TurningOn: Promise<'sent' | 'loud' | 'unavailable'> | null = null;

  const storedCeiling = Number(storage.get(STORAGE_CEILING));
  let snapshot: Snapshot = {
    link: 'searching',
    device,
    devices: [],
    amp: emptyState(),
    inputs: [],
    ceiling: storedCeiling >= 30 && storedCeiling <= 98 ? storedCeiling : DEFAULT_CEILING,
    browseError: null,
    networkControl: null,
    setup: { values: {}, locked: false, loaded: false, failed: false },
  };

  function update(patch: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...patch };
    snapshot.inputs = inputs(snapshot.amp);
    listeners.forEach((l) => l());
  }

  function disconnect() {
    epoch++;
    session++;
    connection?.close();
    connection = null;
    guard.reset();
    zone2Guard.reset();
  }

  /**
   * Reads every listed setting (one request per page). A page that cannot be read keeps what was known
   * about its settings, and an answer older than one already applied is dropped.
   */
  async function refreshSetup(): Promise<void> {
    const target = device;
    if (!target || snapshot.link !== 'connected') return;
    const mine = epoch;
    const seq = ++setupIssued;
    const before = snapshot.setup.values;
    const values: Record<string, SetupValue> = {};
    let locked = false;
    let failed = false;
    const pages = new Map<string, { status: number; body: string } | null>();
    for (const setting of SETUP_SETTINGS) {
      const key = getPath(setting);
      if (!pages.has(key)) pages.set(key, await readSetupPage(transport, target, setting));
      const page = pages.get(key);
      if (mine !== epoch) return;
      if (page?.status === 423) {
        locked = true;
        const known = before[setting.id];
        if (known) values[setting.id] = known;
      } else if (page?.status !== 200) {
        failed = true;
        const known = before[setting.id];
        if (known) values[setting.id] = known;
      } else {
        const value = parseSetupValue(setting, page.body);
        if (value) values[setting.id] = value;
      }
    }
    if (seq < setupApplied) return;
    setupApplied = seq;
    update({ setup: { values, locked, loaded: true, failed } });
  }

  async function changeSetupNow(id: string, value: string): Promise<SetupResult | 'unavailable'> {
    const target = device;
    const setting = settingByKey(id);
    const current = snapshot.setup.values[id];
    if (!target || !setting || snapshot.link !== 'connected' || isStandby(snapshot.amp)) return 'unavailable';
    const option = setting.options.find((o) => o.value === value);
    if (snapshot.setup.locked || current?.access !== 'edit' || !option) return 'unavailable';
    // Nothing that allows more volume than the limit is ever written.
    if (option.cap !== undefined && option.cap > snapshot.ceiling) return 'unavailable';
    const checked = await verify(transport, target, options);
    if (checked?.mac !== target.mac || device?.mac !== target.mac) return 'unavailable';
    const result = await writeSetupSetting(transport, target, setting, value);
    if (device?.mac !== target.mac) return result;
    if (result === 'locked') update({ setup: { ...snapshot.setup, locked: true } });
    if (result === 'ok') update({ setup: { ...snapshot.setup, values: { ...snapshot.setup.values, [id]: { value, access: 'edit' } } } });
    // The write is newer than any read still in flight.
    setupApplied = ++setupIssued;
    // The page may show other settings differently now (for example Dynamic EQ with MultEQ off).
    if (result !== 'locked') void refreshSetup();
    return result;
  }

  /** Resolves true when the condition holds (checked on every change), false after the time. */
  function waitFor(predicate: () => boolean, ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (predicate()) return resolve(true);
      const finish = (ok: boolean) => {
        clearTimeout(timer);
        listeners.delete(check);
        resolve(ok);
      };
      const check = () => predicate() && finish(true);
      const timer = setTimeout(() => finish(false), ms);
      listeners.add(check);
    });
  }

  /**
   * The one rule: mute, recall, wait until the receiver has sent no volume line for a moment, ask twice, and unmute
   * only if both answers are within the limit; anything else leaves it muted. (A preset may carry a volume; on the
   * NR1200 all four left it alone.) The mute button refuses to unmute above the limit, so a muted result is safe.
   */
  async function recallSmartSelect(n: number): Promise<'restored' | 'muted-loud' | 'muted-unconfirmed' | 'unavailable'> {
    if (!Number.isInteger(n) || n < 1 || n > 4 || smartSelecting) return 'unavailable';
    if (snapshot.link !== 'connected' || isStandby(snapshot.amp) || snapshot.amp.muted === null) return 'unavailable';
    smartSelecting = true;
    const mine = session;
    const still = () => mine === session && snapshot.link === 'connected';
    try {
      const wasMuted = snapshot.amp.muted;
      if (!wasMuted) {
        if (!command('MUON')) return 'unavailable';
        // A late echo may still mute it: say so rather than "not recalled".
        if (!(await waitFor(() => snapshot.amp.muted === true, SMART_MUTE_MS)) || !still()) return 'muted-unconfirmed';
      }
      if (!command(`MSSMART${n}`)) {
        if (!wasMuted && still()) command('MUOFF');
        return 'unavailable';
      }
      const start = Date.now();
      let last = volumeAt;
      while (still() && Date.now() - start < SMART_QUIET_MAX_MS && (Date.now() - Math.max(last, start) < SMART_QUIET_MS)) {
        await new Promise((done) => setTimeout(done, 100));
        last = volumeAt;
      }
      if (!still()) return 'muted-unconfirmed';
      // Two answers, the second asked a moment after the first, must both be within the limit (one may be an early push).
      let volume: number | null = null;
      for (let reading = 0; reading < 2; reading++) {
        if (reading > 0) await new Promise((done) => setTimeout(done, SMART_QUIET_MS));
        const seen = volumeReports;
        command('MV?');
        if (!(await waitFor(() => volumeReports > seen, SMART_READ_MS)) || !still()) {
          // The level shown may be the one from before the recall: forget it, so no step or unmute trusts it.
          if (still()) {
            update({ amp: { ...snapshot.amp, volume: null } });
            command('MV?');
          }
          return 'muted-unconfirmed';
        }
        volume = snapshot.amp.volume;
        if (volume === null || volume > snapshot.ceiling) break;
      }
      if (volume === null || volume > snapshot.ceiling) {
        if (snapshot.amp.muted !== true) command('MUON');
        return 'muted-loud';
      }
      if (!wasMuted && snapshot.amp.muted === true) command('MUOFF');
      return 'restored';
    } finally {
      smartSelecting = false;
    }
  }

  /** The receiver cannot be asked over telnet which speakers are on: read the setup page once per connection. */
  async function readSpeakers(attempt = 1, mine = epoch): Promise<void> {
    const target = device;
    // One chain per connection (its epoch); a power-on while the receiver is in standby starts it later.
    if (!target || mine !== epoch || isStandby(snapshot.amp) || (attempt === 1 && speakersReading)) return;
    speakersReading = true;
    const page = await readSetupPage(transport, target, SPEAKER_SETTING);
    // Not the receiver asked, or the connection changed meanwhile: nothing learned.
    if (mine !== epoch || device?.mac !== target.mac || snapshot.amp.speakers !== null) return void (mine === epoch && (speakersReading = false));
    const value = page?.status === 200 ? parseSetupValue(SPEAKER_SETTING, page.body) : null;
    const code = value && SPEAKER_CODES[value.value as keyof typeof SPEAKER_CODES];
    if (code) {
      speakersReading = false;
      return void update({ amp: { ...snapshot.amp, speakers: code } });
    }
    // The receiver may be busy or just waking: try again a few times.
    if (attempt < SPEAKER_READ_TRIES) setTimeout(() => void readSpeakers(attempt + 1, mine), SPEAKER_READ_GAP_MS);
    else speakersReading = false;
  }

  /** False if the receiver could not be asked or gave no usable answer. */
  async function refreshSettings(): Promise<boolean> {
    const target = device;
    if (!target || snapshot.link !== 'connected') return false;
    const mine = epoch;
    const seq = ++settingsIssued;
    const value = await readNetworkControl(transport, target);
    if (mine !== epoch || !value) return false;
    if (seq < settingsApplied) return true;
    settingsApplied = seq;
    update({ networkControl: value });
    return true;
  }

  /**
   * The receiver's identity is verified before every connection attempt, so that another one that
   * took over a stored address is never controlled by mistake.
   */
  function link() {
    if (!running || !device) return;
    disconnect();
    const mine = epoch;
    const target = device;
    update({ link: hadLink ? 'reconnecting' : 'connecting', device: target });
    /** Another receiver answers at our address: keep checking, but never connect to it. */
    let stranger = false;
    connection = connect(
      transport,
      target.host,
      target.telnetPort,
      {
        async authorize() {
          const checked = await verify(transport, target, options);
          if (mine !== epoch || !checked) return false;
          stranger = checked.mac !== target.mac;
          return !stranger;
        },
        status(status) {
          if (mine !== epoch) return;
          session++;
          if (status === 'connected') {
            hadLink = true;
            // It may never be announced or swept, and still belongs in the list.
            found.set(device!.mac, device!);
            update({ link: status, devices: [...found.values()] });
            void refreshSettings();
            if (snapshot.setup.loaded) void refreshSetup();
            speakersReading = false;
            void readSpeakers();
          } else {
            // A stale level must never be used for a ceiling check after reconnecting.
            guard.reset();
            zone2Guard.reset();
            update({
              link: stranger ? 'searching' : hadLink ? 'reconnecting' : 'connecting',
              amp: { ...snapshot.amp, volume: null, muted: null, zone2: emptyZone2(), settings: {}, speakers: null },
            });
          }
        },
        event(event) {
          if (mine !== epoch) return;
          if (event.type === 'volume') {
            guard.confirm(event.value);
            volumeReports++;
            volumeAt = Date.now();
          }
          if (event.type === 'zone2Volume') {
            zone2Guard.confirm(event.value);
            zone2Fresh?.();
          }
          // Zone 2 may have changed while the receiver was in standby.
          if (event.type === 'power' && event.on && snapshot.amp.speakers === null) void readSpeakers();
          if (event.type === 'power' && event.on && snapshot.amp.power === false && (device?.zones ?? 1) >= 2) {
            zone2Guard.reset();
            connection?.send('Z2?');
            connection?.send('Z2MU?');
          }
          update({ amp: reduce(snapshot.amp, event) });
        },
      },
      timing,
    );
  }

  function remember(next: Device) {
    device = next;
    storage.set(STORAGE_DEVICE, JSON.stringify(next));
  }

  function choose(next: Device) {
    const changed = next.mac !== device?.mac;
    const same = !changed && next.host === device?.host && next.telnetPort === device.telnetPort;
    remember(next);
    if (same && snapshot.link === 'connected') return;
    if (changed) hadLink = false;
    if (changed) update({ amp: emptyState(), link: 'searching', device: next, networkControl: null, setup: { values: {}, locked: false, loaded: false, failed: false } });
    link();
  }

  function chooseTheOnlyOne() {
    if (running && !device && found.size === 1) choose([...found.values()][0]!);
  }

  function onDevice(answer: Device, via: 'bonjour' | 'sweep') {
    // The sweep learns no names: keep the one the receiver was announced with.
    const before = found.get(answer.mac) ?? (device?.mac === answer.mac ? device : undefined);
    const d = via === 'sweep' && before ? { ...answer, name: before.name, setupPort: before.setupPort } : answer;
    found.set(d.mac, d);
    update({ devices: [...found.values()], browseError: null });
    if (!device) {
      // Give a second receiver a moment to answer before choosing automatically. A sweep takes much
      // longer than that to reach every address, so its finds are only chosen once it has finished.
      if (via === 'bonjour') setTimeout(chooseTheOnlyOne, 800);
    } else if (d.mac === device.mac) {
      const moved = d.host !== device.host || d.telnetPort !== device.telnetPort;
      // A working link is left alone, even if the receiver also answers on a second address.
      if (moved && snapshot.link === 'connected') return;
      remember(d);
      if (moved || !connection) link();
      else update({ device: d });
    }
  }

  function start() {
    if (running) return;
    running = true;
    discovery = discover(
      transport,
      {
        device: onDevice,
        error: (browseError) => update({ browseError }),
        sweepDone: chooseTheOnlyOne,
        needsSweep: () => snapshot.link !== 'connected' || choosing,
      },
      options,
    );
    link();
  }

  /** Call when the app goes to the background or loses the network. */
  function stop() {
    running = false;
    hadLink = false;
    // Kept so that a receiver that left the network in standby is still explained on return.
    const leftInStandby = snapshot.networkControl === 'off-in-standby' && snapshot.amp.power === false;
    const { power, mainZone, sourceNames, sourceUsed } = snapshot.amp;
    discovery?.stop();
    discovery = null;
    disconnect();
    found.clear();
    update({ link: 'searching', devices: [], browseError: null, amp: { ...emptyState(), sourceNames, sourceUsed, ...(leftInStandby && { power, mainZone }) } });
  }

  /**
   * The level can have been changed at the receiver while Zone 2 was off. Zone 2 is only turned on after
   * a level has been reported anew (the answer to this read) and is within the limit.
   */
  async function turnZone2On(): Promise<'sent' | 'loud' | 'unavailable'> {
    const mine = session;
    // Replies arrive asynchronously, so the waiter can be set up after sending.
    if (!command('Z2?')) return 'unavailable';
    const ok = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), ZONE2_READ_MS);
      zone2Fresh = () => {
        clearTimeout(timer);
        resolve(true);
      };
    });
    zone2Fresh = null;
    if (!ok || mine !== session || !zone2Reachable()) return 'unavailable';
    const { volume } = snapshot.amp.zone2;
    if (volume === null) return 'unavailable';
    if (volume > snapshot.ceiling) return 'loud';
    return command('Z2ON') ? 'sent' : 'unavailable';
  }

  const command = (c: string) => snapshot.link === 'connected' && !!connection?.send(c);
  /** Settings are only changed while the main zone is on. */
  const control = (c: string) => !isStandby(snapshot.amp) && command(c);
  /** Zone 2 works while the main zone is off, but not while the whole receiver is in standby. */
  const zone2Reachable = () =>
    (snapshot.device?.zones ?? 1) >= 2 && snapshot.link === 'connected' && snapshot.amp.power !== false;
  const zone2Control = (c: string) => zone2Reachable() && snapshot.amp.zone2.on === true && command(c);

  return {
    start,
    stop,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getSnapshot: () => snapshot,

    stepVolume(direction: 1 | -1, repeat = false): StepResult {
      if (snapshot.link !== 'connected' || isStandby(snapshot.amp)) return 'unavailable';
      // During a Smart Select recall a step would unmute at whatever level the preset brings.
      if (smartSelecting) return 'unavailable';
      // A step unmutes the receiver: while muted (or not known to be unmuted) above the limit that would bring back a loud level.
      if (snapshot.amp.muted !== false && snapshot.amp.volume !== null && snapshot.amp.volume > snapshot.ceiling) return 'muted';
      const result = guard.request({
        direction,
        repeat,
        confirmed: snapshot.amp.volume,
        max: snapshot.amp.volumeMax,
        ceiling: snapshot.ceiling,
      });
      if (result === 'send') command(direction === 1 ? 'MVUP' : 'MVDOWN');
      if (result === 'stale') command('MV?');
      return result;
    },
    releaseVolume: () => guard.release(),

    stepZone2Volume(direction: 1 | -1, repeat = false): StepResult {
      if (!zone2Reachable() || snapshot.amp.zone2.on !== true) return 'unavailable';
      // A step also unmutes Zone 2 (observed): not while it is muted above the limit.
      const { muted, volume } = snapshot.amp.zone2;
      if (muted !== false && (volume === null || volume > snapshot.ceiling)) return 'unavailable';
      const result = zone2Guard.request({
        direction,
        repeat,
        confirmed: snapshot.amp.zone2.volume,
        // The receiver does not report a Zone 2 maximum; 98 is the top of its scale.
        max: 98,
        ceiling: snapshot.ceiling,
      });
      if (result === 'send') command(direction === 1 ? 'Z2UP' : 'Z2DOWN');
      if (result === 'stale') command('Z2?');
      return result;
    },
    releaseZone2Volume: () => zone2Guard.release(),
    toggleZone2Mute() {
      const { muted, volume } = snapshot.amp.zone2;
      if (muted === null) return false;
      // Unmuting brings back the level it was left at: not above the limit.
      if (muted && (volume === null || volume > snapshot.ceiling)) return false;
      return zone2Control(muted ? 'Z2MUOFF' : 'Z2MUON');
    },
    /** One step of a tone or level setting. The receiver stops at its own limits. */
    stepSetting(id: string, direction: 1 | -1): boolean {
      const def = settingById(id);
      const value = Number(snapshot.amp.settings[id]);
      if (def?.kind !== 'stepper' || !Number.isFinite(value)) return false;
      if (direction === 1 ? value + def.step > def.max : value - def.step < def.min) return false;
      return control(direction === 1 ? def.up : def.down);
    },
    chooseSetting(id: string, value: string): boolean {
      const def = settingById(id);
      const option = def?.kind === 'choice' ? def.options.find((o) => o.value === value) : undefined;
      return !!option && control(option.command);
    },
    setZone2Source: (code: string) => (ZONE2_SOURCES as readonly string[]).includes(code) && zone2Control(`Z2${code}`),
    /**
     * Zone 2 comes on at the level it was last left at, and mute cannot be set while it is off. So it is
     * only turned on when that level is known and within the limit: 'loud' otherwise.
     */
    async setZone2Power(on: boolean): Promise<'sent' | 'loud' | 'unavailable'> {
      if (!zone2Reachable()) return 'unavailable';
      if (!on) return command('Z2OFF') ? 'sent' : 'unavailable';
      // One turn-on at a time: a second tap shares the first one's answer.
      zone2TurningOn ??= turnZone2On().finally(() => (zone2TurningOn = null));
      return zone2TurningOn;
    },
    toggleMute: () => {
      if (snapshot.amp.muted === null || (smartSelecting && snapshot.amp.muted)) return false;
      // Unmuting must not bring back a level above the limit (a muted receiver can sit above it, e.g. after a Smart Select).
      if (snapshot.amp.muted && (snapshot.amp.volume === null || snapshot.amp.volume > snapshot.ceiling)) return false;
      return control(snapshot.amp.muted ? 'MUOFF' : 'MUON');
    },
    setPower: (on: boolean) => command(on ? 'ZMON' : 'ZMOFF'),
    setSource: (code: string) => snapshot.inputs.some((i) => i.code === code) && control(`SI${code}`),
    recallSmartSelect,
    setSpeakers: (code: string) => ['SPA', 'SPB', 'A+B'].includes(code) && control(`PSFRONT ${code}`),
    setSoundMode: (code: string) => /^[A-Z ]{1,20}$/.test(code) && control(`MS${code}`),
    selectDevice: choose,

    refreshSetup,

    /**
     * Changes one listed setting. Only while the main zone is on, only on the receiver that was chosen, and
     * only a value the list offers. 'unavailable' if nothing was sent.
     */
    /** One change at a time: a second one is not started while the first is being written and read back. */
    changeSetup(id: string, value: string): Promise<SetupResult | 'unavailable'> {
      if (setupChanging) return Promise.resolve('unavailable');
      setupChanging = changeSetupNow(id, value).finally(() => (setupChanging = null));
      return setupChanging;
    },
    refreshSettings,

    /** While the list is shown, the network is searched for other receivers too. */
    setChoosing(value: boolean) {
      choosing = value;
      if (value) discovery?.sweepNow();
    },

    /**
     * Turns the main zone off, unless that might put the receiver out of the app's reach: then 'ask',
     * or 'ask-unknown' if the receiver's setting could not be read just now.
     * 'dropped' if the connection or the receiver changed while it was being read.
     */
    async turnOff(): Promise<'sent' | 'ask' | 'ask-unknown' | 'dropped'> {
      if (snapshot.link !== 'connected' || isStandby(snapshot.amp)) return 'dropped';
      const mine = session;
      // Read every time: it can be changed in the receiver's own menu.
      const read = await refreshSettings();
      if (mine !== session || isStandby(snapshot.amp)) return 'dropped';
      if (snapshot.networkControl === 'off-in-standby') return 'ask';
      // An older answer is not trusted for this: the setting may have been changed since.
      if (!read) return 'ask-unknown';
      return command('ZMOFF') ? 'sent' : 'dropped';
    },

    /** Answers whether the connection is still the one that exists now. */
    sameConnection() {
      const mine = session;
      return () => mine === session;
    },

    /** Sets Network Control to "Always On" on the receiver, so that it can be woken from standby. */
    async keepReachable(): Promise<SetupResult | 'unreachable'> {
      const target = device;
      if (!target || snapshot.link !== 'connected') return 'unreachable';
      // Never write to a different receiver that took over the address.
      const checked = await verify(transport, target, options);
      if (checked?.mac !== target.mac || device?.mac !== target.mac) return 'unreachable';
      const result = await setAlwaysOn(transport, target);
      if (result === 'ok' && device?.mac === target.mac) {
        settingsApplied = ++settingsIssued;
        update({ networkControl: 'always-on' });
      }
      return result;
    },

    setCeiling(value: number) {
      const ceiling = Math.min(98, Math.max(30, Math.round(value)));
      storage.set(STORAGE_CEILING, String(ceiling));
      update({ ceiling });
    },

    /** Manual entry. Returns false if no receiver answers at that address. */
    async addByAddress(host: string): Promise<boolean> {
      const d = await verify(transport, { host: host.trim() }, options);
      if (!d) return false;
      found.set(d.mac, d);
      update({ devices: [...found.values()] });
      choose(d);
      return true;
    },
  };
}

export type Controller = ReturnType<typeof createController>;
