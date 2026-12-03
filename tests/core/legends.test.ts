import { describe, expect, it } from 'vitest';
import type { KeyDef } from '../../src/core/catalog.js';
import { NO_MODS, type Mods } from '../../src/core/keyboard.js';
import { keyLegends, type Legend, type LegendContext } from '../../src/core/legends.js';

const ctx = (over: Partial<LegendContext> = {}): LegendContext => ({ latin: false, romaji: false, hints: false, dotted: new Set(), ...over });
const mods = (over: Partial<Mods> = {}): Mods => ({ ...NO_MODS, ...over });
/** A legend's text, for short assertions (icons as icon:name). */
const t = (legend: Legend | undefined): string | undefined =>
  legend === undefined ? undefined : legend.kind === 'text' ? legend.text : legend.kind === 'icon' ? `icon:${legend.icon}` : legend.kind;
const shown = (key: KeyDef, m = mods(), c = ctx()) => {
  const { arrangement, slots } = keyLegends(key, m, c);
  return { arrangement, ...Object.fromEntries(Object.entries(slots).map(([slot, legend]) => [slot, t(legend)])) };
};

describe('keyLegends', () => {
  const one: KeyDef = { type: 'char', char: '1', shift: '!', fn: { type: 'key', key: 'F1' } };

  it('a plain key: the label in the middle; a long-press character top right', () => {
    expect(shown({ type: 'char', char: 'q' })).toEqual({ arrangement: 'plain', c: 'q' });
    expect(shown({ type: 'char', char: 'q', hint: '1' })).toEqual({ arrangement: 'plain', c: 'q', tr: '1' });
    expect(shown({ type: 'action', action: 'settings' }, mods(), ctx({ icon: 'settings' }))).toEqual({ arrangement: 'plain', c: 'icon:settings' });
  });

  it('Shift and Fn legends: tri with Fn, stack with Shift only; Shift swaps what is small', () => {
    expect(shown(one)).toEqual({ arrangement: 'tri', tl: '!', tr: 'F1', c: '1' });
    expect(shown(one, mods({ shift: 'once' }))).toEqual({ arrangement: 'tri', tl: '1', tr: 'F1', c: '!' });
    expect(shown(one, mods({ fn: 'once' }))).toEqual({ arrangement: 'plain', c: 'F1' }); // Fn on: the key is F1
    expect(shown({ type: 'char', char: ';', shift: ':' })).toEqual({ arrangement: 'stack', t: ':', c: ';' });
    // An empty Shift level draws nothing: Shift on, the key's own is small, nothing big.
    const square: KeyDef = { type: 'char', char: '²', shift: '' };
    expect([shown(square), shown(square, mods({ shift: 'once' }))]).toEqual([{ arrangement: 'plain', c: '²' }, { arrangement: 'stack', t: '²', c: '' }]);
    const tr = keyLegends(one, mods(), ctx()).slots.tr;
    expect(tr).toMatchObject({ size: 'legend', tone: 'fn' });
  });

  it('a JIS key: Latin left, kana right; the mode side current; Fn shows only its variant', () => {
    const seven: KeyDef = { type: 'char', char: '7', shift: "'", kana: 'や', kanaShift: 'ゃ', fn: { type: 'key', key: 'F7' } };
    expect(shown(seven)).toEqual({ arrangement: 'quad', tl: "'", bl: '7', tr: 'ゃ', br: 'や' });
    const kana = keyLegends(seven, mods(), ctx()).slots;
    expect(kana.br).toMatchObject({ size: 'dual', tone: 'text' }); // や is typed now
    expect(kana.tr).toMatchObject({ size: 'legend', tone: 'legend' });
    expect(keyLegends(seven, mods({ shift: 'once' }), ctx()).slots.tr).toMatchObject({ size: 'dual' }); // ゃ now
    expect(keyLegends(seven, mods(), ctx({ latin: true })).slots.bl).toMatchObject({ size: 'dual' }); // 英数: 7
    expect(shown(seven, mods({ fn: 'once' }))).toEqual({ arrangement: 'quad', c: 'F7' });
    const a: KeyDef = { type: 'char', char: 'a', kana: 'ち' };
    expect(shown(a, mods({ shift: 'once' }), ctx({ latin: true }))).toEqual({ arrangement: 'quad', bl: 'A', br: 'ち' }); // a letter: one Latin legend
  });

  describe('on a layout with AltGr levels', () => {
    const altgr = ctx({ altgr: true });
    /** The slots drawn large: what the key types now. */
    const big = (key: KeyDef, m: Mods) => Object.entries(keyLegends(key, m, altgr).slots)
      .filter(([, legend]) => legend?.kind === 'text' && legend.size === 'dual').map(([slot]) => slot);

    it('each key\'s levels in four corners: Shift top left, its own bottom left, AltGr bottom right, Shift+AltGr top right', () => {
      const eszett: KeyDef = { type: 'char', char: 'ß', shift: '?', altgr: '\\', shiftAltgr: 'ẞ' };
      expect(shown(eszett, mods(), altgr)).toEqual({ arrangement: 'quad', tl: '?', bl: 'ß', br: '\\', tr: 'ẞ' });
      expect(shown({ type: 'char', char: 'è', shift: 'é', altgr: '[', shiftAltgr: '{' }, mods(), altgr))
        .toEqual({ arrangement: 'quad', tl: 'é', bl: 'è', br: '[', tr: '{' }); // é is not è's capital
      expect(shown({ type: 'char', char: 'w' }, mods(), altgr)).toEqual({ arrangement: 'quad', bl: 'w' }); // in the corner too
      expect(shown({ type: 'char', char: ' ', label: 'Space' }, mods(), altgr)).toEqual({ arrangement: 'plain', c: 'Space' }); // named
    });

    it('what the key types now is big, and moves with Shift and AltGr; a letter shows once, in its case', () => {
      const eszett: KeyDef = { type: 'char', char: 'ß', shift: '?', altgr: '\\', shiftAltgr: 'ẞ' };
      expect([mods(), mods({ shift: 'once' }), mods({ altgr: 'once' }), mods({ shift: 'locked', altgr: 'locked' })].map((m) => big(eszett, m)))
        .toEqual([['bl'], ['tl'], ['br'], ['tr']]);
      const q: KeyDef = { type: 'char', char: 'q', altgr: '@' };
      expect([shown(q, mods({ caps: true }), altgr), big(q, mods({ caps: true }))]).toEqual([{ arrangement: 'quad', bl: 'Q', br: '@' }, ['bl']]);
      expect(big(q, mods({ shift: 'once', altgr: 'once' }))).toEqual([]); // no Shift+AltGr level: nothing types
      expect(keyLegends(q, mods({ altgr: 'once' }), altgr).slots.bl).toMatchObject({ size: 'legend', tone: 'legend' });
      const square: KeyDef = { type: 'char', char: '²', shift: '' };
      expect([shown(square, mods(), altgr), big(square, mods({ shift: 'once' }))]).toEqual([{ arrangement: 'quad', bl: '²' }, []]); // an empty Shift level
    });

    it('a dead level\'s mark is drawn in the dead tone', () => {
      const acute: KeyDef = { type: 'char', char: '´', shift: '`', dead: ['char', 'shift'] };
      expect(keyLegends(acute, mods(), altgr).slots).toMatchObject({ bl: { text: '´', size: 'dual', tone: 'dead' }, tl: { text: '`', size: 'legend', tone: 'dead' } });
      const plus: KeyDef = { type: 'char', char: '+', shift: '*', altgr: '~', dead: ['altgr'] };
      expect(keyLegends(plus, mods(), altgr).slots).toMatchObject({ bl: { text: '+', tone: 'text' }, br: { text: '~', tone: 'dead' } });
    });

    it('Fn legends are hidden at rest: Esc and F1 show only while Fn is on', () => {
      const one: KeyDef = { type: 'char', char: '1', shift: '!', altgr: '¹', fn: { type: 'key', key: 'F1' } };
      const caret: KeyDef = { type: 'char', char: '^', shift: '°', dead: ['char'], fn: { type: 'key', key: 'Escape' } };
      expect([shown(one, mods(), altgr), shown(caret, mods(), altgr)])
        .toEqual([{ arrangement: 'quad', tl: '!', bl: '1', br: '¹' }, { arrangement: 'quad', tl: '°', bl: '^' }]);
      expect([shown(one, mods({ fn: 'once' }), altgr), shown(caret, mods({ fn: 'once' }), altgr)])
        .toEqual([{ arrangement: 'quad', c: 'F1' }, { arrangement: 'quad', c: 'Esc' }]);
    });
  });

  it('a key with a cased second script (Cyrillic) shows each letter once, in its case; the mode\'s side current', () => {
    const q: KeyDef = { type: 'char', char: 'q', kana: 'й' };
    expect(shown(q, mods({ shift: 'once' }))).toEqual({ arrangement: 'quad', bl: 'Q', br: 'Й' });
    expect(keyLegends(q, mods(), ctx()).slots).toMatchObject({ bl: { size: 'legend' }, br: { text: 'й', size: 'dual' } });
    expect(keyLegends(q, mods({ caps: true }), ctx({ latin: true })).slots).toMatchObject({ bl: { text: 'Q', size: 'dual' }, br: { text: 'Й', size: 'legend' } });
  });

  it('a level both sides type alike (a digit in both scripts) is drawn once, on the side that types now', () => {
    const one: KeyDef = { type: 'char', char: '1', shift: '!', kana: '1', kanaShift: '!' };
    const two: KeyDef = { type: 'char', char: '2', shift: '@', kana: '2', kanaShift: '"' };
    expect(shown(one)).toEqual({ arrangement: 'quad', tr: '!', br: '1' });
    expect(shown(one, mods(), ctx({ latin: true }))).toEqual({ arrangement: 'quad', tl: '!', bl: '1' });
    expect(shown(two)).toEqual({ arrangement: 'quad', tl: '@', tr: '"', br: '2' });
    expect(keyLegends(one, mods({ shift: 'once' }), ctx()).slots.tr).toMatchObject({ text: '!', size: 'dual' });
  });

  it('a JIS key typing romaji: Latin legends only, in the middle (a letter alone in the centre)', () => {
    const seven: KeyDef = { type: 'char', char: '7', shift: "'", kana: 'や', kanaShift: 'ゃ' };
    expect(shown(seven, mods(), ctx({ romaji: true }))).toEqual({ arrangement: 'quad', t: "'", b: '7' });
    expect(shown({ type: 'char', char: 'a', kana: 'ち' }, mods(), ctx({ romaji: true }))).toEqual({ arrangement: 'quad', c: 'a' });
    // With an Fn variant: Fn top right in the corner the kana leave free, as on the English keys.
    const one: KeyDef = { type: 'char', char: '1', shift: '!', kana: 'ぬ', fn: { type: 'key', key: 'F1' } };
    expect(shown(one, mods(), ctx({ romaji: true }))).toEqual({ arrangement: 'tri', tl: '!', tr: 'F1', c: '1' });
    expect(keyLegends(one, mods(), ctx({ romaji: true })).slots.tr).toMatchObject({ tone: 'fn' });
  });

  it('keys with flicks: hints at the edges when on; otherwise the label, with its digit beneath', () => {
    const punct: KeyDef = { type: 'char', char: '、', flick: { left: '。', up: '？', right: '！', down: '…' }, flickHints: true };
    expect(shown(punct)).toEqual({ arrangement: 'edges', c: '、', l: '。', t: '？', r: '！', b: '…' });
    const ka: KeyDef = { type: 'char', char: 'か', flick: { left: 'き', up: 'く', right: 'け', down: 'こ' } };
    expect(shown(ka)).toEqual({ arrangement: 'plain', c: 'か' });
    expect(shown(ka, mods(), ctx({ hints: true }))).toMatchObject({ arrangement: 'edges', l: 'き' });
    const abc: KeyDef = { type: 'char', char: '@', flick: { left: '-', up: '_', right: '/', down: '1' }, label: '@-_/', legends: { c: { under: '1' } } };
    const c = keyLegends(abc, mods(), ctx()).slots.c;
    expect(c).toMatchObject({ kind: 'text', text: '@-_/', under: { text: '1', size: 'sub' } });
    expect(keyLegends(abc, mods(), ctx({ hints: true })).slots.c).toMatchObject({ text: '@' }); // hints show the rest
  });

  it('flick hints follow Shift and Caps, as the label does without them', () => {
    const letters: KeyDef = { type: 'char', char: 'a', flick: { left: 'b', up: 'c', down: '2' }, label: 'abc', legends: { c: { under: '2' } } };
    const hinted = { arrangement: 'edges', l: 'b', t: 'c', b: '2' };
    expect(shown(letters, mods(), ctx({ hints: true }))).toEqual({ ...hinted, c: 'a' });
    expect(shown(letters, mods({ shift: 'once' }), ctx({ hints: true }))).toEqual({ ...hinted, c: 'A', l: 'B', t: 'C' });
    expect(shown(letters, mods({ caps: true }), ctx({ hints: true }))).toEqual({ ...hinted, c: 'A', l: 'B', t: 'C' });
    expect(shown(letters, mods({ shift: 'once', caps: true }), ctx({ hints: true }))).toEqual({ ...hinted, c: 'a' }); // Shift undoes Caps
    expect(shown(letters, mods({ shift: 'once' }))).toMatchObject({ c: 'ABC' }); // without hints, as before
  });

  it('boxes the characters the layout lists, wherever they are', () => {
    const punct: KeyDef = { type: 'char', char: '、', flick: { left: '。', up: '？', right: '！', down: '…' }, flickHints: true };
    const { slots } = keyLegends(punct, mods(), ctx({ dotted: new Set(['、', '。']) }));
    expect(slots.c).toMatchObject({ boxed: true });
    expect(slots.l).toMatchObject({ boxed: true });
    expect(slots.t).toMatchObject({ boxed: false });
  });

  it('a key\'s own legends replace what its fields put there; null empties a slot', () => {
    const slash: KeyDef = { type: 'char', char: '/', shift: '?', legends: { tr: '÷', t: null } };
    expect(shown(slash)).toEqual({ arrangement: 'stack', tr: '÷', c: '/' }); // ? (t) gone, ÷ added
    expect(keyLegends(slash, mods(), ctx()).slots.tr).toMatchObject({ size: 'legend', tone: 'legend' }); // a small legend
    const big = keyLegends({ type: 'char', char: 'x', legends: { c: { text: 'X', size: 'dual', tone: 'fn', boxed: true } } }, mods(), ctx()).slots.c;
    expect(big).toEqual({ kind: 'text', text: 'X', size: 'dual', tone: 'fn', boxed: true });
    expect(keyLegends({ type: 'char', char: '、', legends: { c: '、' } }, mods(), ctx({ dotted: new Set(['、']) })).slots.c).toMatchObject({ boxed: true });
  });

  it('the ゛゜ key and the mode key as legends: marks over 大⇔小, and あ a with the mode\'s half bold', () => {
    const modify: KeyDef = { type: 'action', action: 'modify', legends: { c: { marks: ['゛', '゜'], under: '大⇔小' } } };
    expect(keyLegends(modify, mods(), ctx({ dotted: new Set(['゛', '゜']) })).slots.c)
      .toMatchObject({ kind: 'marks', marks: [{ text: '゛', boxed: true }, { text: '゜', boxed: true }], under: { text: '大⇔小', size: 'hint' } });
    expect(shown({ type: 'action', action: 'modify' })).toEqual({ arrangement: 'plain', c: '゛゜小' }); // no legends: its name
    expect(shown({ type: 'action', action: 'modify', legends: { c: '゛゜小' } })).toEqual({ arrangement: 'plain', c: '゛゜小' });
    const mode: KeyDef = { type: 'action', action: 'eisu', legends: { c: { parts: ['あ', 'a'] } } };
    expect(keyLegends(mode, mods(), ctx()).slots.c).toEqual({ kind: 'parts', parts: ['あ', 'a'], now: 0, mark: 'bold' });
    expect(keyLegends(mode, mods(), ctx({ latin: true })).slots.c).toMatchObject({ now: 1 });
    const abc: KeyDef = { type: 'char', char: 'a', flick: { left: 'b', up: 'c' }, legends: { c: { text: 'abc', under: '2' } } };
    expect(keyLegends(abc, mods(), ctx()).slots.c).toMatchObject({ text: 'abc', under: { text: '2', size: 'sub' } });
  });

  it('the mode key with a part per mode shows both, the current mode\'s marked; without parts, the letters it goes to', () => {
    const hanYeong: KeyDef = { type: 'action', action: 'mode', legends: { c: { parts: ['한', '영'] } } };
    expect(keyLegends(hanYeong, mods(), ctx()).slots.c).toEqual({ kind: 'parts', parts: ['한', '영'], now: 0, mark: 'indicator' });
    expect(keyLegends(hanYeong, mods(), ctx({ latin: true })).slots.c).toEqual({ kind: 'parts', parts: ['한', '영'], now: 1, mark: 'indicator' });
    expect(shown({ type: 'action', action: 'mode' }, mods(), ctx({ other: 'ABC' }))).toEqual({ arrangement: 'plain', c: 'ABC' });
    expect(shown({ type: 'action', action: 'mode', label: '한/영' }, mods(), ctx({ other: 'ABC' }))).toEqual({ arrangement: 'plain', c: '한/영' });
  });

  it('the symbols pages\' keys are labelled by page and mode', () => {
    const back: KeyDef = { type: 'action', action: 'symbols' };
    expect(shown(back, mods(), ctx({ symbols: 1, letters: 'あいう' }))).toEqual({ arrangement: 'plain', c: 'あいう' });
    expect(shown(back, mods(), ctx({ symbols: 1, letters: 'ABC' }))).toEqual({ arrangement: 'plain', c: 'ABC' });
    expect(shown(back)).toEqual({ arrangement: 'plain', c: '?123' });
  });

  it('the page\'s label still wins in c; the bottom half of a two-row key shows nothing', () => {
    const enter: KeyDef = { type: 'key', key: 'Enter', legends: { c: 'Go', tr: '↵' } };
    expect(shown(enter, mods(), ctx({ label: '確定' }))).toEqual({ arrangement: 'plain', c: '確定', tr: '↵' });
    expect(shown({ type: 'action', action: 'eisu', tall: 'bottom', legends: { c: 'x' } })).toEqual({ arrangement: 'plain' });
  });

  it('a page label replaces the label only; gaps and the bottom of a two-row key show nothing', () => {
    expect(shown({ type: 'key', key: 'Enter' }, mods(), ctx({ label: '確定', icon: 'enter' }))).toEqual({ arrangement: 'plain', c: '確定' });
    expect(shown(one, mods(), ctx({ label: 'x' }))).toEqual({ arrangement: 'tri', tl: '!', tr: 'F1', c: 'x' });
    expect(shown({ type: 'gap', w: 1 })).toEqual({ arrangement: 'plain' });
    expect(shown({ type: 'key', key: 'Enter', tall: 'bottom' })).toEqual({ arrangement: 'plain' });
  });
});
