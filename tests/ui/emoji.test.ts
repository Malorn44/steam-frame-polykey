// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_EMOJI_STATE, toneTable, type EmojiState, type PickerCategory, type PickerSet } from '../../src/core/emoji.js';
import { HOLD_MS, RELEASE_LOST_MS } from '../../src/core/interaction.js';
import { STEAM_LOADING_NOTE, createEmojiView, type EmojiPickerInput } from '../../src/ui/emoji.js';
import { KAOMOJI_FONT } from '../../src/ui/theme.js';
import { EMOJI, KAOMOJI, bundledBoot, emojiSet, kaomojiSet } from '../boot.js';

const emoji = emojiSet([
  { id: 'smileys', name: 'Smileys & Emotion', icon: 'smileys', items: ['😀', '😃', '😄'] },
  { id: 'people', name: 'People & Body', icon: 'people', items: [['👋', '👋🏻', '👋🏼', '👋🏽', '👋🏾', '👋🏿'], '🙂'] },
]);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const steamhappy: EmojiPickerInput['steam'] = [{ item: { kind: 'emoticon', name: 'steamhappy' }, image: 'https://cdn/e/steamhappy' }];
/** The picker over `sets` (the emoji set alone unless `more` says otherwise). */
const setup = (state: EmojiState = NO_EMOJI_STATE, more: Partial<EmojiPickerInput> = {}) => {
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const calls = { emoji: [] as [string, boolean][], tone: [] as string[], steam: [] as string[], favorites: [] as string[][], clear: 0, item: [] as [string, boolean, number][] };
  const sets = more.sets ?? [emoji];
  const view = createEmojiView(document, shadow, bundledBoot().catalog.themes['themes/steam']!, {
    sets, tones: toneTable(sets), steam: steamhappy, ...more,
  }, state, {
    onItem: (b, r, room) => { calls.emoji.push([b, r]); calls.item.push([b, r, room]); },
    onTone: (t) => calls.tone.push(t),
    onSteam: (i) => calls.steam.push(i.name),
    onFavorites: (f) => calls.favorites.push(f),
    onClearRecent: () => calls.clear++,
  });
  view.setBounds({ top: 0, left: 0, width: 854, height: 195 });
  const cell = (text: string) => [...shadow.querySelectorAll<HTMLElement>('.strip .cell')].find((c) => c.textContent === text)!;
  return { view, shadow, calls, cell };
};
const touch = (el: Element, type: string, x = 0, y = 0) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'changedTouches', { value: [{ clientX: x, clientY: y }] });
  el.dispatchEvent(e);
};

