// @vitest-environment jsdom
// One bundled layout's own checks in the page: every key draws a label, and keys type what they show
// (their label, their Shift and AltGr legends, their flicks and flick hints, the long-press hint). The layout is
// drawn everywhere a keyboard shows it (its modes and pages, and each option that changes what it
// shows), with no modifier, Shift, Caps and Fn, and with AltGr and Shift+AltGr where it has an AltGr key.
// Its dead keys wait, ringed, and then compose what the layout lists with the next key, or fall back. sidecar/tests/test_bundled.py
// checks that it loads and is as wide as it should be.
import { describe, expect, it, vi } from 'vitest';
import type { KeyDef, KeyboardDef, Layout, Level } from '../src/core/catalog.js';
import { HOLD_MS } from '../src/core/interaction.js';
import { NO_MODS, charText, kanaSide, press, resolveKey, type Mods } from '../src/core/keyboard.js';
import { languageOf } from '../src/core/languages.js';
import { modeLetters } from '../src/core/pages.js';
import { bundledBoot } from './boot.js';
import { drawView, touch } from './dom.js';

const boot = bundledBoot();
const ids = Object.keys(boot.catalog.layouts).sort();

/** Where a keyboard shows the layout: how the view draws it there, and how its keys type. */
interface Place {
  readonly name: string;
  /** 英数 mode, and romaji: JIS keys show and type their Latin legends (the romaji keyboard, ローマ字入力). */
  readonly latin: boolean;
  readonly romaji: boolean;
  /** Into the reading buffer: a Japanese keyboard in かな mode, where a JIS key types its kana. */
  readonly kana: boolean;
  readonly symbols: 0 | 1 | 2;
  readonly letters: string | undefined;
  /** The flick hints option. */
  readonly hints: boolean;
}

/** Both values of an option the keyboard offers; its one value otherwise. */
const values = (offered: boolean, value: boolean): boolean[] => (offered ? [false, true] : [value]);

const placesIn = (keyboard: KeyboardDef, layoutId: string): Place[] => {
  const options = keyboard.options ?? {};
  const latin = keyboard.pages?.latin;
  const latinPages = typeof latin === 'object' ? [latin.flick, latin.qwerty] : latin ? [latin] : [];
  const modes = keyboard.modes?.some((mode) => mode.latin) ? [false, true] : [false];
  // The layout as the main page (in each mode, unless 英数 has a page of its own), the 英数 page, or a symbols page.
  const pages: { latin: boolean; symbols: 0 | 1 | 2 }[] = [
    ...(keyboard.layout === layoutId ? (latinPages.length ? [false] : modes).map((l) => ({ latin: l, symbols: 0 as const })) : []),
    ...(latinPages.includes(layoutId) ? [{ latin: true, symbols: 0 as const }] : []),
    ...(keyboard.pages?.symbols ?? []).flatMap((id, i) => (id === layoutId ? modes.map((l) => ({ latin: l, symbols: (i + 1) as 1 | 2 })) : [])),
  ];
  const buffered = keyboard.composer === 'kana' || keyboard.composer === 'romaji';
  const romajis = keyboard.composer === 'romaji' ? [true]
    : keyboard.composer === 'kana' ? values('romajiInput' in options, !!options.romajiInput) : [false];
  return pages.flatMap((page) => romajis.flatMap((romaji) => values('flickHints' in options, !!options.flickHints).map((hints) => ({
    name: [keyboard.id, page.latin ? '英数' : buffered ? 'かな' : '', page.symbols ? `symbols ${page.symbols}` : '',
      romaji && buffered ? 'romaji' : '', hints ? 'flick hints' : ''].filter(Boolean).join(', '),
    latin: page.latin, romaji, kana: buffered && !page.latin, symbols: page.symbols, letters: modeLetters(keyboard, page.latin, languageOf(boot.catalog.languages, keyboard)), hints,
  }))));
};

/** Every place a keyboard shows the layout; a layout no keyboard names (the emoji row) on its own. */
const placesOf = (layoutId: string): Place[] => {
  const places = Object.values(boot.catalog.keyboards).flatMap((keyboard) => placesIn(keyboard, layoutId));
  return places.length ? places
    : [{ name: 'on its own', latin: false, romaji: false, kana: false, symbols: 0, letters: undefined, hints: false }];
};

const MODS: [string, Mods][] = [
  ['no modifier', NO_MODS], ['Shift', { ...NO_MODS, shift: 'once' }], ['Caps', { ...NO_MODS, caps: true }], ['Fn', { ...NO_MODS, fn: 'once' }],
];
const ALTGR: [string, Mods][] = [['AltGr', { ...NO_MODS, altgr: 'once' }], ['Shift+AltGr', { ...NO_MODS, shift: 'once', altgr: 'once' }]];
const SHIFT: Mods = { ...NO_MODS, shift: 'once' };
/** The modifiers each level is typed with. */
const AT: Record<Level, Mods> = { char: NO_MODS, shift: SHIFT, altgr: ALTGR[0]![1], shiftAltgr: ALTGR[1]![1] };

