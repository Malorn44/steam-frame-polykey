// What a key press does: modifier state in, new state and effects out. Pure.
//
// Modifiers are sticky: tap = once (applies to the next key), tap again = locked, again = off.
// Caps toggles. AltGr only picks a key's AltGr level: it is never sent. Text goes out as text; anything
// with Ctrl/Alt/Super (or a key Steam's text entry point can't type, like Esc or F1) goes out as a key chord.

import { normalizeFn, type ActionName, type CharKey, type KeyDef, type ModName } from './catalog.js';
import { CLIPBOARD_CHORDS, MODIFIER, NAMED_CODES, chord, keyForChar, type KeyEvent, type NamedKey } from './keycodes.js';
import type { VkdKey } from './output/plan.js';

export type Latch = 'off' | 'once' | 'locked';
export interface Mods {
  readonly shift: Latch;
  readonly ctrl: Latch;
  readonly alt: Latch;
  readonly super: Latch;
  readonly fn: Latch;
  readonly altgr: Latch;
  readonly caps: boolean;
}
export const NO_MODS: Mods = { shift: 'off', ctrl: 'off', alt: 'off', super: 'off', fn: 'off', altgr: 'off', caps: false };

export type Effect =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'key'; readonly key: VkdKey }
  | { readonly kind: 'chord'; readonly events: readonly KeyEvent[] }
  | { readonly kind: 'action'; readonly action: ActionName };