describe('emoji picker', () => {
  it('shows tabs for Recent, Favorites, each group and the Steam items, which sit apart', () => {
    const { shadow } = setup();
    const tabs = [...shadow.querySelectorAll<HTMLElement>('.tab')].map((t) => t.dataset['section']);
    expect(tabs).toEqual(['recent', 'favorites', 'smileys', 'people', 'steam-emoticon', 'steam-sticker', 'steam-effect']);
    const notes = [...shadow.querySelectorAll('.note')].map((n) => n.textContent);
    expect(notes).toContain('No Steam stickers yet');
    expect(notes).toContain('No room effects yet');
    expect(shadow.querySelector('.label')!.textContent).toBe('Steam');
    expect(shadow.querySelector('.cell img')!.getAttribute('src')).toBe('https://cdn/e/steamhappy');
    expect(shadow.querySelector('.note')!.textContent).toContain('Recently used');
  });

  it('a tap types; a Steam item is its own kind', () => {
    const { cell, calls, shadow } = setup();
    touch(cell('😃'), 'touchstart');
    touch(cell('😃'), 'touchend');
    expect(calls.item).toEqual([['😃', false, 23]]); // Recent holds 6 × 4, less the bin
    const steam = shadow.querySelector('.cell img')!.parentElement!;
    touch(steam, 'touchstart');
    touch(steam, 'touchend');
    expect(calls.steam).toEqual(['steamhappy']);
  });

  it('dragging past the slop scrolls instead of typing', () => {
    const { cell, calls, shadow } = setup();
    touch(cell('😀'), 'touchstart', 100, 50);
    touch(cell('😀'), 'touchmove', 60, 50);
    touch(cell('😀'), 'touchend', 60, 50);
    expect(calls.emoji).toEqual([]);
    expect(shadow.querySelector<HTMLElement>('.strip')!.style.transform).toMatch(/translateX/);
  });

  it('holding a toned emoji offers its six tones; release picks one', () => {
    const { cell, calls, shadow } = setup();
    touch(cell('👋'), 'touchstart');
    vi.advanceTimersByTime(HOLD_MS);
    expect([...shadow.querySelectorAll('.alts .key')].map((c) => c.textContent)).toHaveLength(6);
    touch(cell('👋'), 'touchend');
    expect(calls.tone).toEqual(['']);
    expect(calls.emoji).toEqual([]);
  });

  it('shows the tone everywhere it applies', () => {
    const { cell } = setup({ ...NO_EMOJI_STATE, tone: 'dark', recent: { [EMOJI]: ['👋'] } });
    expect(cell('👋🏿')).toBeDefined();
  });

  it('a held Recent emoji lifts; dropping off Favorites does nothing, picking from Recent keeps its place', () => {
    const { cell, calls, shadow } = setup({ ...NO_EMOJI_STATE, recent: { [EMOJI]: ['😄'] } });
    const recentCell = [...shadow.querySelectorAll<HTMLElement>('.strip .cell')][0]!;
    touch(recentCell, 'touchstart', 10, 40);
    vi.advanceTimersByTime(HOLD_MS);
    expect(shadow.querySelector('.ghost')).not.toBeNull();
    touch(recentCell, 'touchend', 10, 40);
    expect(shadow.querySelector('.ghost')).toBeNull();
    expect(calls.favorites).toEqual([]); // no layout in jsdom: not over Favorites
    touch(recentCell, 'touchstart');
    touch(recentCell, 'touchend');
    expect(calls.emoji).toEqual([['😄', true]]);
    expect(cell('😄')).toBeDefined();
  });

  it('a new press clears a tone popup or lifted emoji left over from a missed release', () => {
    const { cell, shadow } = setup({ ...NO_EMOJI_STATE, recent: { [EMOJI]: ['😄'] } });
    touch(cell('👋'), 'touchstart');
    vi.advanceTimersByTime(HOLD_MS);
    expect(shadow.querySelector('.alts')).not.toBeNull();
    touch(cell('😀'), 'touchstart'); // no touchend came for the first press
    expect(shadow.querySelector('.alts')).toBeNull();
    const recentCell = [...shadow.querySelectorAll<HTMLElement>('.strip .cell')][0]!;
    touch(recentCell, 'touchstart');
    vi.advanceTimersByTime(HOLD_MS);
    expect(shadow.querySelector('.ghost')).not.toBeNull();
    touch(cell('😀'), 'touchstart');
    expect(shadow.querySelector('.ghost')).toBeNull();
    expect(shadow.querySelector('.lifted')).toBeNull();
  });

  it('dragging over Favorites opens a gap, the others slide aside, and the drop lands there', () => {
    const { calls, shadow, cell } = setup({ ...NO_EMOJI_STATE, recent: { [EMOJI]: ['😄'] }, favorites: ['⭐', '🎉'] });
    const grid = shadow.querySelector<HTMLElement>('.grid')!;
    grid.getBoundingClientRect = () => ({ left: 0, top: 0, width: 854, height: 163, right: 854, bottom: 163, x: 0, y: 0, toJSON: () => ({}) });
    // 4 rows of 40 px: Recent is 6 columns (0–240), a 20 px gap, then Favorites from x = 260.
    const recentCell = [...shadow.querySelectorAll<HTMLElement>('.strip .cell')][0]!;
    touch(recentCell, 'touchstart', 10, 10);
    vi.advanceTimersByTime(HOLD_MS);
    touch(recentCell, 'touchmove', 270, 50); // over 🎉, the second favorite
    expect(cell('🎉').style.top).toBe('80px'); // pushed to the third place
    expect(cell('⭐').style.top).toBe('0px');
    const ph = shadow.querySelector<HTMLElement>('.placeholder')!;
    expect([ph.style.left, ph.style.top]).toEqual(['260px', '40px']); // the empty place, in the hover colour
    touch(recentCell, 'touchend', 270, 50);
    expect(calls.favorites).toEqual([['⭐', '😄', '🎉']]);
  });

  it('a release outside the picker (a fast drag into the key row) still ends the drag', () => {
    const { shadow } = setup({ ...NO_EMOJI_STATE, recent: { [EMOJI]: ['😄'] } });
    const outside = document.createElement('div');
    shadow.append(outside);
    const recentCell = [...shadow.querySelectorAll<HTMLElement>('.strip .cell')][0]!;
    touch(recentCell, 'touchstart');
    vi.advanceTimersByTime(HOLD_MS);
    expect(shadow.querySelector('.ghost')).not.toBeNull();
    touch(outside, 'touchend');
    expect(shadow.querySelector('.ghost')).toBeNull();
    expect(shadow.querySelector('.lifted')).toBeNull();
  });

  it('the laser moving onto the tones right after the hold does not end the pick', () => {
    const { cell, calls, view } = setup();
    touch(cell('👋'), 'touchstart', 10, 10);
    vi.advanceTimersByTime(HOLD_MS); // held still: no touch moves for the whole hold
    view.hoverAt(200, 10); // the laser heads for a tone before its touch move arrives
    expect(calls.tone).toEqual([]);
  });

  it('another laser than the press\'s neither picks a tone nor ends the hold (Steam moves one laser at a time)', () => {
    const { cell, calls, view, shadow } = setup();
    touch(cell('👋'), 'touchstart', 10, 10);
    vi.advanceTimersByTime(HOLD_MS + RELEASE_LOST_MS + 1); // held still, its laser not the one moving
    const tones = [...shadow.querySelectorAll<HTMLElement>('.alts .key')];
    Object.defineProperty(shadow, 'elementsFromPoint', { configurable: true, value: (x: number) => (x === 200 ? [tones[2]] : []) });
    view.hoverAt(200, 10, false); // the other laser, over a tone, far from the press
    expect(shadow.querySelector('.alts')).not.toBeNull();
    touch(cell('👋'), 'touchend', 10, 10);
    expect(calls.tone).toEqual(['']);
  });

  it('the periodic resize check leaves the grid (and a held emoji) alone when nothing changed', () => {
    const { cell, view, shadow } = setup();
    const held = cell('👋');
    touch(held, 'touchstart');
    view.setBounds({ top: 0, left: 0, width: 854, height: 195 });
    expect(held.isConnected).toBe(true);
    vi.advanceTimersByTime(HOLD_MS);
    expect(shadow.querySelector('.alts')).not.toBeNull();
  });

  it('Steam items appear in Recent and Favorites with their picture, and send as Steam items', () => {
    const { calls, shadow } = setup({ ...NO_EMOJI_STATE, recent: { [EMOJI]: ['steam:emoticon:steamhappy'] }, favorites: ['steam:sticker:Gone'] });
    const [recent, fav] = [...shadow.querySelectorAll<HTMLElement>('.strip .cell')];
    expect(recent!.querySelector('img')!.getAttribute('src')).toBe('https://cdn/e/steamhappy');
    expect(fav!.textContent).toBe('Gone'); // no longer owned: its name stands in
    touch(recent!, 'touchstart');
    touch(recent!, 'touchend');
    expect(calls.steam).toEqual(['steamhappy']);
  });

  it('a lost release (the laser moves on with no touch moves) drops the lifted emoji', () => {
    const { shadow, view } = setup({ ...NO_EMOJI_STATE, recent: { [EMOJI]: ['😄'] } });
    const recentCell = [...shadow.querySelectorAll<HTMLElement>('.strip .cell')][0]!;
    touch(recentCell, 'touchstart', 10, 10); // a quick press whose release never arrives
    vi.advanceTimersByTime(HOLD_MS); // the hold still lifts it
    expect(shadow.querySelector('.ghost')).not.toBeNull();
    vi.advanceTimersByTime(RELEASE_LOST_MS + 1);
    view.hoverAt(10, 12); // laser barely moved: may still be held
    expect(shadow.querySelector('.ghost')).not.toBeNull();
    view.hoverAt(300, 100);
    expect(shadow.querySelector('.ghost')).toBeNull();
    expect(shadow.querySelector('.lifted')).toBeNull();
  });

  it('the bin sits in Recent\'s last place, empties it, and shows only when there is something to clear', () => {
    expect(setup().shadow.querySelector('.trash')).toBeNull();
    const { calls, shadow } = setup({ ...NO_EMOJI_STATE, recent: { [EMOJI]: ['😄'] } });
    const bin = shadow.querySelector<HTMLElement>('.strip .trash')!;
    expect([bin.style.left, bin.style.top]).toEqual(['200px', '120px']);
    touch(bin, 'touchstart');
    expect(calls.clear).toBe(1);
  });

  it('shows how to use Recent and Favorites while they are empty', () => {
    const notes = [...setup().shadow.querySelectorAll('.note')].map((n) => n.textContent);
    expect(notes).toContain('Recently used emoji appear here.');
    expect(notes).toContain('Drag and drop from Recent to add a favorite, drop outside to remove.');
  });

  it('a held favorite dropped outside Favorites is removed', () => {
    const { calls, shadow } = setup({ ...NO_EMOJI_STATE, favorites: ['⭐', '🎉'] });
    const fav = [...shadow.querySelectorAll<HTMLElement>('.strip .cell')].find((c) => c.textContent === '⭐')!;
    touch(fav, 'touchstart');
    vi.advanceTimersByTime(HOLD_MS);
    touch(fav, 'touchend');
    expect(calls.favorites).toEqual([['🎉']]);
  });

  it('Steam items still loading say so, then arrive in place, the scroll kept', () => {
    const { shadow, view } = setup({ ...NO_EMOJI_STATE, recent: { [EMOJI]: ['steam:emoticon:steamhappy'] } }, { steam: [], steamLoading: true });
    const notes = () => [...shadow.querySelectorAll('.note')].map((n) => n.textContent);
    expect(notes().filter((n) => n === STEAM_LOADING_NOTE)).toHaveLength(3); // emoticons, stickers, effects
    shadow.querySelector('.emoji')!.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, cancelable: true }));
    const strip = shadow.querySelector<HTMLElement>('.strip')!;
    const scrolled = strip.style.transform;
    view.setSteam(steamhappy, false);
    expect(notes()).not.toContain(STEAM_LOADING_NOTE);
    expect(notes()).toContain('No Steam stickers yet');
    expect([...shadow.querySelectorAll('.cell img')].map((i) => i.getAttribute('src'))).toEqual(['https://cdn/e/steamhappy', 'https://cdn/e/steamhappy']); // Recent's too
    expect(strip.style.transform).toBe(scrolled);
  });

  it('Steam items arriving during a press wait for it to end, so a hold still offers skin tones', () => {
    const { cell, calls, shadow, view } = setup(NO_EMOJI_STATE, { steam: [], steamLoading: true });
    const wave = cell('👋');
    touch(wave, 'touchstart');
    view.setSteam(steamhappy, false);
    expect(shadow.querySelector('.cell img')).toBeNull();
    vi.advanceTimersByTime(HOLD_MS);
    expect(shadow.querySelectorAll('.alts .key')).toHaveLength(6);
    touch(wave, 'touchend');
    expect(calls.tone).toEqual(['']);
    expect(shadow.querySelector('.cell img')).not.toBeNull();
  });
});

