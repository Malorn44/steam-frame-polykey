// Laser hover and haptics through the keyboard popup's own SteamClient.OpenVR, as Steam's keyboard
// does: VROverlay.RegisterForCursorMovement((hand, active, x, y)), x/y in popup CSS px, and
// TriggerOverlayHapticEffect(effect, hand) with Steam's effects (ButtonEnter 1, ButtonLeave 2, Snap 3).
// Both are optional: without them there is no hover or haptic, and nothing else changes.
//
// Two lasers, as measured on the Frame (2026-12-03): Steam moves one laser at a time on the popup.
// Laser 1 takes over from laser 0 as soon as it is on it, and gripping a controller passes the pointer
// to the other. Each trigger press is one touch (one at a time, from either hand, with no hand on it),
// and only the laser moving gets touch moves. Each press and release also sends one report with
// `active` false from that hand, a few ms either side of the touch's start or end, at a point that
// means nothing: that is how a press's hand is known. The laser not being moved still sends a lone
// report now and then, at its own point, between two of the moving laser's (most often just after its
// release): it has not taken over, so it is dropped.

import type { ThemeColors } from '../../core/catalog.js';

export const HAPTIC = { enter: 1, leave: 2, snap: 3 } as const;

type OpenVR = {
  TriggerOverlayHapticEffect?: (effect: number, hand: number) => void;
  VROverlay?: { RegisterForCursorMovement?: (fn: (hand: number, flag: unknown, x: number, y: number) => void) => { unregister?: () => void } };
};

const openVr = (win: Window): OpenVR | undefined => {
  try {
    return (win as unknown as { SteamClient?: { OpenVR?: OpenVR } }).SteamClient?.OpenVR;
  } catch {
    return undefined;
  }
};

export const haptic = (win: Window, effect: number, hand: number): void => {
  try {
    openVr(win)?.TriggerOverlayHapticEffect?.(effect, hand);
  } catch {
    // No haptics; nothing else depends on them.
  }
};

/** A laser report. */
export interface Laser {
  readonly x: number;
  readonly y: number;
  readonly hand: number;
  /** False on a press's or release's own report (or the laser leaving): its point means nothing. */
  readonly active: boolean;
  /** False for another laser than the one whose trigger holds the touch down: it can only hover. */
  readonly own: boolean;
}

/** How near a press's own report comes to its touch's start (measured: within 5 ms). */
const MARK_MS = 50;

/** Follow the lasers over the popup; returns the unsubscribe. */
export const onCursor = (win: Window, fn: (laser: Laser) => void): (() => void) => {
  let marked: { hand: number; at: number } | null = null;
  // The touch down, and whose trigger it is; another touch's end leaves it down.
  let down: { touch: number | undefined; hand: number | undefined; at: number } | null = null;
  // The laser Steam is moving, and whose the last active report was: another laser takes over with
  // two reports in a row.
  let moving: number | undefined;
  let last: number | undefined;
  const touchOf = (e: Event): number | undefined => (e as TouchEvent).changedTouches?.[0]?.identifier;
  const start = (e: Event): void => {
    const at = Date.now();
    down = { touch: touchOf(e), at, hand: marked && at - marked.at <= MARK_MS ? marked.hand : undefined };
  };
  const end = (e: Event): void => { if (down?.touch === touchOf(e)) down = null; };
  const listeners = [['touchstart', start], ['touchend', end], ['touchcancel', end]] as const;
  try {
    for (const [type, listener] of listeners) win.addEventListener(type, listener, { capture: true, passive: true });
    const registration = openVr(win)?.VROverlay?.RegisterForCursorMovement?.((hand, flag, x, y) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const active = flag !== false;
      if (active) {
        const lone = moving !== undefined && hand !== moving && hand !== last;
        last = hand;
        if (lone) return;
        moving = hand;
      } else {
        const at = Date.now();
        if (down && at - down.at <= MARK_MS) down.hand = hand; // the press's own, just after its touch
        else if (down?.hand === hand) down = null; // its release (the touch's end may not reach the window)
        marked = { hand, at };
      }
      fn({ x, y, hand, active, own: down?.hand === undefined || down.hand === hand });
    });
    return () => {
      for (const [type, listener] of listeners) win.removeEventListener(type, listener, { capture: true });
      try { registration?.unregister?.(); } catch { /* gone with the popup */ }
    };
  } catch {
    return () => {};
  }
};

const toHex = (css: string | undefined): string | undefined => {
  const m = css?.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
  if (!m || (m[4] !== undefined && Number(m[4]) < 1)) return undefined;
  return `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`;
};

/** Colours and font of Steam's own keyboard (they follow the keyboard theme picked in Steam). */
export const steamKeyboardStyle = (win: Window): { colors: Partial<ThemeColors>; font?: string } => {
  const style = (selector: string): CSSStyleDeclaration | undefined => {
    try {
      const el = win.document.querySelector(selector);
      return el ? win.getComputedStyle(el) : undefined;
    } catch {
      return undefined;
    }
  };
  const panel = style('[class*="Layout_"]');
  const letter = style('[data-key="a"] > div');
  const modifier = style('[data-key="Shift"] > div');
  const colors: Partial<ThemeColors> = {};
  const set = (name: keyof ThemeColors, value: string | undefined): void => { if (value) colors[name] = value; };
  set('surface', toHex(panel?.backgroundColor));
  set('key', toHex(letter?.backgroundColor));
  set('keyText', toHex(letter?.color));
  set('modifier', toHex(modifier?.backgroundColor));
  const font = style('body')?.fontFamily;
  return font ? { colors, font } : { colors };
};
