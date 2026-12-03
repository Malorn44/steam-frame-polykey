import { describe, expect, it } from 'vitest';
import type { KeyDef, ModName } from '../../src/core/catalog.js';
import { CLIPBOARD_CHORDS, MODIFIER, NAMED_CODES, keyForChar } from '../../src/core/keycodes.js';
import { NO_MODS, alternates, kanaSide, keyLabel, modState, press, pressText, type Mods } from '../../src/core/keyboard.js';

const q: KeyDef = { type: 'char', char: 'q' };
const one: KeyDef = { type: 'char', char: '1', shift: '!', fn: { type: 'key', key: 'F1' } };
const backquote: KeyDef = { type: 'char', char: '`', shift: '~', fn: { type: 'key', key: 'Escape' } };
const mod = (m: ModName): KeyDef => ({ type: 'mod', mod: m });
const named = (key: 'Backspace' | 'ArrowLeft' | 'Escape' | 'Delete'): KeyDef => ({ type: 'key', key });

/** Press keys in order, collecting effects. */
const run = (...keys: KeyDef[]) => {
  let mods: Mods = NO_MODS;
  const effects = keys.flatMap((key) => {
    const result = press(mods, key);
    mods = result.mods;
    return result.effects;
  });
  return { mods, effects };
};
const texts = (...keys: KeyDef[]) => run(...keys).effects.map((e) => (e.kind === 'text' ? e.text : `[${e.kind}]`)).join('');

describe('typing', () => {
  it('types characters as text', () => {
    expect(run(q, one).effects).toEqual([{ kind: 'text', text: 'q' }, { kind: 'text', text: '1' }]);
  });

  it('Shift applies to the next key only; double tap locks it', () => {
    expect(texts(mod('shift'), q, q)).toBe('Qq');
    expect(texts(mod('shift'), mod('shift'), q, one)).toBe('Q!');
    expect(texts(mod('shift'), mod('shift'), mod('shift'), q)).toBe('q');
  });

  it('Caps affects letters only, and Shift reverses it', () => {
    expect(texts(mod('caps'), q, one)).toBe('Q1');
    expect(texts(mod('caps'), mod('shift'), q)).toBe('q');
  });

  it('Caps shifts a letter whose Shift is its capital (ñ, ç, й), not one with another character on Shift', () => {
    const key = (char: string, shift?: string): KeyDef => ({ type: 'char', char, ...(shift ? { shift } : {}) });
    expect(texts(mod('caps'), key('ñ'), key('ç', 'Ç'), key('й'), key('è', 'é'), key('ò', 'ç'))).toBe('ÑÇЙèò');
  });

  it('Caps shifts every key whose shiftLock says so, digits and punctuation too; Shift undoes it', () => {
    const locked = (char: string, shift: string): KeyDef => ({ type: 'char', char, shift, shiftLock: true });
    const minus: KeyDef = { type: 'char', char: '-', shift: '_', shiftLock: false };
    expect(texts(mod('caps'), locked('1', '!'), locked('é', '2'), minus, q, mod('shift'), locked('1', '!'))).toBe('!2-Q1');
  });

  it('an empty Shift level types nothing, in either script, and uses Shift up', () => {
    const square: KeyDef = { type: 'char', char: '²', shift: '' };
    const be: KeyDef = { type: 'char', char: ',', shift: '<', kana: 'б', kanaShift: '' };
    expect(run(mod('shift'), square)).toEqual({ mods: NO_MODS, effects: [] });
    expect(texts(square, mod('shift'), kanaSide(be, true), kanaSide(be, true), mod('shift'), be)).toBe('²б<');
  });

  it('named keys Steam types by name go out as keys', () => {
    expect(run(named('Backspace'), named('ArrowLeft')).effects).toEqual([
      { kind: 'key', key: 'Backspace' }, { kind: 'key', key: 'ArrowLeft' },
    ]);
  });

  it('keys Steam cannot type by name (Esc, Del) go out as chords', () => {
    expect(run(named('Escape')).effects).toEqual([{ kind: 'chord', events: [[NAMED_CODES.Escape, true], [NAMED_CODES.Escape, false]] }]);
  });
});