describe('haptics', () => {
  /** The laser at (x, y) over `el` (jsdom lays nothing out): whether a tick is due. */
  const laser = (made: ReturnType<typeof setup>, el: Element | null, x = 0, y = 0): boolean => {
    made.shadow.elementsFromPoint = () => (el ? [el] : []);
    return made.view.hoverAt(x, y);
  };
  const gridBox = (shadow: ShadowRoot) => {
    shadow.querySelector<HTMLElement>('.grid')!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 854, height: 163, right: 854, bottom: 163, x: 0, y: 0, toJSON: () => ({}) });
  };
  afterEach(() => vi.restoreAllMocks());

  it('moving across cells ticks once per new cell, and across tabs and onto the bin the same', () => {
    const made = setup({ ...NO_EMOJI_STATE, recent: { [EMOJI]: ['😄'] } });
    const { cell, shadow } = made;
    const tab = (id: string) => shadow.querySelector(`.tab[data-section="${id}"]`)!;
    expect(laser(made, cell('😀'), 1, 1)).toBe(true);
    expect(laser(made, cell('😀'), 2, 1)).toBe(false); // the same cell: no second tick
    expect(laser(made, cell('😃'), 3, 1)).toBe(true);
    expect(laser(made, null, 4, 1)).toBe(false); // off the cells: nothing
    expect(laser(made, cell('😃'), 5, 1)).toBe(true); // and back on
    expect(laser(made, shadow.querySelector('.trash'), 6, 1)).toBe(true);
    expect(laser(made, shadow.querySelector('.trash'), 7, 1)).toBe(false);
    expect(laser(made, tab('people'), 8, 1)).toBe(true);
    expect(laser(made, tab('people').appendChild(document.createElement('i')), 9, 1)).toBe(false); // its icon: the same tab
    expect(laser(made, tab('smileys'), 10, 1)).toBe(true);
  });

  it('every set ticks the same way: kaomoji, and a user\'s own', () => {
    const mine: PickerSet = { id: 'mine/arrows', name: 'Arrows', key: { icon: 'right' }, cells: 'emoji', recent: true, recentBin: true, categories: [
      { id: 'arrows', name: 'Arrows', icon: 'right', items: ['→', '←'] },
    ] };
    const own = setup({ ...NO_EMOJI_STATE, set: mine.id, recent: { [mine.id]: ['←'] } }, { sets: [emoji, mine] });
    expect(laser(own, own.cell('→'))).toBe(true);
    expect(laser(own, own.cell('→'))).toBe(false);
    expect(laser(own, own.cell('←'))).toBe(true); // in Recent
    expect(laser(own, own.shadow.querySelector('.trash'))).toBe(true);
    expect(laser(own, own.shadow.querySelector('.tab[data-section="arrows"]'))).toBe(true);
    const made = setup({ ...NO_EMOJI_STATE, set: KAOMOJI },
      { sets: [emoji, kaomojiSet([{ id: 'smiling', name: { en: 'Smiling', ja: '笑顔' }, items: ['(^_^)', '(≧▽≦)'] }])] });
    const face = (text: string) => made.cell(text);
    expect(laser(made, face('(^_^)'))).toBe(true);
    expect(laser(made, face('(^_^)').firstElementChild)).toBe(false); // its text: the same cell
    expect(laser(made, face('(≧▽≦)'))).toBe(true);
    expect(laser(made, made.shadow.querySelector('.tab[data-section="smiling"]'))).toBe(true);
  });

  it('a tap keeps its one tick: the redraw it causes is not a new cell', () => {
    const made = setup();
    const { cell, view } = made;
    expect(laser(made, cell('😃'))).toBe(true);
    touch(cell('😃'), 'touchstart');
    touch(cell('😃'), 'touchend');
    view.update({ ...NO_EMOJI_STATE, recent: { [EMOJI]: ['😃'] } }); // as the caller does: every cell is drawn again
    const again = [...made.shadow.querySelectorAll<HTMLElement>('.strip .cell')].filter((c) => c.textContent === '😃')[1]!;
    expect(laser(made, again)).toBe(false);
    expect(again.classList.contains('hover')).toBe(true);
  });

  it('no ticks while the grid is dragged, glides or is scrolled by the stick', () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
      return this.classList.contains('grid') ? 100 : 0;
    });
    const made = setup();
    const { cell, shadow } = made;
    expect(laser(made, cell('😀'))).toBe(true);
    touch(cell('😀'), 'touchstart', 240, 50);
    vi.advanceTimersByTime(20);
    touch(cell('😀'), 'touchmove', 200, 50);
    expect(laser(made, cell('😃'), 200, 50)).toBe(false); // dragged
    vi.advanceTimersByTime(20);
    touch(cell('😀'), 'touchmove', 160, 50);
    touch(cell('😀'), 'touchend', 160, 50);
    vi.advanceTimersByTime(50);
    expect(laser(made, cell('😄'), 160, 50)).toBe(false); // gliding
    vi.advanceTimersByTime(10000);
    expect(laser(made, cell('😄'), 160, 50)).toBe(false); // at rest on the cell it stopped under
    expect(laser(made, cell('😃'), 161, 50)).toBe(true);
    shadow.querySelector('.grid')!.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }));
    expect(laser(made, cell('😀'), 161, 50)).toBe(false); // the stick
    vi.advanceTimersByTime(500);
    expect(laser(made, cell('😄'), 162, 50)).toBe(true);
  });

  it('no ticks while the tabs are dragged or glide', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('tabstrip') ? 700 : 0;
    });
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
      return this.classList.contains('tabs') ? 250 : 0;
    });
    const made = setup();
    const tab = (id: string) => made.shadow.querySelector(`.tab[data-section="${id}"]`)!;
    touch(tab('people'), 'touchstart', 240, 10);
    vi.advanceTimersByTime(20);
    touch(tab('people'), 'touchmove', 200, 10);
    expect(laser(made, tab('people'), 200, 10)).toBe(false);
    vi.advanceTimersByTime(20);
    touch(tab('people'), 'touchmove', 160, 10);
    expect(laser(made, tab('smileys'), 160, 10)).toBe(false);
    touch(tab('people'), 'touchend', 160, 10);
    vi.advanceTimersByTime(50);
    expect(laser(made, tab('recent'), 160, 10)).toBe(false); // gliding
    vi.advanceTimersByTime(10000);
    expect(laser(made, tab('people'), 161, 10)).toBe(true);
  });

  it('a lifted entry ticks only into and out of Favorites, and as it drops', () => {
    const made = setup({ ...NO_EMOJI_STATE, recent: { [EMOJI]: ['😄'] }, favorites: ['⭐', '🎉'] });
    const { cell, shadow, calls } = made;
    gridBox(shadow);
    const recentCell = [...shadow.querySelectorAll<HTMLElement>('.strip .cell')][0]!;
    expect(laser(made, recentCell, 10, 10)).toBe(true);
    touch(recentCell, 'touchstart', 10, 10);
    vi.advanceTimersByTime(HOLD_MS);
    expect(laser(made, recentCell, 10, 10)).toBe(false); // lifted: nothing yet
    touch(recentCell, 'touchmove', 100, 50);
    expect(laser(made, cell('😀'), 100, 50)).toBe(false); // passing over cells
    touch(recentCell, 'touchmove', 270, 50); // into Favorites: its placeholder opens
    expect(laser(made, cell('🎉'), 270, 50)).toBe(true);
    touch(recentCell, 'touchmove', 270, 90); // another place in Favorites
    expect(laser(made, cell('🎉'), 270, 90)).toBe(false);
    touch(recentCell, 'touchmove', 600, 90); // out again
    expect(laser(made, cell('😀'), 600, 90)).toBe(true);
    expect(laser(made, cell('😃'), 610, 90)).toBe(false);
    touch(recentCell, 'touchmove', 270, 50);
    expect(laser(made, cell('🎉'), 270, 50)).toBe(true);
    touch(recentCell, 'touchend', 270, 50);
    expect(calls.favorites).toEqual([['⭐', '😄', '🎉']]);
    expect(laser(made, null, 270, 50)).toBe(true); // the drop
    expect(laser(made, null, 271, 50)).toBe(false);
  });

  it('lifting a favorite is quiet though its gap opens under it; dropping it outside ticks once', () => {
    const made = setup({ ...NO_EMOJI_STATE, favorites: ['⭐', '🎉'] });
    const { cell, shadow, calls } = made;
    gridBox(shadow);
    touch(cell('⭐'), 'touchstart', 270, 10);
    vi.advanceTimersByTime(HOLD_MS);
    expect(shadow.querySelector('.placeholder')).not.toBeNull();
    expect(laser(made, cell('⭐'), 270, 10)).toBe(false);
    touch(cell('⭐'), 'touchmove', 600, 10);
    expect(laser(made, null, 600, 10)).toBe(true); // out of Favorites
    touch(cell('⭐'), 'touchend', 600, 10);
    expect(calls.favorites).toEqual([['🎉']]);
    expect(laser(made, null, 600, 10)).toBe(true); // the drop
    expect(laser(made, null, 601, 10)).toBe(false);
  });

  it('skin tones tick as the pick moves between them, as before', () => {
    const made = setup();
    const { cell, shadow, view } = made;
    touch(cell('👋'), 'touchstart', 10, 10);
    vi.advanceTimersByTime(HOLD_MS);
    const keys = [...shadow.querySelectorAll<HTMLElement>('.alts .key')];
    keys.forEach((k, i) => {
      k.getBoundingClientRect = () => ({ left: i * 40, top: 0, width: 40, height: 40, right: i * 40 + 40, bottom: 40, x: i * 40, y: 0, toJSON: () => ({}) });
    });
    const picks: boolean[] = [];
    for (const x of [20, 100, 110, 180]) {
      touch(cell('👋'), 'touchmove', x, 20);
      picks.push(view.hoverAt(x, 20));
    }
    expect(picks).toEqual([false, true, false, true]); // once per tone the pick moves onto
    expect(laser(made, cell('😀'), 180, 20)).toBe(false); // the grid under the popup stays quiet
  });
});

