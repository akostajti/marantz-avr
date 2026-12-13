/**
 * Volume safety. Only relative steps are ever sent, so no command can cause a jump.
 * Above the soft ceiling a held button stops, and going further needs deliberate separate taps.
 */
export const STEP = 0.5;
/** Zone 2 steps by 1 (observed on the NR1200). */
export const ZONE2_STEP = 1;
export const DEFAULT_CEILING = 60;
const MAX_PENDING = 2;
const PENDING_TIMEOUT_MS = 1000;
/** How long a warned user may keep tapping past the ceiling. */
export const ARM_MS = 5000;
/** A double tap must not count as the deliberate second tap. */
const CONFIRM_GAP_MS = 300;
/** Letting go later than this after the warning no longer counts: the user must be warned again. */
const HOLD_MAX_MS = 30_000;

/** 'stale': a step was never confirmed, so the level must be read again before going up. */
/** 'muted': muted (or not known to be unmuted) above the ceiling, where any step would bring the sound back. */
/** 'limit': the soft ceiling, which another tap can pass. 'max': the receiver's own maximum. */
export type StepResult = 'send' | 'muted' | 'limit' | 'max' | 'busy' | 'stale' | 'unavailable';

export interface StepRequest {
  direction: 1 | -1;
  /** True for auto-repeat while a button is held. */
  repeat: boolean;
  confirmed: number | null;
  max: number;
  ceiling: number;
}

export function createVolumeGuard(now: () => number = Date.now, step: number = STEP) {
  /** Sent but unconfirmed steps, oldest first. */
  let pending: { direction: 1 | -1; at: number }[] = [];
  let armedUntil = -Infinity;
  let warnedAt = -Infinity;
  /** True from a blocked press until the button is let go. */
  let blocked = false;
  /** Set when a raise was never confirmed: the real level may be higher than we think. */
  let stale = false;
  let last: number | null = null;

  return {
    request({ direction, repeat, confirmed, max, ceiling }: StepRequest): StepResult {
      if (confirmed === null) return 'unavailable';
      const t = now();
      const waiting = pending.filter((p) => t - p.at < PENDING_TIMEOUT_MS);
      if (pending.some((p) => p.direction === 1 && !waiting.includes(p))) stale = true;
      pending = waiting;
      if (direction === 1 && stale) return 'stale';
      if (pending.length >= MAX_PENDING) return 'busy';
      const expected = confirmed + step * pending.reduce((sum, p) => sum + p.direction, 0);
      if (direction === 1) {
        if (expected + step > max) return 'max';
        if (expected + step > ceiling) {
          // Stopping a held button is the warning: the next deliberate tap goes through.
          const armed = t <= armedUntil;
          armedUntil = t + ARM_MS;
          if (!armed) warnedAt = t;
          if (!armed || repeat || t - warnedAt < CONFIRM_GAP_MS) {
            blocked = true;
            return 'limit';
          }
        }
      } else {
        armedUntil = -Infinity;
      }
      blocked = false;
      pending.push({ direction, at: t });
      return 'send';
    },
    /** The gap before a confirming tap counts from letting go, not from when a hold hit the limit. */
    release() {
      if (!blocked) return;
      blocked = false;
      const t = now();
      if (t - warnedAt > HOLD_MAX_MS) return;
      warnedAt = t;
      // The window to confirm starts when the finger lifts, however long the button was held.
      armedUntil = t + ARM_MS;
    },
    /** Call for every volume reported by the receiver. */
    confirm(value: number) {
      if (last !== null && value !== last) {
        let steps = Math.round(Math.abs(value - last) / step);
        const direction = value > last ? 1 : -1;
        pending = pending.filter((p) => !(p.direction === direction && steps-- > 0));
      }
      last = value;
      stale = false;
    },
    reset() {
      pending = [];
      armedUntil = -Infinity;
      stale = false;
      blocked = false;
      last = null;
    },
  };
}
