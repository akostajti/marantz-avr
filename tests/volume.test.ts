import { describe, expect, it } from 'vitest';
import { createVolumeGuard } from '../src/core/volume';

const setup = () => {
  let t = 0;
  const guard = createVolumeGuard(() => t);
  const up = (confirmed: number | null, repeat = false) =>
    guard.request({ direction: 1, repeat, confirmed, max: 98, ceiling: 60 });
  const down = (confirmed: number) => guard.request({ direction: -1, repeat: true, confirmed, max: 98, ceiling: 60 });
  return { guard, up, down, advance: (ms: number) => (t += ms) };
};

describe('volume guard', () => {
  it('does nothing while the level is unknown', () => {
    expect(setup().up(null)).toBe('unavailable');
  });

  it('never has more than two unconfirmed steps', () => {
    const { up } = setup();
    expect([up(40), up(40), up(40)]).toEqual(['send', 'send', 'busy']);
  });

  it('will not go up again until an unanswered raise is read back', () => {
    const { guard, up, down, advance } = setup();
    up(40);
    advance(1001);
    expect(up(40)).toBe('stale');
    expect(down(40)).toBe('send');
    guard.confirm(40);
    expect(up(40)).toBe('send');
  });

  it('frees a slot when the receiver confirms', () => {
    const { guard, up } = setup();
    guard.confirm(40);
    up(40);
    up(40);
    guard.confirm(40.5);
    expect(up(40.5)).toBe('send');
  });

  it('stops a held button at the ceiling, counting steps in flight', () => {
    const { up } = setup();
    expect(up(59.5, true)).toBe('send');
    expect(up(59.5, true)).toBe('limit');
  });

  it('lets one deliberate tap through after stopping a held button', () => {
    const { up, advance } = setup();
    expect(up(60, true)).toBe('limit');
    advance(400);
    expect(up(60)).toBe('send');
  });

  it('counts the gap from letting go of a held button', () => {
    const { guard, up, advance } = setup();
    expect(up(60, true)).toBe('limit');
    advance(2000);
    guard.release();
    advance(150);
    expect(up(60)).toBe('limit');
    guard.release();
    advance(400);
    expect(up(60)).toBe('send');
  });

  it('still takes the confirming tap after a long hold', () => {
    const { guard, up, advance } = setup();
    up(60, true);
    advance(6000);
    guard.release();
    advance(400);
    expect(up(60)).toBe('send');
  });

  it('does not reopen the window for a release that comes much later', () => {
    const { guard, up, advance } = setup();
    up(60);
    advance(60_000);
    guard.release();
    advance(400);
    expect(up(60)).toBe('limit');
  });

  it('needs a second deliberate tap to pass the ceiling', () => {
    const { up, advance } = setup();
    expect(up(60)).toBe('limit');
    advance(100);
    expect(up(60)).toBe('limit');
    advance(400);
    expect(up(60)).toBe('send');
    advance(500);
    expect(up(60.5, true)).toBe('limit');
    advance(6000);
    expect(up(60.5)).toBe('stale');
  });

  it('never blocks turning down', () => {
    expect(setup().down(90)).toBe('send');
  });

  it('respects the receiver maximum', () => {
    const { up, advance } = setup();
    up(98);
    advance(100);
    expect(up(98)).toBe('max');
  });
});