describe('the tab strip', () => {
  /** Seven tabs of 100 px in a 250 px bar, over a 300 px grid (jsdom lays nothing out). */
  const laidOut = () => {
    const is = (el: Element, name: string) => el.classList.contains(name);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return is(this, 'tab') ? 100 : is(this, 'tabstrip') ? this.children.length * 100 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return is(this, 'tab') ? [...this.parentElement!.children].indexOf(this) * 100 : 0;
    });
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
      return is(this, 'tabs') ? 250 : is(this, 'grid') ? 300 : 0;
    });
    const made = setup();
    const { shadow } = made;
    const tabs = shadow.querySelector<HTMLElement>('.tabstrip')!;
    const grid = shadow.querySelector<HTMLElement>('.strip')!;
    const tab = (id: string) => shadow.querySelector<HTMLElement>(`.tab[data-section="${id}"]`)!;
    const on = () => shadow.querySelector<HTMLElement>('.tab.on')!.dataset['section'];
    const wheel = (el: Element, by: number) => el.dispatchEvent(new WheelEvent('wheel', { deltaY: by, bubbles: true, cancelable: true }));
    return { ...made, tabs, grid, tab, on, wheel };
  };
  afterEach(() => vi.restoreAllMocks());

  it('a drag scrolls the tabs, as far as they go, and is not a tap on a tab', () => {
    const { tabs, grid, tab, on } = laidOut();
    touch(tab('people'), 'touchstart', 220, 10);
    touch(tab('people'), 'touchmove', 210, 10); // within the slop: nothing moves yet
    expect(tabs.style.transform).toBe('translateX(0px)');
    touch(tab('people'), 'touchmove', 120, 10);
    expect(tabs.style.transform).toBe('translateX(-100px)');
    touch(tab('people'), 'touchmove', -900, 10);
    expect(tabs.style.transform).toBe('translateX(-450px)'); // 700 px of tabs in 250
    touch(tab('people'), 'touchmove', 900, 10);
    expect(tabs.style.transform).toBe('translateX(0px)');
    touch(tab('people'), 'touchend', 900, 10);
    expect(grid.style.transform).toBe('translateX(0px)'); // the grid did not jump to People
    expect(on()).toBe('recent');
  });

  it('a quick drag glides on, slowing to a stop', () => {
    const { tabs, tab } = laidOut();
    const offset = () => -parseFloat(/-?[\d.]+/.exec(tabs.style.transform)![0]);
    touch(tab('people'), 'touchstart', 240, 10);
    vi.advanceTimersByTime(20);
    touch(tab('people'), 'touchmove', 200, 10);
    vi.advanceTimersByTime(20);
    touch(tab('people'), 'touchmove', 160, 10);
    touch(tab('people'), 'touchend', 160, 10);
    expect(offset()).toBe(80);
    vi.advanceTimersByTime(100);
    const soon = offset();
    expect(soon).toBeGreaterThan(80);
    vi.advanceTimersByTime(5000);
    expect(offset()).toBeGreaterThan(soon);
    const rest = offset();
    vi.advanceTimersByTime(1000);
    expect(offset()).toBe(rest);
  });

  it('the wheel over the tabs scrolls them, not the grid', () => {
    const { shadow, tabs, grid, tab, wheel } = laidOut();
    wheel(tab('favorites'), 120);
    expect(tabs.style.transform).toBe('translateX(-120px)');
    expect(grid.style.transform).toBe('translateX(0px)');
    wheel(shadow.querySelector('.tabs')!, 5000);
    expect(tabs.style.transform).toBe('translateX(-450px)');
    wheel(shadow.querySelector('.grid')!, 40);
    expect(grid.style.transform).toBe('translateX(-40px)');
  });

  it('keeps the current tab in view, with its neighbours, as the grid scrolls or a tab is tapped', () => {
    const { shadow, tabs, grid, tab, on, wheel } = laidOut();
    wheel(tab('favorites'), 100); // People (300 to 400) is now at the bar's right edge
    touch(tab('people'), 'touchstart', 240, 10);
    touch(tab('people'), 'touchend', 240, 10);
    expect(on()).toBe('people');
    expect(grid.style.transform).toBe('translateX(-460px)');
    expect(tabs.style.transform).toBe('translateX(-250px)'); // the tab after it has come into view
    wheel(shadow.querySelector('.grid')!, -5000); // back to Recent: its tab was out of view
    expect(on()).toBe('recent');
    expect(tabs.style.transform).toBe('translateX(0px)');
    wheel(shadow.querySelector('.grid')!, 5000); // the grid's end: the last tabs
    expect(on()).toBe('steam-sticker');
    expect(tabs.style.transform).toBe('translateX(-450px)');
  });
});