/** What a press types where the layout is shown (as main.ts sends it): a dead key the mark it waits with; undefined for a key that types no text. */
const typed = (key: KeyDef, alternate: string | undefined, mods: Mods, place: Place): string | undefined => {
  if (alternate !== undefined) return alternate;
  // A key's Fn variant goes out as a key; a JIS key types its kana in its keyboard's own mode (its Latin
  // legend with romaji input). Into the reading: a char key with Shift.
  const side = resolveKey(key, mods) === key ? kanaSide(key, !place.latin && !place.romaji) : null;
  if (place.kana && side?.type === 'char') return charText(side, mods);
  const { mods: after, effects: [effect] } = press(mods, side ?? key);
  return effect?.kind === 'text' ? effect.text : after.dead || undefined;
};

/** ゛ and ゜ are drawn as combining marks on a full-width space, where they sit on a kana. */
const MARKS: Record<string, string> = { '\u3000\u3099': '゛', '\u3000\u309a': '゜' };
const text = (el: Element | null | undefined): string => {
  const shown = el?.textContent ?? '';
  return MARKS[shown] ?? shown;
};
/** The legend that says what the key types now: its label, or a JIS key's current character. */
const mainLegend = (el: HTMLElement): string => text(el.querySelector('.s-dual')) || text(el.querySelector('.lbl'));
/** The legend that says what the key types with Shift, by where the key's arrangement puts it (a JIS key's: its mode's side). */
const shiftLegend = (el: HTMLElement, key: KeyDef, place: Place): Element | null => {
  if (el.classList.contains('stack')) return el.querySelector('.lg.t');
  if (el.classList.contains('tri')) return el.querySelector('.lg.tl');
  if (el.classList.contains('quad')) return el.querySelector(place.romaji ? '.lg.t' : place.latin || !('kana' in key) ? '.lg.tl' : '.lg.tr');
  return null;
};
/** Where a key without kana draws its AltGr legends in four corners: AltGr's bottom right, Shift+AltGr's top right. */
const ALTGR_SLOTS = ['.lg.br', '.lg.tr'];
/** The flick hint for each direction after the tap (left, up, right, down). */
const EDGES = ['.lg.l', '.lg.t', '.lg.r', '.lg.b'];
const STEP: [number, number][] = [[0, 0], [-1, 0], [0, -1], [1, 0], [0, 1]];

const render = (layout: Layout, place: Place, mods: Mods) => {
  const pressed: { key: KeyDef; alternate: string | undefined }[] = [];
  const { view, host, shadow } = drawView(layout, { onKey: (key, alternate) => pressed.push({ key, alternate }),
    latin: place.latin, romaji: place.romaji, symbols: place.symbols, letters: place.letters, hints: place.hints });
  view.update(mods);
  const keys = [
    ...[...shadow.querySelectorAll<HTMLElement>('.bar .key')].map((el) => ({ el, where: `toolbar "${el.dataset['k']}"` })),
    ...[...shadow.querySelectorAll('.row')].flatMap((row, r) => [...row.querySelectorAll<HTMLElement>('.key')]
      .map((el, c) => ({ el, where: `row ${r} key ${c} "${el.dataset['k']}"` }))),
  ].filter(({ el }) => !['gap', 'tall-middle', 'tall-bottom'].some((cls) => el.classList.contains(cls))); // drawn on the top piece
  const tap = (el: HTMLElement) => {
    pressed.length = 0;
    touch(el, 'touchstart');
    touch(el, 'touchend');
    return pressed.length === 1 ? pressed[0] : undefined;
  };
  return { view, shadow, pressed, keys, tap, done: () => { view.destroy(); host.remove(); } };
};

/** A key whose label is its own (a label, a legend in c or an icon) shows a name, not what it types. */
const labelled = (key: KeyDef, el: HTMLElement): boolean =>
  ('label' in key && key.label !== undefined) || ('legends' in key && key.legends?.c !== undefined) || el.querySelector('.lbl svg') !== null;

