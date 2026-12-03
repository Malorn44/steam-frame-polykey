// What a key press does: modifier state in, new state and effects out. Pure.
//
// Modifiers are sticky: tap = once (applies to the next key), tap again = locked, again = off.
// Caps toggles. AltGr only picks a key's AltGr level: it is never sent. A dead key types nothing and
// waits: the next key's text is composed with its mark (´ then e: é). Text goes out as text; anything
// with Ctrl/Alt/Super (or a key Steam's text entry point can't type, like Esc or F1) goes out as a key chord.

import { normalizeFn, type ActionName, type CharKey, type KeyDef, type Layout, type Level, type ModName } from './catalog.js';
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
  /** A dead key's mark, waiting for the next key ('' for none). */
  readonly dead: string;
}
export const NO_MODS: Mods = { shift: 'off', ctrl: 'off', alt: 'off', super: 'off', fn: 'off', altgr: 'off', caps: false, dead: '' };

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
  dead: '',
});

/** The key as it acts right now: its Fn variant while Fn is on. */
export const resolveKey = (key: KeyDef, mods: Mods): KeyDef =>
  (on(mods.fn) && (key.type === 'char' || key.type === 'key') && key.fn ? normalizeFn(key.fn) : key);

/**
 * A key as it types in its keyboard's own mode (かな, a Cyrillic mode): its kana in place of its Latin levels
 * (Shift: kanaShift, else its capital), its kanaLong held variants in place of long, the rest of it as it is
 * (Caps, Fn). Its AltGr and dead levels are its Latin side's.
 */
export const kanaSide = (key: KeyDef, kanaMode: boolean): KeyDef => {
  if (!kanaMode || key.type !== 'char' || !key.kana) return key;
  const side: CharKey = { ...key, char: key.kana };
  for (const field of ['shift', 'altgr', 'shiftAltgr', 'dead', 'kana', 'kanaShift', 'kanaLong'] as const) delete side[field];
  if (key.kanaShift !== undefined) side.shift = key.kanaShift;
  if (key.kanaLong) side.long = key.kanaLong;
  return side;
};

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
export const isLetterKey = (key: { char: string; shift?: string | undefined }): boolean => {
  const upper = capital(key.char);
  return key.char.toLowerCase() !== upper && (key.shift ?? upper) === upper;
};

type Levels = Pick<CharKey, Level | 'shiftLock'>;

/** The level a char key types with the current Shift, AltGr and Caps (Caps shifts letters, or every key its shiftLock says; not AltGr's). */
const levelOf = (key: Levels, mods: Mods): Level => {
  if (on(mods.altgr)) return on(mods.shift) ? 'shiftAltgr' : 'altgr';
  return on(mods.shift) !== (mods.caps && (key.shiftLock ?? isLetterKey(key))) ? 'shift' : 'char';
};

/** What a char key types at a level: '' where it has none (Shift's is the capital unless it says). */
const levelText = (key: Levels, level: Level): string => (level === 'shift' ? key.shift ?? capital(key.char) : key[level] ?? '');

/** The text a char key types with the current Shift, AltGr and Caps. */
export const charText = (key: Levels, mods: Mods): string => levelText(key, levelOf(key, mods));

/** The marks a key's dead levels type. */
export const deadMarks = (key: CharKey): string[] => (key.dead ?? []).map((level) => levelText(key, level));

/** What a composed character is made from: it without its last mark (á: a, ç: c, ế: ê); '' if it has none. */
const madeFrom = (char: string): string => Array.from(char.normalize('NFD')).slice(0, -1).join('').normalize('NFC');

/**
 * A dead key's mark then the text the next key types: of the characters the layout's deadKeys list for the
 * mark, the one made from that text, else (as Windows does) the mark and then the text. Space types the mark.
 */
const composeDead = (mark: string, text: string, deadKeys?: Layout['deadKeys']): string => {
  if (text === ' ') return mark;
  return Array.from(deadKeys?.[mark] ?? '').find((char) => madeFrom(char) === text) ?? mark + text;
};

const heldModifiers = (mods: Mods, withShift: boolean): number[] => [
  ...(on(mods.ctrl) ? [MODIFIER.ctrl] : []),
  ...(on(mods.alt) ? [MODIFIER.alt] : []),
  ...(on(mods.super) ? [MODIFIER.super] : []),
  ...(withShift ? [MODIFIER.shift] : []),
];

/** A key pressed; deadKeys: what the layout's dead keys compose. */
export const press = (mods: Mods, pressed: KeyDef, deadKeys?: Layout['deadKeys']): { mods: Mods; effects: Effect[] } => {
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
      if (!CHORD_MODS.some((m) => on(mods[m]))) {
        const text = charText(key, mods);
        if (!key.dead?.includes(levelOf(key, mods))) return pressText(mods, text, deadKeys);
        // A dead level waits for the next key; a dead key after another types both marks, as on Windows.
        return mods.dead ? pressText({ ...mods, dead: '' }, mods.dead + text) : { mods: { ...releaseOnce(mods), dead: text }, effects: [] };
      }
      const target = keyForChar(key.char);
      const effects: Effect[] = target
        ? [{ kind: 'chord', events: chord(heldModifiers(mods, on(mods.shift) || target.shift), target.code) }]
        : [];
      return { mods: releaseOnce(mods), effects };
    }
    case 'key': {
      if (mods.dead && key.key === 'Backspace') return { mods: releaseOnce(mods), effects: [] }; // it takes back the dead key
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

/** Typing text (a key's, or a chosen alternate), composed with a waiting dead key: one-shot modifiers are used up. */
export const pressText = (mods: Mods, text: string, deadKeys?: Layout['deadKeys']): { mods: Mods; effects: Effect[] } => {
  const out = mods.dead ? composeDead(mods.dead, text, deadKeys) : text;
  return { mods: releaseOnce(mods), effects: out ? [{ kind: 'text', text: out }] : [] };
};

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