describe('kaomoji mode', () => {
  const categories = [
    { id: 'smiling', name: { en: 'Smiling', ja: '笑顔' }, items: ['(^_^)', '(≧▽≦)', '(◕‿◕)', '(*^▽^*)', '(＾▽＾)', '(´▽`)'] },
    { id: 'tableflip', name: { en: 'Table flip', ja: 'ちゃぶ台返し' }, items: ['(╯°□°)╯︵ ┻━┻', '┻━┻ ︵╰(°□°)╯︵ ┻━┻'] },
  ];
  const kaomoji = (state: Partial<EmojiState> = {}, language = 'en', shown: PickerCategory[] = categories) =>
    setup({ ...NO_EMOJI_STATE, set: KAOMOJI, ...state }, { sets: [emoji, kaomojiSet(shown)], language });
  /** As a browser would measure: 10 px a character at the face size. */
  const measured = () => {
    const read: string[] = [];
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      if (!this.parentElement?.classList.contains('face')) return 0;
      read.push(this.textContent ?? '');
      return [...this.textContent ?? ''].length * 10;
    });
    return read;
  };
  afterEach(() => vi.restoreAllMocks());

  it('shows Recent\'s icon tab and a text tab for each category, and wide cells filled down each column', () => {
    const { shadow, cell } = kaomoji();
    const tabs = [...shadow.querySelectorAll<HTMLElement>('.tab')];
    expect(tabs.map((t) => t.textContent)).toEqual(['', 'Smiling', 'Table flip']);
    expect(tabs.map((t) => [t.className, !!t.querySelector('svg')])).toEqual([['tab on', true], ['tab text', false], ['tab text', false]]);
    expect(tabs[0]!.innerHTML).toBe(setup().shadow.querySelector('.tab')!.innerHTML); // the emoji picker's Recent icon
    expect(tabs.map((t) => t.dataset['section'])).toEqual(['recent', 'smiling', 'tableflip']);
    expect(shadow.querySelector('.note')!.textContent).toBe('Recently used kaomoji appear here.');
    expect(shadow.querySelector('.trash')).toBeNull();
    expect([...shadow.querySelectorAll('.label')].map((l) => l.textContent)).toEqual(['Smiling', 'Table flip']);
    expect(shadow.querySelectorAll('.divider')).toHaveLength(2);
    // A 195 px picker has 4 rows of 40 px: cells are 100 × 40, Recent 2 columns, then half a cell's gap.
    expect(cell('(^_^)').style.cssText).toContain('left: 220px; top: 0px; width: 100px; height: 40px');
    expect(cell('(≧▽≦)').style.top).toBe('40px');
    expect(cell('(＾▽＾)').style.cssText).toContain('left: 320px; top: 0px');
    expect(cell('(╯°□°)╯︵ ┻━┻').style.left).toBe('440px');
  });

  it('names tabs and labels in Japanese on a Japanese keyboard, the labels upright', () => {
    const { shadow } = kaomoji({}, 'ja');
    expect([...shadow.querySelectorAll('.tab')].map((t) => t.textContent)).toEqual(['', '笑顔', 'ちゃぶ台返し']);
    expect([...shadow.querySelectorAll('.label.upright')].map((l) => l.textContent)).toEqual(['笑顔', 'ちゃぶ台返し']);
    expect(kaomoji({}, 'en').shadow.querySelectorAll('.label.upright')).toHaveLength(0);
  });

  it('a category is named for the keyboard\'s language, else in English, else by its first name; a string is itself', () => {
    const shown: PickerCategory[] = [
      { id: 'a', name: { en: 'Smiling', ja: '笑顔', pt: 'Sorrindo' }, items: ['(^_^)'] },
      { id: 'b', name: { ja: 'ねこ' }, items: ['(=^･ω･^=)'] },
      { id: 'c', name: 'Classic', items: [':-)'] },
    ];
    const tabs = (language: string) => [...kaomoji({}, language, shown).shadow.querySelectorAll('.tab')].map((t) => t.textContent);
    expect(tabs('pt-BR')).toEqual(['', 'Sorrindo', 'ねこ', 'Classic']);
    expect(tabs('fr')).toEqual(['', 'Smiling', 'ねこ', 'Classic']);
    expect(tabs('ja')).toEqual(['', '笑顔', 'ねこ', 'Classic']);
    // A name in kana stands upright whatever the keyboard.
    expect([...kaomoji({}, 'fr', shown).shadow.querySelectorAll('.label.upright')].map((l) => l.textContent)).toEqual(['ねこ']);
  });

  it('a tap types the face and says how much Recent holds; from Recent it says so', () => {
    const { cell, calls, shadow } = kaomoji({ recent: { [KAOMOJI]: ['(´▽`)'] } });
    touch(cell('(≧▽≦)'), 'touchstart');
    touch(cell('(≧▽≦)'), 'touchend');
    const recent = shadow.querySelector<HTMLElement>('.strip .cell.face')!;
    touch(recent, 'touchstart');
    touch(recent, 'touchend');
    expect(calls.item).toEqual([['(≧▽≦)', false, 8], ['(´▽`)', true, 8]]);
  });

  it('Recent shows what fits in its two columns, and follows the state', () => {
    const many = Array.from({ length: 12 }, (_, i) => `(${i})`);
    const { shadow, view } = kaomoji({ recent: { [KAOMOJI]: many } });
    const shown = () => [...shadow.querySelectorAll<HTMLElement>('.strip .cell.face')].map((c) => c.textContent);
    expect(shown().slice(0, 9)).toEqual([...many.slice(0, 8), '(^_^)']);
    view.update({ ...NO_EMOJI_STATE, set: KAOMOJI, recent: { [KAOMOJI]: [':-)'] } });
    expect(shown().slice(0, 2)).toEqual([':-)', '(^_^)']);
  });

  it('holding a face opens nothing and lifts nothing: the release still types it', () => {
    const { calls, shadow } = kaomoji({ recent: { [KAOMOJI]: ['(^_^)'] } });
    const recent = shadow.querySelector<HTMLElement>('.strip .cell.face')!;
    touch(recent, 'touchstart');
    vi.advanceTimersByTime(HOLD_MS * 2);
    expect(shadow.querySelector('.ghost')).toBeNull();
    expect(shadow.querySelector('.alts')).toBeNull();
    touch(recent, 'touchend');
    expect(calls.item).toEqual([['(^_^)', true, 8]]);
    expect(calls.favorites).toEqual([]);
  });

  it('a face too wide for its cell shrinks, and the widest is squeezed as well', () => {
    const widths = measured();
    const { cell, view } = kaomoji();
    const text = (face: string) => cell(face).querySelector<HTMLElement>('span')!;
    expect(text('(^_^)').style.cssText).toBe(''); // 50 px in 90
    expect(text('(╯°□°)╯︵ ┻━┻').style.fontSize).toBe('11.25px'); // 120 px: 15 × 90 / 120
    expect(text('(╯°□°)╯︵ ┻━┻').style.transform).toBe('');
    expect(text('┻━┻ ︵╰(°□°)╯︵ ┻━┻').style.fontSize).toBe('11px'); // 170 px: 125 at 11 px, squeezed to 90
    expect(text('┻━┻ ︵╰(°□°)╯︵ ┻━┻').style.transform).toBe('scaleX(0.722)');
    // Widths are measured once: drawing again (a new Recent) reads only the faces not seen before.
    expect(widths).toHaveLength(8);
    view.update({ ...NO_EMOJI_STATE, set: KAOMOJI, recent: { [KAOMOJI]: ['(^_^)'] } });
    expect(widths).toHaveLength(8);
    expect(text('(╯°□°)╯︵ ┻━┻').style.fontSize).toBe('11.25px');
  });

  it('faces draw in the kaomoji fonts, not the theme\'s, and are measured as drawn', () => {
    const measuredIn: (string | undefined)[] = [];
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      // What is measured is the text inside its cell in the picker: it has the cell's font.
      if (this.parentElement?.classList.contains('face')) measuredIn.push(this.isConnected ? this.parentElement.className : undefined);
      return 50;
    });
    const { shadow } = kaomoji();
    const css = shadow.querySelector('style')!.textContent;
    expect(/\.cell\.face \{[^}]*font-family: var\(--font-kaomoji\)/.test(css)).toBe(true);
    expect(css.match(/--font-kaomoji/g)).toHaveLength(1); // nothing else uses it: emoji mode keeps the theme's font
    expect(/\.emoji \{[^}]*var\(--font\)/.test(css)).toBe(true);
    expect(shadow.querySelector<HTMLElement>('.emoji')!.style.getPropertyValue('--font-kaomoji')).toBe(KAOMOJI_FONT);
    expect(KAOMOJI_FONT.startsWith('"Noto Sans CJK JP", "Noto Sans", ')).toBe(true);
    expect(measuredIn).toHaveLength(8);
    expect(new Set(measuredIn)).toEqual(new Set(['cell face']));
  });

  it('a tab jumps to its section, showing its divider and label; scrolling marks the tab', () => {
    const { shadow } = kaomoji();
    const strip = shadow.querySelector<HTMLElement>('.strip')!;
    const tab = (id: string) => shadow.querySelector<HTMLElement>(`.tab[data-section="${id}"]`)!;
    Object.defineProperty(shadow.querySelector('.grid')!, 'clientWidth', { value: 300 });
    expect(tab('recent').classList.contains('on')).toBe(true);
    touch(tab('smiling'), 'touchstart');
    expect(strip.style.transform).toBe('translateX(0px)'); // a tab is tapped when it is released
    touch(tab('smiling'), 'touchend');
    expect(strip.style.transform).toBe('translateX(-200px)'); // 220, less the gap its label sits in
    expect(tab('smiling').classList.contains('on')).toBe(true);
    shadow.querySelector('.emoji')!.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, cancelable: true }));
    expect(tab('recent').classList.contains('on')).toBe(true);
    // The last section cannot reach the left edge: its tab is marked all the same, until the grid moves.
    touch(tab('tableflip'), 'touchstart');
    touch(tab('tableflip'), 'touchend');
    expect(strip.style.transform).toBe('translateX(-260px)'); // the strip is 560 wide, the grid 300
    expect(tab('tableflip').classList.contains('on')).toBe(true);
    shadow.querySelector('.emoji')!.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, cancelable: true }));
    expect(tab('smiling').classList.contains('on')).toBe(true);
  });

  it('switching set draws the other from its start; without the kaomoji set it stays on emoji', () => {
    const { shadow, view } = kaomoji();
    view.update({ ...NO_EMOJI_STATE, set: EMOJI });
    expect(shadow.querySelector('.cell.face')).toBeNull();
    expect([...shadow.querySelectorAll<HTMLElement>('.tab')].map((t) => t.dataset['section'])).toContain('favorites');
    const none = setup({ ...NO_EMOJI_STATE, set: KAOMOJI });
    expect(none.shadow.querySelector('.cell.face')).toBeNull();
    expect(none.shadow.querySelector('.note')!.textContent).toContain('Recently used emoji');
  });
});

