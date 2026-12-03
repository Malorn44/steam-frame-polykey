// What a key shows, as legends in slots: one model for every arrangement the view draws, so the view
// has one renderer and a pack (later) one way to say what goes where. Pure; the view decides icons
// (they are UI) and passes the result in.
//
//   tl  t  tr
//   l   c   r      c is the label; the others are small legends round it.
//   bl  b  br
//
// The arrangement says how the slots sit on the key (each has its own insets today): plain (the label in
// the middle, a long-press character top right), stack (Shift above, the label at the bottom), tri
// (Shift and Fn above, the label at the bottom), quad (four legends: a JIS key's, or a key's AltGr levels
// beside its own) and edges (flick hints at the edges).

import { normalizeFn, type KeyDef, type LegendDef, type LegendSlot } from './catalog.js';
import { charText, deadMarks, flickText, isLetterKey, kanaSide, keyLabel, type Mods } from './keyboard.js';
import { pageLabel } from './pages.js';

export type SlotName = LegendSlot;
export type Arrangement = 'plain' | 'stack' | 'tri' | 'quad' | 'edges';

/**
 * A legend's size, as a size role: key (the key's own size, as its label), dual (a JIS key's current
 * character), legend (Shift, Fn, a JIS key's other legends, the long-press character), hint (flick
 * hints, 大⇔小), sub (the digit beneath abc).
 */
export type LegendSize = 'key' | 'dual' | 'legend' | 'hint' | 'sub';
/** Its colour: text, legend (dimmer), fn, or dead (a dead key's mark). */
export type Tone = 'text' | 'legend' | 'fn' | 'dead';

export type Legend =
  /** Text; boxed: in a dotted box (the layout lists it); under: a line beneath it, in the flow. */
  | { kind: 'text'; text: string; size: LegendSize; tone: Tone; boxed: boolean; under?: Legend }
  | { kind: 'icon'; icon: string }
  /**
   * A part per mode, the keyboard's own first; now is the current mode's. mark: how it is marked, bold
   * (the 12-key's あ a) or over the indicator bar, the parts a slash apart (the mode key's 한/영).
   */
  | { kind: 'parts'; parts: readonly [string, string]; now: 0 | 1; mark: 'bold' | 'indicator' }
  /** ゛゜ side by side (each boxed when listed), with a line beneath. */
  | { kind: 'marks'; marks: readonly Legend[]; under: Legend };

export interface KeyLegends {
  readonly arrangement: Arrangement;
  readonly slots: Partial<Record<SlotName, Legend>>;
}

export interface LegendContext {
  /** 英数 mode (the keyboard's Latin side). */
  readonly latin: boolean;
  /** A JIS keyboard typing romaji: its Latin legends only. */
  readonly romaji: boolean;
  /** The layout has AltGr levels: each char key draws its levels in four corners, as a JIS key does. */
  readonly altgr?: boolean;
  /** Which symbols page this is (0: not one), for the labels that follow it (core/pages.ts). */
  readonly symbols?: 0 | 1 | 2;
  /** What the current mode's letters are called (あいう, ABC), for the keys back to them. */
  readonly letters?: string | undefined;
  /** What the other mode's letters are called (ABC, 한글), for the mode key that switches to it. */
  readonly other?: string | undefined;
  /** Flick hints (the option) for every flick key. */
  readonly hints: boolean;
  /** Characters drawn in a dotted box (the layout's dotted). */
  readonly dotted: ReadonlySet<string>;
  /** The icon the key draws now, if any (the view's choice). */
  readonly icon?: string | undefined;
  /** A label the page set for this key (e.g. Enter's 確定), in place of everything else. */
  readonly label?: string | undefined;
}

const NONE: KeyLegends = { arrangement: 'plain', slots: {} };

/** Small legends: the Shift character (not for letters) and the Fn variant. */
export const smallLegends = (key: KeyDef, mods: Mods): { sh: string; fn: string } => {
  if (key.type !== 'char' && key.type !== 'key') return { sh: '', fn: '' };
  const fnOn = mods.fn !== 'off' && key.fn;
  const fn = key.fn && !fnOn ? keyLabel(normalizeFn(key.fn), mods) : '';
  if (key.type !== 'char' || fnOn || key.shift === undefined) return { sh: '', fn };
  const shown = charText(key, mods);
  return { sh: shown === key.shift ? key.char : key.shift, fn };
};