describe('Fn layer', () => {
  it('turns the number row into F-keys and ` into Esc, once', () => {
    const { effects, mods } = run(mod('fn'), one, one);
    expect(effects[0]).toEqual({ kind: 'chord', events: [[NAMED_CODES.F1, true], [NAMED_CODES.F1, false]] });
    expect(effects[1]).toEqual({ kind: 'text', text: '1' });
    expect(mods.fn).toBe('off');
    expect(run(mod('fn'), backquote).effects[0]).toEqual({ kind: 'chord', events: [[41, true], [41, false]] });
  });

  it('labels follow the layer', () => {
    const fnOn: Mods = { ...NO_MODS, fn: 'once' };
    expect(keyLabel(one, fnOn)).toBe('F1');
    expect(keyLabel(backquote, fnOn)).toBe('Esc');
    expect(keyLabel(one, { ...NO_MODS, shift: 'once' })).toBe('!');
  });
});

describe('AltGr', () => {
  const eszett: KeyDef = { type: 'char', char: 'ß', shift: '?', altgr: '\\', shiftAltgr: 'ẞ' };
  const qAt: KeyDef = { type: 'char', char: 'q', altgr: '@' };

  it('types a key\'s AltGr level, with Shift its Shift+AltGr level; it latches like Shift', () => {
    expect(texts(mod('altgr'), eszett, eszett)).toBe('\\ß');
    expect(texts(mod('altgr'), mod('shift'), eszett)).toBe('ẞ');
    expect(texts(mod('altgr'), mod('altgr'), eszett, qAt, mod('altgr'), qAt)).toBe('\\@q');
    expect(modState(run(mod('altgr')).mods, 'altgr')).toEqual({ on: true, locked: false });
    expect(modState(run(mod('altgr'), mod('altgr')).mods, 'altgr')).toEqual({ on: true, locked: true });
    expect(keyLabel(mod('altgr'), NO_MODS)).toBe('AltGr');
  });

  it('a level the key has none of types nothing; Caps does not shift AltGr levels', () => {
    const { effects, mods } = run(mod('altgr'), q);
    expect([effects, mods]).toEqual([[], NO_MODS]);
    expect(texts(mod('altgr'), mod('shift'), qAt)).toBe('');
    expect(texts(mod('caps'), mod('altgr'), eszett)).toBe('\\');
  });

  it('is never sent: it presses no key, and a chord takes the key\'s own character', () => {
    expect(run(mod('altgr'), mod('altgr'), mod('altgr')).effects).toEqual([]);
    expect(run(mod('altgr'), mod('ctrl'), qAt).effects).toEqual([{ kind: 'chord', events: [[MODIFIER.ctrl, true], [20, true], [20, false], [MODIFIER.ctrl, false]] }]);
  });
});

describe('chords', () => {
  it('Ctrl+C presses Ctrl, C, and releases in reverse', () => {
    expect(run(mod('ctrl'), { type: 'char', char: 'c' }).effects).toEqual([
      { kind: 'chord', events: [[MODIFIER.ctrl, true], [6, true], [6, false], [MODIFIER.ctrl, false]] },
    ]);
  });

  it('Shift+Arrow selects (a chord), Ctrl+Shift+Left adds both', () => {
    expect(run(mod('shift'), named('ArrowLeft')).effects[0]).toEqual({
      kind: 'chord', events: [[MODIFIER.shift, true], [80, true], [80, false], [MODIFIER.shift, false]],
    });
    const both = run(mod('ctrl'), mod('shift'), named('ArrowLeft')).effects[0];
    expect(both).toEqual({ kind: 'chord', events: [[MODIFIER.ctrl, true], [MODIFIER.shift, true], [80, true], [80, false], [MODIFIER.shift, false], [MODIFIER.ctrl, false]] });
  });

  it('a shifted symbol under Ctrl includes Shift', () => {
    const effect = run(mod('ctrl'), { type: 'char', char: '!' }).effects[0];
    expect(effect).toEqual({ kind: 'chord', events: [[MODIFIER.ctrl, true], [MODIFIER.shift, true], [30, true], [30, false], [MODIFIER.shift, false], [MODIFIER.ctrl, false]] });
  });

  it('Super and Alt chord too, and one-shot modifiers clear after the key', () => {
    const { effects, mods } = run(mod('super'), mod('alt'), q);
    expect(effects[0]).toEqual({ kind: 'chord', events: [[MODIFIER.alt, true], [MODIFIER.super, true], [20, true], [20, false], [MODIFIER.super, false], [MODIFIER.alt, false]] });
    expect(mods).toEqual(NO_MODS);
  });

  it('Frame never locks: a second tap sends Super on its own', () => {
    const { effects, mods } = run(mod('super'), mod('super'));
    expect(effects).toEqual([{ kind: 'chord', events: [[MODIFIER.super, true], [MODIFIER.super, false]] }]);
    expect(mods).toEqual(NO_MODS);
  });

  it('the context-menu key is Shift+F10', () => {
    expect(run({ type: 'action', action: 'menu' }).effects).toEqual([{ kind: 'chord', events: CLIPBOARD_CHORDS.menu }]);
    expect(CLIPBOARD_CHORDS.menu).toEqual([[MODIFIER.shift, true], [NAMED_CODES.F10, true], [NAMED_CODES.F10, false], [MODIFIER.shift, false]]);
  });

  it('a character with no US key under Ctrl does nothing', () => {
    expect(run(mod('ctrl'), { type: 'char', char: 'é' }).effects).toEqual([]);
  });
});

