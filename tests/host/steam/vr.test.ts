// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HAPTIC, haptic, onCursor, steamKeyboardStyle } from '../../../src/host/steam/vr.js';

describe('steamKeyboardStyle', () => {
  it('reads colours from the stock keys, skipping transparent ones', () => {
    document.body.innerHTML = '<div class="Layout_x" style="background: rgb(35, 38, 46)">'
      + '<div data-key="a"><div style="background: rgb(14, 20, 27); color: rgb(255, 255, 255)"></div></div>'
      + '<div data-key="Shift"><div style="background: rgba(0, 0, 0, 0)"></div></div></div>';
    const { colors } = steamKeyboardStyle(window);
    expect(colors).toEqual({ surface: '#23262e', key: '#0e141b', keyText: '#ffffff' });
  });

  it('returns nothing on a page without Steam keys', () => {
    document.body.innerHTML = '';
    expect(steamKeyboardStyle(window).colors).toEqual({});
  });
});

type Move = (hand: number, active: unknown, x: number, y: number) => void;

/** A popup window with Steam's OpenVR calls, recording haptics; `move` sends a laser report as Steam does. */
const steamWindow = () => {
  const calls: unknown[][] = [];
  let move: Move = () => {};
  let unregistered = false;
  const win = Object.assign(new EventTarget(), { SteamClient: { OpenVR: {
    TriggerOverlayHapticEffect: (...args: unknown[]) => calls.push(args),
    VROverlay: { RegisterForCursorMovement: (fn: Move) => { move = fn; return { unregister: () => { unregistered = true; } }; } },
  } } }) as unknown as Window;
  return { win, calls, move: (...args: Parameters<Move>) => move(...args), unregistered: () => unregistered };
};

describe('haptic and onCursor', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('call Steam when it has the calls, and do nothing otherwise', () => {
    const { win, calls, move, unregistered } = steamWindow();
    haptic(win, HAPTIC.enter, 1);
    expect(calls).toEqual([[1, 1]]);
    const seen: unknown[] = [];
    const stop = onCursor(win, (laser) => seen.push(laser));
    move(0, true, 284, 103); // as measured on the Frame: (hand, active, x, y)
    move(1, true, Number.NaN, 5); // no position
    expect(seen).toEqual([{ x: 284, y: 103, hand: 0, active: true, own: true }]);
    stop();
    expect(unregistered()).toBe(true);
    expect(() => { haptic({} as Window, 1, 0); onCursor({} as Window, () => {})(); }).not.toThrow();
  });

  /**
   * As measured on the Frame: Steam sends a report with `active` false from the hand whose trigger is
   * pressed or released, a few ms either side of the touch's start or end, at a meaningless point; the
   * touch itself has no hand. Laser 1 moves on the popup while laser 0's trigger holds the touch down.
   */
  describe('a press is the hand whose trigger it is', () => {
    const lasers = () => {
      vi.useFakeTimers();
      const { win, move } = steamWindow();
      const seen: Record<number, boolean[]> = { 0: [], 1: [] };
      onCursor(win, ({ hand, active, own }) => { if (active) seen[hand]!.push(own); });
      const at = (type: string, ms = 0, id?: number): void => {
        vi.advanceTimersByTime(ms);
        const e = new Event(type);
        Object.defineProperty(e, 'changedTouches', { value: [{ identifier: id }] });
        win.dispatchEvent(e);
      };
      return { seen, at, move: (hand: number, active = true) => move(hand, active, 300, 40) };
    };

    it('its own report just before the touch starts', () => {
      const { seen, at, move } = lasers();
      move(1);
      move(0, false);
      at('touchstart', 2);
      move(1);
      move(0); // laser 0 takes over: two reports in a row
      move(0);
      move(0, false);
      at('touchend', 3);
      move(1);
      move(1);
      expect(seen).toEqual({ 0: [true], 1: [true, false, true] });
    });

    it('its own report just after the touch starts', () => {
      const { seen, at, move } = lasers();
      move(0, false); // laser 0's last release, long before
      at('touchstart', 1000);
      vi.advanceTimersByTime(2);
      move(1, false);
      move(0);
      move(1);
      move(1);
      expect(seen).toEqual({ 0: [false], 1: [true] });
    });

    it('its release ends it even when the touch end never reaches the window', () => {
      const { seen, at, move } = lasers();
      move(0, false);
      at('touchstart', 2);
      move(1);
      vi.advanceTimersByTime(150);
      move(0, false); // the release; the touch end went to a node no longer in the page
      move(1);
      expect(seen[1]).toEqual([false, true]);
    });

    it('another touch\'s end leaves it down (the first press\'s end coming after the second press)', () => {
      const { seen, at, move } = lasers();
      move(1, false);
      at('touchstart', 2, 1);
      move(0, false);
      at('touchstart', 2, 2);
      at('touchend', 50, 1);
      move(1);
      at('touchend', 50, 2);
      move(1);
      expect(seen[1]).toEqual([false, true]);
    });

    it('with no report of its own, every laser counts', () => {
      const { seen, at, move } = lasers();
      at('touchstart');
      move(0);
      move(1);
      move(1);
      expect(seen).toEqual({ 0: [true], 1: [true] });
    });
  });

  it('drop a lone report from the laser not being moved: it takes over only with two in a row', () => {
    const { win, move } = steamWindow();
    const seen: string[] = [];
    onCursor(win, ({ hand, active }) => seen.push(`${hand}${active ? '' : ' press'}`));
    const report = (hand: number, active = true) => move(hand, active, 300, 40);
    report(1);
    report(0, false); // laser 0's release, then its lone report, as measured on the Frame
    report(0);
    report(1);
    report(0);
    report(0);
    report(1);
    expect(seen).toEqual(['1', '0 press', '1', '0']);
  });
});