/** What the key shows now: what its fields put where, then its own legends (the page's label wins in c). */
export const keyLegends = (key: KeyDef, mods: Mods, ctx: LegendContext): KeyLegends => {
  const derived = fromFields(key, mods, ctx);
  const own = 'legends' in key ? key.legends : undefined;
  if (!own || derived === NONE) return derived;
  const slots = { ...derived.slots };
  for (const [slot, def] of Object.entries(own) as [SlotName, LegendDef | undefined][]) {
    // While flick hints show, c is the tap character: the rest are at the edges.
    if (def === undefined || (slot === 'c' && (ctx.label !== undefined || derived.arrangement === 'edges'))) continue;
    const legend = def === null ? undefined : fromDef(def, slot, ctx, key, slots[slot]);
    if (legend) slots[slot] = legend;
    else delete slots[slot];
  }
  return { arrangement: derived.arrangement, slots };
};

/** A pack's legend: a string is text at the slot's usual size and tone (a label in c, a small legend elsewhere). */
const fromDef = (def: Exclude<LegendDef, null>, slot: SlotName, ctx: LegendContext, key: KeyDef, shown: Legend | undefined): Legend | undefined => {
  const spec = typeof def === 'string' ? { text: def } : def;
  const small = slot !== 'c';
  const text = (value: string, size: LegendSize, tone: Tone): Legend =>
    ({ kind: 'text', text: value, size, tone, boxed: ctx.dotted.has(value) });
  // Parts are the two modes', the keyboard's own first: on the mode key the current one is over the bar (한/영), elsewhere bold (あ a).
  if (spec.parts) {
    return { kind: 'parts', parts: spec.parts, now: ctx.latin ? 1 : 0, mark: key.type === 'action' && key.action === 'mode' ? 'indicator' : 'bold' };
  }
  // Beneath marks small as a hint (大⇔小); beneath text as the ABC keys' digit.
  if (spec.marks) return { kind: 'marks', marks: spec.marks.map((mark) => text(mark, 'key', 'text')), under: text(spec.under ?? '', 'hint', 'legend') };
  const under = spec.under === undefined ? undefined : text(spec.under, 'sub', 'legend');
  // Only under: beneath what the key shows there (the ABC keys' digit).
  if (spec.text === undefined) return under && shown?.kind === 'text' ? { ...shown, under } : undefined;
  return {
    kind: 'text', text: spec.text, size: spec.size ?? (small ? 'legend' : 'key'), tone: spec.tone ?? (small ? 'legend' : 'text'),
    boxed: spec.boxed ?? ctx.dotted.has(spec.text), ...(under ? { under } : {}),
  };
};