describe('sets', () => {
  const wave = ['👋', '👋🏻', '👋🏼', '👋🏽', '👋🏾', '👋🏿'];
  /** A user's sets. Each has only what it says: plain characters with a Recent; words in text cells two wide; and a bare one. */
  const arrows: PickerSet = { id: 'mine/arrows', name: 'Arrows', key: { icon: 'right' }, cells: 'emoji', recent: true, recentBin: true, categories: [
    { id: 'arrows', name: 'Arrows', icon: 'right', items: ['→', '←', wave] },
    { id: 'more', name: 'More', icon: 'up', items: ['↑'] },
  ] };
  const words: PickerSet = { id: 'mine/words', name: { en: 'Words', ja: '言葉' }, key: { icon: 'translate' }, cells: 'text', cellWidth: 2, recent: true, categories: [
    { id: 'greetings', name: 'Greetings', label: true, items: ['hello', 'goodbye'] },
  ] };
  const bare: PickerSet = { id: 'mine/bare', name: 'Bare', key: { icon: 'symbols' }, cells: 'emoji', categories: [
    { id: 'named', name: '<svg onload="x">', items: ['a'] },
    { id: 'drawn', name: 'Drawn', icon: 'flags', label: true, items: ['b'] },
    { id: 'other', name: 'Other', icon: 'food', label: { en: 'Elsewhere', ja: '他' }, apart: true, items: ['c'] },
    { id: 'mine', name: 'Stickers', icon: 'stickers', steam: 'sticker', items: [] },
  ] };
  const sets = [emoji, arrows, words, bare];
  const show = (set: string, state: Partial<EmojiState> = {}, more: Partial<EmojiPickerInput> = {}) =>
    setup({ ...NO_EMOJI_STATE, set, ...state }, { sets, ...more });
  const sectionsOf = (shadow: ShadowRoot) => [...shadow.querySelectorAll<HTMLElement>('.tab')].map((t) => t.dataset['section']);
  const texts = (shadow: ShadowRoot) => [...shadow.querySelectorAll<HTMLElement>('.strip .cell')].map((c) => c.textContent);
  const lefts = (shadow: ShadowRoot, of: string) => [...shadow.querySelectorAll<HTMLElement>(of)].map((e) => e.style.left);

  it('the state says which set shows; one that is not there shows the first', () => {
    expect(sectionsOf(show('mine/arrows').shadow)).toEqual(['recent', 'arrows', 'more']);
    expect(sectionsOf(show('mine/words').shadow)).toEqual(['recent', 'greetings']);
    expect(sectionsOf(show('mine/gone').shadow)[1]).toBe('favorites');
    expect(sectionsOf(show('').shadow)[1]).toBe('favorites');
  });

  it('a set has Favorites, skin tones and Steam items only when its pack says so', () => {
    const { shadow, calls, cell } = show('mine/arrows', { recent: { 'mine/arrows': ['→', 'steam:sticker:Hi'] }, favorites: ['⭐'], tone: 'dark' });
    expect(sectionsOf(shadow)).toEqual(['recent', 'arrows', 'more']); // no Favorites, no Steam items
    expect(texts(shadow)).toEqual(['→', 'steam:sticker:Hi', '→', '←', '👋', '↑']); // a Steam key is only text here
    expect(shadow.querySelector('.label')).toBeNull();
    expect(shadow.querySelectorAll('.divider')).toHaveLength(1); // between Recent and the categories
    // Nothing lifts and nothing offers tones: a hold is a tap when released.
    for (const held of [shadow.querySelector<HTMLElement>('.strip .cell')!, cell('👋')]) {
      touch(held, 'touchstart');
      vi.advanceTimersByTime(HOLD_MS * 2);
      expect(shadow.querySelector('.ghost')).toBeNull();
      expect(shadow.querySelector('.alts')).toBeNull();
      touch(held, 'touchend');
    }
    expect(calls.item).toEqual([['→', true, 23], ['👋', false, 23]]);
    expect(calls.steam).toEqual([]);
  });

  it('a set has a Recent only when its pack says so; without one it opens on its first category', () => {
    const { shadow, cell, calls } = show('mine/bare', { recent: { 'mine/bare': ['z'] } });
    expect(sectionsOf(shadow)).toEqual(['named', 'drawn', 'other', 'mine']);
    expect(texts(shadow)).toEqual(['a', 'b', 'c']);
    expect(shadow.querySelector('.trash')).toBeNull();
    expect(cell('a').style.left).toBe('0px');
    expect(shadow.querySelector('.tab')!.classList.contains('on')).toBe(true);
    touch(cell('b'), 'touchstart');
    touch(cell('b'), 'touchend');
    expect(calls.item.map(([text]) => text)).toEqual(['b']);
  });

  it('the bin is there when the pack says so, whatever the cells', () => {
    const recent = { 'mine/arrows': ['→'], 'mine/words': ['hello'] };
    const withBin = (set: PickerSet, bin: boolean) => setup({ ...NO_EMOJI_STATE, set: set.id, recent }, { sets: [{ ...set, recentBin: bin }] });
    expect(withBin(arrows, true).shadow.querySelector('.trash')).not.toBeNull();
    expect(withBin(arrows, false).shadow.querySelector('.trash')).toBeNull();
    expect(withBin(words, false).shadow.querySelector('.trash')).toBeNull();
    // Text cells with a bin: it takes the last of Recent's 3 × 4 places, and Recent holds one less.
    const { shadow, cell, calls } = withBin(words, true);
    const bin = shadow.querySelector<HTMLElement>('.strip .trash')!;
    expect([bin.style.left, bin.style.top]).toEqual(['160px', '120px']);
    touch(cell('goodbye'), 'touchstart');
    touch(cell('goodbye'), 'touchend');
    expect(calls.item).toEqual([['goodbye', false, 11]]);
  });

  it('cells are drawn as the pack says, whatever their width: emoji, or text on a key fitted to it', () => {
    const narrow = show('mine/arrows');
    expect(narrow.shadow.querySelector('.cell.face')).toBeNull();
    expect(narrow.cell('←').style.cssText).toContain('width: 40px; height: 40px');
    const wide = show('mine/words', { recent: { 'mine/words': ['hello'] } });
    expect(wide.shadow.querySelectorAll('.cell.face span')).toHaveLength(3);
    // Cells are 80 × 40; Recent is three columns of them (as wide as six emoji), then half a cell's gap.
    expect(wide.cell('goodbye').style.cssText).toContain('left: 260px; top: 40px; width: 80px; height: 40px');
    touch(wide.cell('goodbye'), 'touchstart');
    touch(wide.cell('goodbye'), 'touchend');
    expect(wide.calls.item).toEqual([['goodbye', false, 12]]); // without a bin Recent holds its three columns of four rows
    // Emoji drawn two cells wide, and text one cell wide.
    const drawn = (set: PickerSet, more: Partial<PickerSet>) => setup({ ...NO_EMOJI_STATE, set: set.id }, { sets: [{ ...set, ...more }] });
    const spaced = drawn(arrows, { cellWidth: 2 });
    expect(spaced.shadow.querySelector('.cell.face')).toBeNull();
    expect(spaced.cell('←').style.width).toBe('80px');
    const tight = drawn(words, { cellWidth: 1 });
    expect(tight.shadow.querySelectorAll('.cell.face span')).toHaveLength(2);
    expect(tight.cell('hello').style.width).toBe('40px');
  });

  it('a tab is the category\'s icon, or its name as text; a label or standing apart is its own choice', () => {
    const { shadow } = show('mine/bare');
    const tabs = [...shadow.querySelectorAll<HTMLElement>('.tab')];
    expect(tabs.map((t) => [t.className, t.children.length])).toEqual([['tab text on', 0], ['tab', 1], ['tab', 1], ['tab', 1]]);
    expect(tabs[0]!.textContent).toBe('<svg onload="x">'); // a name is never markup
    expect(tabs[1]!.querySelector('svg')).not.toBeNull();
    // named: no icon and no label. drawn: an icon and its name as its label. other: apart, under another name.
    expect([...shadow.querySelectorAll('.label')].map((l) => l.textContent)).toEqual(['Drawn', 'Elsewhere']);
    expect(show('mine/bare', {}, { language: 'ja' }).shadow.querySelector('.label.upright')).toBeNull(); // apart: as Steam's
    expect([...show('mine/bare', {}, { language: 'ja' }).shadow.querySelectorAll('.label')].map((l) => l.textContent)).toEqual(['Drawn', '他']);
    // 40 px cells, 20 px gaps: a at 0; b at 60, its divider 3 px into the gap; c set apart at 140, its divider mid-gap.
    expect(lefts(shadow, '.cell')).toEqual(['0px', '60px', '140px']);
    expect(lefts(shadow, '.divider')).toEqual(['43px', '120px']);
  });

  it('a Steam category shows the user\'s items of its kind, and lets Recent hold Steam items', () => {
    const sticker = { item: { kind: 'sticker' as const, name: 'Hi' }, image: 'https://cdn/s/hi' };
    const none = show('mine/bare');
    expect([...none.shadow.querySelectorAll('.note')].map((n) => n.textContent)).toEqual(['No Steam stickers yet']);
    const { shadow, calls } = show('mine/bare', {}, { steam: [...steamhappy, sticker] });
    expect([...shadow.querySelectorAll('.cell img')].map((i) => i.getAttribute('src'))).toEqual(['https://cdn/s/hi']); // stickers alone
    const cell = shadow.querySelector('.cell img')!.parentElement!;
    touch(cell, 'touchstart');
    touch(cell, 'touchend');
    expect(calls.steam).toEqual(['Hi']);
    // In a set with a Recent and a Steam category, a Steam key in Recent is the item again.
    const both: PickerSet = { ...bare, recent: true };
    const kept = setup({ ...NO_EMOJI_STATE, recent: { 'mine/bare': ['steam:sticker:Hi'] } }, { sets: [both], steam: [sticker] });
    expect([...kept.shadow.querySelectorAll('.cell img')]).toHaveLength(2);
  });

  it('each set shows its own Recent, named in its note while empty', () => {
    const recent = { [EMOJI]: ['😄'], 'mine/arrows': ['←'] };
    expect(texts(show(EMOJI, { recent }).shadow)[0]).toBe('😄');
    expect(texts(show('mine/arrows', { recent }).shadow)[0]).toBe('←');
    const { shadow, view } = show('mine/words', { recent });
    expect(shadow.querySelector('.note')!.textContent).toBe('Recently used words appear here.');
    view.update({ ...NO_EMOJI_STATE, set: 'mine/words', recent: { ...recent, 'mine/words': ['goodbye'] } });
    expect(texts(shadow)).toEqual(['goodbye', 'hello', 'goodbye']);
  });

  it('going to another set draws it from its start, and back again', () => {
    const { shadow, view } = show(EMOJI);
    Object.defineProperty(shadow.querySelector('.grid')!, 'clientWidth', { value: 300 });
    const strip = shadow.querySelector<HTMLElement>('.strip')!;
    shadow.querySelector('.emoji')!.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, cancelable: true }));
    expect(strip.style.transform).toBe('translateX(-120px)');
    for (const [set, second] of [['mine/arrows', 'arrows'], ['mine/words', 'greetings'], ['mine/bare', 'drawn'], [EMOJI, 'favorites']] as const) {
      view.update({ ...NO_EMOJI_STATE, set });
      expect(sectionsOf(shadow)[1]).toBe(second);
      expect(strip.style.transform).toBe('translateX(0px)');
    }
  });
});
