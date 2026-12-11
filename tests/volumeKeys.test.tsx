// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StepResult } from '../src/core/volume';
import { VolumeKeys } from '../src/ui/VolumeKeys';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function hold(result: StepResult = 'send') {
  const onStep = vi.fn((): StepResult => result);
  const props = { muted: false, onStep, onRelease: vi.fn(), onMute: () => {} };
  const view = render(<VolumeKeys active {...props} />);
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Volume up' }), { button: 0 });
  return { onStep, view, props };
}

describe('holding a volume key', () => {
  it('repeats at most four times a second and ends on release', () => {
    const { onStep, props } = hold();
    vi.advanceTimersByTime(1450);
    expect(onStep).toHaveBeenCalledTimes(6);
    fireEvent.pointerUp(screen.getByRole('button', { name: 'Volume up' }));
    vi.advanceTimersByTime(2000);
    expect(onStep).toHaveBeenCalledTimes(6);
    expect(props.onRelease).toHaveBeenCalled();
  });

  it('ends when the keys leave the screen', () => {
    const { onStep, view } = hold();
    view.unmount();
    vi.advanceTimersByTime(3000);
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  it('ends when the connection goes', () => {
    const { onStep, view, props } = hold();
    view.rerender(<VolumeKeys active={false} {...props} />);
    vi.advanceTimersByTime(3000);
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  it('does not turn a held Enter into repeated taps', () => {
    render(<VolumeKeys active muted={false} onStep={() => 'send'} onRelease={() => {}} onMute={() => {}} />);
    const key = screen.getByRole('button', { name: 'Volume up' });
    // fireEvent returns false when the default (the click) was prevented.
    expect(fireEvent.keyDown(key, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(key, { key: 'Enter', repeat: true })).toBe(false);
  });

  it('ends at a limit', () => {
    const { onStep } = hold('limit');
    vi.advanceTimersByTime(3000);
    expect(onStep).toHaveBeenCalledTimes(1);
  });
});
