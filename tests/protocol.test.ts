import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseDeviceInfo } from '../src/core/deviceinfo';
import { isLanHost } from '../src/core/net';
import { createLineSplitter, parseLine } from '../src/core/protocol';
import { emptyState, inputs, reduce } from '../src/core/state';

const apply = (lines: string[]) =>
  lines.reduce((s, l) => {
    const e = parseLine(l);
    return e ? reduce(s, e) : s;
  }, emptyState());

describe('parseLine', () => {
  it('reads whole and half volume steps', () => {
    expect(parseLine('MV47')).toEqual({ type: 'volume', value: 47 });
    expect(parseLine('MV475')).toEqual({ type: 'volume', value: 47.5 });
  });

  it('keeps the maximum apart from the level', () => {
    expect(parseLine('MVMAX 98')).toEqual({ type: 'volumeMax', value: 98 });
  });

  it('ignores replies that only look like state', () => {
    for (const line of ['SVOFF', 'MSSMART0', 'Z2CS ON', 'Z2PSBAS 50', 'Z2QUICK1', 'Z2MU', 'Z2', 'PSDELAY 000', 'MVabc', 'garbage', ''])
      expect(parseLine(line), line).toBeNull();
  });

  it('reads renamed and hidden inputs as captured from an NR1200', () => {
    const state = apply([
      'SSFUNSAT/CBL Streamer         ',
      'SSFUNTV TV Audio         ',
      'SSFUN END',
      'SSSODSAT/CBL USE',
      'SSSODTV USE',
      'SSSODCD DEL',
      'SSSOD END',
    ]);
    expect(inputs(state)).toEqual([
      { code: 'SAT/CBL', name: 'Streamer' },
      { code: 'TV', name: 'TV Audio' },
    ]);
  });

  it('never offers Bluetooth, even if the capability list or used sources name it', () => {
    const state = apply(['SSSODTV USE', 'SSSODBT USE', 'SSSOD END']);
    expect(inputs(state).map((i) => i.code)).toEqual(['TV']);
  });

  it('reads power, mute, source and sound mode', () => {
    const state = apply(['PWON', 'ZMOFF', 'MUON', 'SISAT/CBL', 'MSPURE DIRECT']);
    expect(state).toMatchObject({ power: true, mainZone: false, muted: true, source: 'SAT/CBL', soundMode: 'PURE DIRECT' });
  });
});

describe('line splitter', () => {
  it('joins partial chunks and drops a runaway line', () => {
    const lines: string[] = [];
    const push = createLineSplitter((l) => lines.push(l));
    push('PW');
    push('ON\rMV4');
    push('7\r');
    push('x'.repeat(5000));
    push('tail\rMUON\r');
    expect(lines).toEqual(['PWON', 'MV47', 'MUON']);
  });
});

describe('parseDeviceInfo', () => {
  const xml = readFileSync(new URL('../tools/simulator/fixtures/Deviceinfo.xml', import.meta.url), 'utf8');

  it('reads the captured capability file', () => {
    expect(parseDeviceInfo(xml)).toMatchObject({ mac: '000000000001', model: 'NR1200', zones: 2 });
    expect(parseDeviceInfo(xml)!.capabilityInputs).toContain('Bluetooth');
  });

  it('rejects anything else', () => {
    for (const body of ['', '<html>router login</html>', '<Device_Info></Device_Info>', 'x'.repeat(600_000)])
      expect(parseDeviceInfo(body)).toBeNull();
  });
});

describe('isLanHost', () => {
  it('accepts only private addresses', () => {
    for (const h of ['192.168.1.50', '10.0.0.2', '172.20.1.1', '169.254.3.3', 'Marantz-NR1200.local.'])
      expect(isLanHost(h), h).toBe(true);
    for (const h of ['8.8.8.8', '172.32.0.1', '127.0.0.1', 'example.com', '192.168.1.1@evil.com', '999.1.1.1', '010.0.0.1'])
      expect(isLanHost(h), h).toBe(false);
  });
});