describe.each(ids)('%s', (id) => {
  const layout = boot.catalog.layouts[id]!;
  const altgr = layout.rows.flat().some((k) => typeof k !== 'string' && k.type === 'mod' && k.mod === 'altgr');
  const states = altgr ? [...MODS, ...ALTGR] : MODS;

  it.runIf(layout.rows.flat().some((k) => typeof k !== 'string' && k.type === 'char' && k.dead))(
    'dead keys wait, ringed; then type what the layout lists for their mark made from the next key, or the mark before it', () => {
      const place = placesOf(id)[0]!;
      const { view, keys, tap, done } = render(layout, place, NO_MODS);
      const chars = keys.flatMap(({ el, where }) => {
        const key = tap(el)?.key;
        return key?.type === 'char' ? [{ el, where, key }] : [];
      });
      const wrong: string[] = [];
      for (const { el, where, key } of chars) {
        for (const level of key.dead ?? []) {
          const { mods: waiting, effects } = press(AT[level], key);
          const mark = waiting.dead;
          view.update(waiting);
          if (!mark || effects.length || !el.classList.contains('on')) wrong.push(`${where}: its ${level} level does not wait, ringed, with its mark`);
          const listed = Array.from(layout.deadKeys?.[mark] ?? '');
          const made = new Set<string>();
          for (const next of chars) {
            for (const at of [NO_MODS, SHIFT]) {
              const alone = typed(next.key, undefined, at, place) ?? '';
              const [effect] = press({ ...waiting, shift: at.shift }, next.key, layout.deadKeys).effects;
              const out = effect?.kind === 'text' ? effect.text : '';
              if (alone !== ' ' && listed.includes(out) && out.normalize('NFD').startsWith(alone.normalize('NFD'))) made.add(out);
              else if (out !== (alone === ' ' ? mark : mark + alone)) {
                wrong.push(`${where} ${mark} then ${next.where}${at === SHIFT ? ' with Shift' : ''} types ${JSON.stringify(out)}`);
              }
            }
          }
          const unmade = listed.filter((char) => !made.has(char));
          if (unmade.length) wrong.push(`${where}: ${mark} then no key types ${unmade.join(' ')}`);
        }
      }
      expect(wrong).toEqual([]);
      done();
    });

  describe.each(placesOf(id))('$name', (place) => {
    it.each(states)('every key draws a label (%s)', (_, mods) => {
      const { keys, done } = render(layout, place, mods);
      expect(keys.filter(({ el }) => !(el.textContent ?? '').trim() && !el.querySelector('svg')).map(({ where }) => where)).toEqual([]);
      done();
    });

    it.each(states)('keys type what they show (%s)', (_, mods) => {
      const { shadow, pressed, keys, tap, done } = render(layout, place, mods);
      const wrong: string[] = [];
      // A press that sends a key or a chord (Fn's F1) types no text to compare.
      const check = (where: string, shows: string, types: string | undefined) => {
        if (types !== undefined && shows !== types) wrong.push(`${where} shows ${JSON.stringify(shows)} but types ${JSON.stringify(types)}`);
      };
      for (const { el, where } of keys.filter(({ where: w }) => w.startsWith('row'))) {
        const shown = mainLegend(el);
        const hit = tap(el);
        if (hit?.key.type !== 'char') continue;
        const { key } = hit;
        const hinted = key.flick && (place.hints || key.flickHints);
        if (!labelled(key, el) || hinted) check(where, shown, typed(key, undefined, mods, place));
        const shift = mods === NO_MODS ? shiftLegend(el, key, place) : null;
        if (shift) check(`${where} (Shift legend)`, text(shift), typed(key, undefined, SHIFT, place) ?? '');
        if (mods === NO_MODS && altgr && el.classList.contains('quad') && !key.kana) {
          ALTGR.forEach(([name, at], i) => {
            const legend = el.querySelector(ALTGR_SLOTS[i]!);
            if (legend) check(`${where} (${name} legend)`, text(legend), typed(key, undefined, at, place) ?? '');
          });
        }
        if (key.flick) {
          // Each way: the guide shows what the flick types, and so does its hint when hints are shown.
          STEP.forEach(([dx, dy], way) => {
            pressed.length = 0;
            touch(el, 'touchstart');
            if (way) touch(el, 'touchmove', dx * 40, dy * 40);
            const cell = shadow.querySelector('.fl div.pick');
            const guide = cell?.classList.contains('empty') ? '' : text(cell);
            touch(el, 'touchend', dx * 40, dy * 40);
            const out = pressed.length === 1 ? typed(pressed[0]!.key, pressed[0]!.alternate, mods, place) : pressed.length ? `${pressed.length} presses` : '';
            check(`${where} (flick ${way}, its guide)`, guide, out);
            if (way && hinted) check(`${where} (flick ${way}, its hint)`, text(el.querySelector(EDGES[way - 1]!)), out);
          });
        }
        // The small legend top right: the character a long press offers.
        const hint = key.hint !== undefined ? el.querySelector('.lg.tr:not(.t-fn)') : null;
        if (hint) {
          vi.useFakeTimers();
          touch(el, 'touchstart');
          vi.advanceTimersByTime(HOLD_MS);
          const offered = [...shadow.querySelectorAll('.alts .key')].map((cell) => text(cell));
          touch(el, 'touchend');
          vi.useRealTimers();
          if (!offered.includes(text(hint))) wrong.push(`${where} shows ${JSON.stringify(text(hint))} to hold for, but holding offers ${JSON.stringify(offered)}`);
        }
      }
      expect(wrong).toEqual([]);
      done();
    });
  });
});
