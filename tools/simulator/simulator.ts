/** Fake Marantz NR1200. Behaviour marked "assumed" in docs/protocol-notes.md has not been observed on a real amp. */
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net';
import { ZONE2_SOURCES } from '../../src/core/protocol';
import { SETTINGS } from '../../src/core/settings';
import { SETUP_SETTINGS } from '../../src/core/setupSettings';
import { GET_NETWORK_CONTROL, SET_ALWAYS_ON } from '../../src/core/setup';

const fixture = readFileSync(new URL('./fixtures/Deviceinfo.xml', import.meta.url), 'utf8');

export interface SimOptions {
  httpPort?: number;
  telnetPort?: number;
  mac?: string;
}

const formatVolume = (v: number) => {
  const whole = Math.floor(v).toString().padStart(2, '0');
  return v % 1 ? `${whole}5` : whole;
};

export async function startSimulator(options: SimOptions = {}) {
  const state = {
    /** Fault: MU? gets no answer, so the app does not know whether it is muted. */
    muteUnanswered: false,
    /** Front speakers: 'SPA' | 'SPB' | 'A+B'. */
    speakers: 'SPA',
    power: true,
    zone: true,
    volume: 47,
    muted: false,
    source: 'TV',
    soundMode: 'STEREO',
    mac: options.mac ?? '000000000001',
    /** '1' Always On, '2' Off In Standby. */
    networkControl: '1' as '1' | '2',
    setupLocked: false,
    /** Observed on the NR1200: volume steps by 1, mute only works while on, TV/AUX1/MPLAY/GAME are refused. */
    zone2: { on: false, volume: 16, muted: false, source: 'SAT/CBL' },
    /** Setup-page settings (as on the NR1200: Dynamic EQ and Dynamic Volume are greyed out while MultEQ is off). */
    audysseySetUp: true,
    setup: { multeq: '4', dynamiceq: '2', reflevel: '0', dynvol: '4', lipsync: '1', volumelimit: '1', osdvolume: '1', osdinfo: '1', osdnowplaying: '1' } as Record<string, string>,
    /** Telnet settings as the receiver reports them: levels as numbers, choices as option codes. */
    settings: { bass: 50, treble: 50, sub: 50, mdax: 'OFF', sleep: 'OFF', dimmer: 'BRI', eco: 'OFF', autostandby: '15M' } as Record<string, number | string>,
  };
  const settingLine = (id: string) => {
    const v = state.settings[id]!;
    const level = typeof v === 'number' ? formatVolume(v) : v;
    return { bass: `PSBAS ${level}`, treble: `PSTRE ${level}`, sub: `CVSW ${level}`, mdax: `PSMDAX ${v}`, sleep: `SLP${v}`, dimmer: `DIM ${v}`, eco: `ECO${v}`, autostandby: `STBY${v}` }[id]!;
  };
  const names: Record<string, string> = {
    BD: 'Blu-ray/DVD',
    TV: 'TV Audio',
    'SAT/CBL': 'Streamer',
    MPLAY: 'Media Player',
    GAME: 'Game',
    AUX1: 'AUX',
    CD: 'CD',
    PHONO: 'Phono',
  };
  const used: Record<string, string> = Object.fromEntries(
    [...Object.keys(names), 'TUNER', 'NET'].map((c) => [c, 'USE']),
  );
  const clients = new Set<Socket>();
  /** Every command received, for assertions. */
  const log: string[] = [];
  let silent = false;
  let split = false;
  let httpSilent = false;
  /** True while the receiver is off the network (standby with Network Control "Off In Standby"). */
  let gone = false;
  const httpLog: string[] = [];
  /** Keeps split writes in order. */
  let tail = Promise.resolve();

  const write = (socket: Socket, line: string) => {
    if (silent) return;
    const data = `${line}\r`;
    if (!split) return void socket.write(data);
    tail = tail.then(
      () =>
        new Promise((done) => {
          socket.write(data.slice(0, 2));
          setTimeout(() => {
            socket.write(data.slice(2));
            done();
          }, 1);
        }),
    );
  };
  const push = (...lines: string[]) => clients.forEach((c) => lines.forEach((l) => write(c, l)));

  const volumeLine = () => `MV${formatVolume(state.volume)}`;
  function enterStandby() {
    if (state.networkControl !== '2') return;
    // Observed: the receiver says it is in standby, then drops off the network.
    setTimeout(() => {
      if (state.power) return;
      gone = true;
      clients.forEach((c) => c.destroy());
    }, 100);
  }
  const powerLine = () => (state.power ? 'PWON' : 'PWSTANDBY');
  const zoneLine = () => (state.zone ? 'ZMON' : 'ZMOFF');

  const z2Power = () => (state.zone2.on ? 'Z2ON' : 'Z2OFF');
  const z2Volume = () => `Z2${formatVolume(state.zone2.volume)}`;
  const queries: Record<string, () => string[]> = {
    'PW?': () => [powerLine(), ...(state.zone2.on ? ['Z2ON'] : [])],
    'Z2?': () => [z2Power(), `Z2${state.zone2.source}`, z2Volume(), 'SVOFF'],
    'Z2MU?': () => [state.zone2.muted ? 'Z2MUON' : 'Z2MUOFF'],
    'ZM?': () => [zoneLine()],
    'MV?': () => [volumeLine(), 'MVMAX 98'],
    'MU?': () => (state.muteUnanswered ? [] : [state.muted ? 'MUON' : 'MUOFF']),
    'SI?': () => [`SI${state.source}`, 'SVOFF'],
    'MS?': () => [`MS${state.soundMode}`, 'PSDRC OFF', 'PSLFE 00', settingLine('bass'), settingLine('treble')],
    ...Object.fromEntries(SETTINGS.filter((d) => d.query !== 'CV?').map((d) => [d.query, () => [settingLine(d.id)]])),
    'CV?': () => ['CVSW ON', settingLine('sub'), 'CVEND', 'MVMAX 98'],
    'NSFRN ?': () => ['NSFRN Marantz NR1200'],
    'SSFUN ?': () => [...Object.entries(names).map(([c, n]) => `SSFUN${c} ${n.padEnd(16)}`), 'SSFUN END'],
    'SSSOD ?': () => [...Object.entries(used).map(([c, u]) => `SSSOD${c} ${u}`), 'SSSOD END'],
  };

  function handle(command: string) {
    log.push(command);
    const query = queries[command];
    // Observed: replies go to every connection, not only the one that asked.
    if (query) return push(...query());
    if (command === 'ZMON') {
      state.power = state.zone = true;
      return push(powerLine(), zoneLine());
    }
    if (command === 'ZMOFF') {
      state.zone = false;
      // Observed: with Zone 2 on, the receiver as a whole stays on.
      state.power = state.zone2.on;
      push(zoneLine(), powerLine());
      return state.power ? undefined : enterStandby();
    }
    if (!state.power) return;
    // Observed: a recall changes the source and leaves mute alone; here preset 2 also carries a volume.
    if (/^MSSMART[1-4]$/.test(command)) {
      const preset = { 1: { source: 'SAT/CBL' }, 2: { source: 'BD', volume: 80 }, 3: { source: 'CD' }, 4: { source: 'NET' } }[Number(command.slice(7)) as 1 | 2 | 3 | 4];
      state.source = preset.source;
      if ('volume' in preset) state.volume = preset.volume as number;
      return push(`SI${state.source}`, volumeLine());
    }
    if (command.startsWith('PSFRONT ') && ['SPA', 'SPB', 'A+B'].includes(command.slice(8))) {
      state.speakers = command.slice(8);
      return push(`SSFRSDST ${state.speakers}`, `PSFRONT ${state.speakers}`);
    }
    for (const def of SETTINGS) {
      if (def.kind === 'stepper' && (command === def.up || command === def.down)) {
        const current = state.settings[def.id] as number;
        const next = current + (command === def.up ? def.step : -def.step);
        // Observed: at its limit the receiver does not answer.
        if (next < def.min || next > def.max) return;
        state.settings[def.id] = next;
        return push(settingLine(def.id));
      }
      const option = def.kind === 'choice' ? def.options.find((o) => o.command === command) : undefined;
      if (option) {
        state.settings[def.id] = option.value;
        return push(settingLine(def.id));
      }
    }
    if (command === 'Z2ON' || command === 'Z2OFF') {
      state.zone2.on = command === 'Z2ON';
      return push(command);
    }
    if (command === 'Z2UP' || command === 'Z2DOWN') {
      if (!state.zone2.on) return;
      state.zone2.volume = Math.min(98, Math.max(0, state.zone2.volume + (command === 'Z2UP' ? 1 : -1)));
      // Observed: changing the volume also unmutes Zone 2.
      if (state.zone2.muted) {
        state.zone2.muted = false;
        return push(z2Volume(), 'Z2MUOFF');
      }
      return push(z2Volume());
    }
    if (command === 'Z2MUON' || command === 'Z2MUOFF') {
      if (!state.zone2.on) return;
      state.zone2.muted = command === 'Z2MUON';
      return push(command);
    }
    if (command.startsWith('Z2') && state.zone2.on && (ZONE2_SOURCES as readonly string[]).includes(command.slice(2))) {
      state.zone2.source = command.slice(2);
      return push(command);
    }
    if (command === 'MVUP' || command === 'MVDOWN') {
      state.volume = Math.min(98, Math.max(0, state.volume + (command === 'MVUP' ? 0.5 : -0.5)));
      // Observed on the NR1200: a step also unmutes.
      const unmuted = state.muted;
      state.muted = false;
      return push(volumeLine(), ...(unmuted ? ['MUOFF'] : []));
    }
    if (command === 'MUON' || command === 'MUOFF') {
      state.muted = command === 'MUON';
      return push(command);
    }
    if (command.startsWith('SI') && used[command.slice(2)]) {
      state.source = command.slice(2);
      return push(command);
    }
    if (['MSSTEREO', 'MSDIRECT', 'MSPURE DIRECT'].includes(command)) {
      state.soundMode = command.slice(2);
      return push(command);
    }
  }

  const telnet = createTcpServer((socket) => {
    if (gone) return void socket.destroy();
    clients.add(socket);
    socket.setEncoding('utf8');
    let buffer = '';
    socket.on('data', (d) => {
      const parts = (buffer + String(d)).split('\r');
      buffer = parts.pop() ?? '';
      parts.forEach(handle);
    });
    socket.on('error', () => {});
    socket.on('close', () => clients.delete(socket));
  });

  const http = createHttpServer((req, res) => {
    if (silent || httpSilent) return;
    if (gone) return void req.socket.destroy();
    httpLog.push(req.url ?? '');
    const url = new URL(req.url ?? '/', 'http://x');
    const section = /^\/ajax\/(\w+)\/(get|set)_config$/.exec(url.pathname);
    if (section && section[1] !== 'network') {
      const type = Number(url.searchParams.get('type'));
      if (section[2] === 'set') {
        if (state.setupLocked) return void res.writeHead(423).end();
        const m = /^((?:<\w+>)+)(\w+)((?:<\/\w+>)+)$/.exec(url.searchParams.get('data') ?? '');
        const tags = m ? [...m[1]!.matchAll(/<(\w+)>/g)].map((x) => x[1]) : [];
        const setting = m && SETUP_SETTINGS.find((s) => s.section === section[1] && s.type === type && s.write.join() === tags.join());
        if (!setting || !m) return void res.writeHead(400).end();
        state.setup[setting.id] = m[2]!;
        return void res.writeHead(200).end();
      }
      if (state.setupLocked) return void res.writeHead(423).end();
      const off = state.setup.multeq === '4';
      const body =
        section[1] === 'speakers' && type === 8
          ? `<FrontSpeaker>${{ SPA: 1, SPB: 2, 'A+B': 3 }[state.speakers]}</FrontSpeaker>`
          : section[1] === 'video' && type === 7
          ? `<OnScreenDisplay><Volume>${state.setup.osdvolume}</Volume><Info>${state.setup.osdinfo}</Info><NowPlaying>${state.setup.osdnowplaying}</NowPlaying></OnScreenDisplay>`
          : section[1] === 'audio' && type === 7
            ? `<Volume><Scale>1</Scale><Limit>${state.setup.volumelimit}</Limit><PowerOnLevel>99</PowerOnLevel><MuteLevel>1</MuteLevel></Volume>`
            : type === 9
          ? `<Audyssey><Setup>${state.audysseySetUp ? 1 : 2}</Setup><MultEQ group="3" display="3">${state.setup.multeq}</MultEQ><DynamicEQ display="${off ? 2 : 3}">${state.setup.dynamiceq}</DynamicEQ><ReferenceLevelOffset display="${off ? 1 : 3}">${state.setup.reflevel}</ReferenceLevelOffset><DynamicVolume display="${off ? 2 : 3}">${state.setup.dynvol}</DynamicVolume></Audyssey>`
          : type === 6
            ? `<AudioDelay><AutoLipSync>${state.setup.lipsync}</AutoLipSync><Adjust>0</Adjust></AudioDelay>`
            : null;
      if (body === null) return void res.writeHead(500).end();
      return void res.writeHead(200, { 'content-type': 'text/xml' }).end(`<?xml version="1.0" encoding="utf-8"?>${body}`);
    }
    if (req.url === GET_NETWORK_CONTROL || req.url === SET_ALWAYS_ON) {
      const write = req.url === SET_ALWAYS_ON;
      if (write && state.setupLocked) return void res.writeHead(423).end();
      if (write) state.networkControl = '1';
      const body = write ? '' : `<?xml version="1.0"?><NetworkControl><Control>${state.networkControl}</Control></NetworkControl>`;
      return void res.writeHead(200, { 'content-type': 'text/xml' }).end(body);
    }
    if (req.url !== '/goform/Deviceinfo.xml') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/xml' }).end(fixture.replace('000000000001', state.mac));
  });

  const listen = (server: typeof telnet | typeof http, port: number) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
    });
  const telnetPort = await listen(telnet, options.telnetPort ?? 0);
  const httpPort = await listen(http, options.httpPort ?? 0);

  return {
    host: '127.0.0.1',
    telnetPort,
    httpPort,
    state,
    log,
    httpLog,
    clientCount: () => clients.size,
    /** Change made with the physical remote. */
    remoteVolume(v: number) {
      state.volume = v;
      push(volumeLine());
    },
    /** Zone 2 level changed with the physical remote. */
    remoteZone2Volume(v: number) {
      state.zone2.volume = v;
      push(z2Volume());
    },
    remoteStandby() {
      state.power = state.zone = state.zone2.on = false;
      push(zoneLine(), powerLine(), z2Power());
      enterStandby();
    },
    /** Switched on at the receiver itself. */
    remoteWake() {
      gone = false;
      state.power = state.zone = true;
      push(powerLine(), zoneLine());
    },
    dropClients: () => clients.forEach((c) => c.destroy()),
    setSilent: (v: boolean) => void (silent = v),
    setHttpSilent: (v: boolean) => void (httpSilent = v),
    setSplitWrites: (v: boolean) => void (split = v),
    garbage: () => clients.forEach((c) => c.write('\u0000ÿ<<nonsense>>\rMVabc\r' + 'x'.repeat(9000))),
    async close() {
      clients.forEach((c) => c.destroy());
      http.closeAllConnections();
      await Promise.all([new Promise((r) => telnet.close(r)), new Promise((r) => http.close(r))]);
    },
  };
}

export type Simulator = Awaited<ReturnType<typeof startSimulator>>;