/** Keys HandleVirtualKeyDown takes by name; every other named key is sent as a chord. */
const VKD_KEYS = new Set<NamedKey>(['Backspace', 'Enter', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
const CHORD_MODS = ['ctrl', 'alt', 'super'] as const;
const z = keyForChar('z');
/** Ctrl+Z. */
export const UNDO: Effect = { kind: 'chord', events: chord([MODIFIER.ctrl], z ? z.code : 29) };

const on = (latch: Latch): boolean => latch !== 'off';
const nextLatch = (latch: Latch): Latch => (latch === 'off' ? 'once' : latch === 'once' ? 'locked' : 'off');
const releaseOnce = (mods: Mods): Mods => ({
  ...mods,
  shift: mods.shift === 'once' ? 'off' : mods.shift,
  ctrl: mods.ctrl === 'once' ? 'off' : mods.ctrl,
  alt: mods.alt === 'once' ? 'off' : mods.alt,
  super: mods.super === 'once' ? 'off' : mods.super,
  fn: mods.fn === 'once' ? 'off' : mods.fn,
  altgr: mods.altgr === 'once' ? 'off' : mods.altgr,
});

/** The key as it acts right now: its Fn variant while Fn is on. */
export const resolveKey = (key: KeyDef, mods: Mods): KeyDef =>
  (on(mods.fn) && (key.type === 'char' || key.type === 'key') && key.fn ? normalizeFn(key.fn) : key);

/** A JIS key as it types in かな mode: its kana legends (Shift: kanaShift, else the kana again). */
export const kanaSide = (key: KeyDef, kanaMode: boolean): KeyDef =>
  (kanaMode && key.type === 'char' && key.kana
    ? { type: 'char', char: key.kana, shift: key.kanaShift ?? key.kana, ...(key.w !== undefined ? { w: key.w } : {}) }
    : key);

/** A flicked character with Shift and Caps (a letter on the 12-key's ABC keys: a/A is Shift). */
export const flickText = (text: string, mods: Mods): string => charText({ char: text }, mods);

const capitals = new Map<string, string>();
/**
 * Text in capitals, a character for a character: each one's upper case, or where that is longer (ß: SS)
 * the character whose lower case it is (ẞ), else itself. Each such capital is in the BMP.
 */
const capital = (text: string): string => Array.from(text, (c) => {
  const upper = c.toUpperCase();
  if (Array.from(upper).length === 1) return upper;
  let found = capitals.get(c);
  if (found === undefined) {
    found = c;
    for (let code = 0; code < 0x10000 && found === c; code++) {
      const u = String.fromCharCode(code);
      if (u !== c && u.toLowerCase() === c) found = u;
    }
    capitals.set(c, found);
  }
  return found;
}).join('');

/** A letter whose Shift is its capital (q, ñ, й; not Italian è, with é on Shift). */
export const isLetterKey = (key: { char: string; shift?: string }): boolean => {
  const upper = capital(key.char);
  return key.char.toLowerCase() !== upper && (key.shift ?? upper) === upper;
};

/**
 * The text a char key types with the current Shift, AltGr and Caps: with AltGr, its AltGr level ('' where it
 * has none; Caps does not shift it); Caps shifts letters, or every key its shiftLock says.
 */
export const charText = (key: Pick<CharKey, 'char' | 'shift' | 'altgr' | 'shiftAltgr' | 'shiftLock'>, mods: Mods): string => {
  if (on(mods.altgr)) return (on(mods.shift) ? key.shiftAltgr : key.altgr) ?? '';
  const upper = on(mods.shift) !== (mods.caps && (key.shiftLock ?? isLetterKey(key)));
  return upper ? key.shift ?? capital(key.char) : key.char;
};

const heldModifiers = (mods: Mods, withShift: boolean): number[] => [
  ...(on(mods.ctrl) ? [MODIFIER.ctrl] : []),
  ...(on(mods.alt) ? [MODIFIER.alt] : []),
  ...(on(mods.super) ? [MODIFIER.super] : []),
  ...(withShift ? [MODIFIER.shift] : []),
];

export const press = (mods: Mods, pressed: KeyDef): { mods: Mods; effects: Effect[] } => {
  const key = resolveKey(pressed, mods);
  switch (key.type) {
    case 'gap':
      return { mods, effects: [] };
    case 'mod':
      if (key.mod === 'super' && mods.super === 'once') {
        // Super never locks: a second tap sends Super on its own (KDE opens its launcher).
        return { mods: { ...mods, super: 'off' }, effects: [{ kind: 'chord', events: chord([], MODIFIER.super) }] };
      }
      return { mods: pressMod(mods, key.mod), effects: [] };
    case 'action': {
      const chorded = key.action === 'copy' || key.action === 'cut' || key.action === 'paste' || key.action === 'menu';
      const effect: Effect = chorded
        ? { kind: 'chord', events: CLIPBOARD_CHORDS[key.action as 'copy' | 'cut' | 'paste' | 'menu'] }
        : key.action === 'undo' ? UNDO // ↶ outside a reading buffer: undo in the app
          : { kind: 'action', action: key.action };
      return { mods: releaseOnce(mods), effects: [effect] };
    }
    case 'char': {
      const chording = CHORD_MODS.some((m) => on(mods[m]));
      if (!chording) return pressText(mods, charText(key, mods));
      const target = keyForChar(key.char);
      const effects: Effect[] = target
        ? [{ kind: 'chord', events: chord(heldModifiers(mods, on(mods.shift) || target.shift), target.code) }]
        : [];
      return { mods: releaseOnce(mods), effects };
    }
    case 'key': {
      const plain = !CHORD_MODS.some((m) => on(mods[m])) && !on(mods.shift) && VKD_KEYS.has(key.key);
      const effect: Effect = plain
        ? { kind: 'key', key: key.key as VkdKey }
        : { kind: 'chord', events: chord(heldModifiers(mods, on(mods.shift)), NAMED_CODES[key.key]) };
      return { mods: releaseOnce(mods), effects: [effect] };
    }
  }
};

/**
 * What a long press offers: the key's other Shift level (not a letter's capital: that is no variant), then
 * its listed variants, in the current case; never what the key types already. None: nothing to choose.
 */
export const alternates = (pressed: KeyDef, mods: Mods): string[] => {
  const key = resolveKey(pressed, mods);
  if (key.type !== 'char') return [];
  const main = charText(key, mods);
  const shifted = key.shift ?? capital(key.char);
  const upper = main === shifted && main !== key.char;
  const other = isLetterKey(key) ? [] : [main === shifted ? key.char : shifted];
  const variants = (key.long ?? []).map((v) => (upper ? capital(v) : v));
  return [...new Set([...other, ...variants])].filter((text) => text && text !== main);
};

/** Typing text (a key's, or a chosen alternate): one-shot modifiers are used up. */
export const pressText = (mods: Mods, text: string): { mods: Mods; effects: Effect[] } =>
  ({ mods: releaseOnce(mods), effects: text ? [{ kind: 'text', text }] : [] });

const pressMod = (mods: Mods, mod: ModName): Mods =>
  (mod === 'caps' ? { ...mods, caps: !mods.caps } : { ...mods, [mod]: nextLatch(mods[mod]) });

/** Whether a modifier key shows as on, and as locked. */
export const modState = (mods: Mods, mod: ModName): { on: boolean; locked: boolean } =>
  (mod === 'caps' ? { on: mods.caps, locked: mods.caps } : { on: on(mods[mod]), locked: mods[mod] === 'locked' });

const NAMED_LABELS: Partial<Record<NamedKey, string>> = {
  Backspace: '⌫', Enter: 'Enter', Tab: 'Tab', Escape: 'Esc', Delete: 'Del', Insert: 'Ins', PageUp: 'PgUp',
  PageDown: 'PgDn', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
};
const MOD_LABELS: Record<ModName, string> = { shift: '⇧', caps: 'Caps', ctrl: 'Ctrl', alt: 'Alt', super: '', fn: 'Fn', altgr: 'AltGr' };
/** convert's is empty: what it is called is the language's, so its key names it (the schema requires a label). */
const ACTION_LABELS: Record<ActionName, string> = {
  hide: '✕', abc: 'ABC', eisu: '英数', kana: 'かな', mode: 'ABC', symbols: '?123', 'more-symbols': '=\\<', modify: '゛゜小', undo: '↶', 'next-keyboard': '🌐', copy: '⧉', cut: '✂', paste: '📋', menu: '☰', settings: '⚙', emoji: '😀', 'next-set': '⇄', dictate: '🎤', convert: '',
};

/** What a key shows right now (empty for the Super key, which shows an icon). */
export const keyLabel = (pressed: KeyDef, mods: Mods): string => {
  const key = resolveKey(pressed, mods);
  switch (key.type) {
    case 'gap': return '';
    case 'mod': return key.label ?? MOD_LABELS[key.mod];
    case 'action': return key.label ?? ACTION_LABELS[key.action];
    case 'key': return key.label ?? NAMED_LABELS[key.key] ?? key.key;
    case 'char': return key.label === undefined ? charText(key, mods) : key.flick ? flickText(key.label, mods) : key.label; // abc, ABC with a/A
  }
};