/** What the key's fields (char, shift, fn, kana, hint, flick) put where. */
const fromFields = (key: KeyDef, mods: Mods, ctx: LegendContext): KeyLegends => {
  const text = (value: string, size: LegendSize, tone: Tone): Legend =>
    ({ kind: 'text', text: value, size, tone, boxed: ctx.dotted.has(value) });

  if (key.type === 'gap') return NONE;
  if ((key.type === 'key' || key.type === 'action') && (key.tall === 'bottom' || key.tall === 'middle')) return NONE; // the label is on the top piece

  // Four corners, a level each: the key's own on the left (Shift above), its others on the right: a JIS
  // key's kana, or its AltGr levels (Shift+AltGr above), on a layout with any (every key but those named by
  // a label or an icon). The side that types now is active and the character it types now biggest; the
  // rest are drawn like Shift legends, a dead key's marks in the dead tone.
  if (key.type === 'char' && (key.kana || (ctx.altgr && key.label === undefined && ctx.icon === undefined))) {
    // While Fn is on, a key with an Fn variant shows only that (F1).
    if (mods.fn !== 'off' && key.fn) return { arrangement: 'quad', slots: { c: text(keyLabel(normalizeFn(key.fn), mods), 'key', 'text') } };
    const onLatin = ctx.latin || ctx.romaji;
    const altgrOn = mods.altgr !== 'off';
    const plain: Mods = { ...mods, altgr: 'off' };
    const dead = deadMarks(key);
    // A side: its lower level below and its upper (Shift) level above, or a letter once, in the case it types.
    const side = (lower: string, upper: string | undefined, now: string, active: boolean): [Legend | undefined, Legend | undefined] => {
      const letter = isLetterKey({ char: lower, shift: upper });
      const quarter = (value: string, current: boolean): Legend | undefined => (value
        ? text(value, active && current ? 'dual' : 'legend', dead.includes(value) ? 'dead' : active && current ? 'text' : 'legend')
        : undefined);
      return [quarter(letter ? '' : upper ?? '', !letter && now !== lower), quarter(letter ? now : lower, letter || now === lower)];
    };
    const left = key.kana ? onLatin : !altgrOn;
    const [ls, ll] = side(key.char, key.shift, charText(key, plain), left);
    const kana = kanaSide(key, true);
    const [rs, rl] = kana.type === 'char' && key.kana ? side(kana.char, key.kanaShift, charText(kana, plain), !left)
      : side(key.altgr ?? '', key.shiftAltgr ?? '', charText(key, { ...mods, altgr: 'once' }), !left);
    const slots: Partial<Record<SlotName, Legend>> = {};
    if (ctx.romaji && key.fn) {
      // Romaji, with an Fn variant: as on the English keys, Shift top left, Fn top right, the character
      // beneath (the corners the kana leave free).
      if (ls) slots.tl = ls;
      slots.tr = text(keyLabel(normalizeFn(key.fn), mods), 'legend', 'fn');
      if (ll) slots.c = ll;
      return { arrangement: 'tri', slots };
    } else if (ctx.romaji) {
      // Romaji: no kana; the Latin legends in the middle like the English keys (a letter alone in the middle).
      if (ls) slots.t = ls;
      if (ll) slots[ls ? 'b' : 'c'] = ll;
    } else {
      if (ls) slots.tl = ls;
      if (ll) slots.bl = ll;
      if (rs) slots.tr = rs;
      if (rl) slots.br = rl;
      // A level both sides type alike (a digit in both scripts) is drawn once, on the side that types now.
      for (const [mine, theirs] of left ? [['tr', 'tl'], ['br', 'bl']] as const : [['tl', 'tr'], ['bl', 'br']] as const) {
        const [a, b] = [slots[mine], slots[theirs]];
        if (a?.kind === 'text' && b?.kind === 'text' && a.text === b.text) delete slots[mine];
      }
    }
    return { arrangement: 'quad', slots };
  }

  // Flick hints, in the case Shift and Caps type (capitals on the ABC page), as the flick guide shows them.
  if (key.type === 'char' && key.flick && (ctx.hints || key.flickHints)) {
    const slots: Partial<Record<SlotName, Legend>> = { c: text(ctx.label ?? flickText(key.char, mods), 'key', 'text') };
    for (const [slot, way] of [['l', 'left'], ['t', 'up'], ['r', 'right'], ['b', 'down']] as const) {
      const value = key.flick[way];
      if (value) slots[slot] = text(flickText(value, mods), 'hint', 'legend');
    }
    return { arrangement: 'edges', slots };
  }

  const label: Legend = ctx.label !== undefined ? text(ctx.label, 'key', 'text')
    : ctx.icon ? { kind: 'icon', icon: ctx.icon }
      : text(pageLabel(key, { letters: ctx.letters, other: ctx.other, symbols: ctx.symbols ?? 0 }) ?? keyLabel(key, mods), 'key', 'text');

  // With an Fn legend: Shift top left, Fn top right, the label beneath; with only a Shift legend: Shift
  // above the label, like a keycap.
  const small = smallLegends(key, mods);
  const slots: Partial<Record<SlotName, Legend>> = {};
  let arrangement: Arrangement = 'plain';
  if (small.fn) {
    arrangement = 'tri';
    if (small.sh) slots.tl = text(small.sh, 'legend', 'legend');
    slots.tr = text(small.fn, 'legend', 'fn');
  } else if (small.sh) {
    arrangement = 'stack';
    slots.t = text(small.sh, 'legend', 'legend');
  }
  slots.c = label;
  // A long press's character, small in the top right (the QWERTY page's digits).
  if (key.type === 'char' && key.hint && !slots.tr) slots.tr = text(key.hint, 'legend', 'legend');
  return { arrangement, slots };
};