describe('actions', () => {
  it('copy, cut and paste are CUA chords; others are actions', () => {
    expect(run({ type: 'action', action: 'copy' }).effects).toEqual([{ kind: 'chord', events: CLIPBOARD_CHORDS.copy }]);
    expect(run({ type: 'action', action: 'paste' }).effects).toEqual([{ kind: 'chord', events: CLIPBOARD_CHORDS.paste }]);
    expect(run({ type: 'action', action: 'hide' }).effects).toEqual([{ kind: 'action', action: 'hide' }]);
  });

  it('modifier state shows on and locked', () => {
    expect(modState(run(mod('ctrl')).mods, 'ctrl')).toEqual({ on: true, locked: false });
    expect(modState(run(mod('ctrl'), mod('ctrl')).mods, 'ctrl')).toEqual({ on: true, locked: true });
    expect(modState(run(mod('caps')).mods, 'caps')).toEqual({ on: true, locked: true });
  });
});

describe('keyForChar', () => {
  it('maps letters, digits and symbols to US keys', () => {
    expect(keyForChar('a')).toEqual({ code: 4, shift: false });
    expect(keyForChar('Z')).toEqual({ code: 29, shift: true });
    expect(keyForChar('0')).toEqual({ code: 39, shift: false });
    expect(keyForChar('?')).toEqual({ code: 56, shift: true });
    expect(keyForChar('あ')).toBeNull();
  });
});

describe('alternates', () => {
  const e: KeyDef = { type: 'char', char: 'e', long: ['é', 'è'] };
  it('lists the key\'s other Shift level (not a letter\'s capital), then its variants, in the current case; never what it types', () => {
    expect(alternates(e, NO_MODS)).toEqual(['é', 'è']);
    expect(alternates(e, { ...NO_MODS, shift: 'once' })).toEqual(['É', 'È']);
    expect(alternates({ type: 'char', char: 'q' }, NO_MODS)).toEqual([]);
    expect([alternates(one, NO_MODS), alternates(one, { ...NO_MODS, shift: 'once' })]).toEqual([['!'], ['1']]);
    expect(alternates({ type: 'char', char: 'è', shift: 'é' }, NO_MODS)).toEqual(['é']); // é is not è's capital
    expect(alternates({ type: 'char', char: 'a', long: ['a', 'á'] }, NO_MODS)).toEqual(['á']);
    expect(alternates({ type: 'char', char: ' ' }, NO_MODS)).toEqual([]);
    expect(alternates(named('Backspace'), NO_MODS)).toEqual([]);
  });

  it('in capitals, a character whose upper case is longer (ß: SS) is the one whose lower case it is (ẞ), else itself', () => {
    const s: KeyDef = { type: 'char', char: 's', long: ['ß', 'ś', 'ﬁ'] };
    expect(alternates(s, { ...NO_MODS, shift: 'once' })).toEqual(['ẞ', 'Ś', 'ﬁ']);
    expect(texts(mod('shift'), { type: 'char', char: 'ß' }, mod('caps'), { type: 'char', char: 'ᾳ' })).toBe('ẞᾼ');
  });

  it('typing an alternate is text and uses up one-shot Shift', () => {
    expect(pressText({ ...NO_MODS, shift: 'once' }, 'É')).toEqual({ mods: NO_MODS, effects: [{ kind: 'text', text: 'É' }] });
  });
});
