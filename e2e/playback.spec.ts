/**
 * Version D "done when": the fixture plays back with learning mode, and
 * lyrics export under the correct parts, including a round test (§7, §8).
 *
 * Playback is checked three ways: the engine's log of the notes it started
 * (pitch, part, tick, time and the part's level), the playheads in the grid
 * and the preview, and offline renders that measure the sound itself.
 */
import { expect, test, type Download, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROUND_TEXT } from '../src/model/fixtures/rowYourBoat';
import type { PlaybackMix, Song } from '../src/model/types';
import { PPQ } from '../src/model/types';
import { secondsPerTick, soundingEvents } from '../src/playback/schedule';

interface LogEntry {
  partId: string;
  midi: number;
  tick: number;
  time: number;
  dur: number;
  gain: number;
}
interface EngineLike {
  log: LogEntry[];
  clickLog: Array<{ tick: number; accent: boolean; time: number }>;
  auditionLog: Array<{ midis: number[]; time: number }>;
  renderOffline(req: { song: Song; mix: PlaybackMix; from: number; loop: [number, number] | null }, seconds: number): Promise<{ rms: number[] }>;
}
type Pt = { x: number; y: number } | null;
/** The page's test hooks (App.tsx, GridView.tsx, audio/player.ts). */
type W = {
  __harmony: { getState(): { song: Song; ui: { range: { start: number; end: number } | null; lyricEdit: unknown } } };
  __harmonyGrid: { point(t: number, m: number): Pt; lanePoint(t: number): Pt; lyricPoint(t: number): Pt };
  __hbAudio: { engine(): EngineLike | null; transport: { getState(): { playing: boolean; loop: boolean; metronome: boolean } } };
};

async function openExample(page: Page, name: RegExp): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.app')).toHaveAttribute('data-ready', 'yes');
  await page.locator('.title-btn').click();
  await page.getByRole('button', { name }).click();
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as W).__harmony.getState().song.title)).toMatch(name);
  await expect(page.getByRole('dialog', { name: 'Songs' })).toBeHidden(); // loading a song closes the panel
}
const song = (page: Page): Promise<Song> => page.evaluate(() => (globalThis as unknown as W).__harmony.getState().song);
const log = (page: Page): Promise<LogEntry[]> => page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine()?.log ?? []);
const playState = (page: Page) => page.getByTestId('play');
/** Keys go to the editor, not to a control that has focus. */
async function key(page: Page, k: string): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(k);
}
async function setTempo(page: Page, bpm: number): Promise<void> {
  const input = page.getByRole('group', { name: 'Playback' }).getByLabel('Tempo');
  await input.fill(String(bpm));
  await input.press('Enter');
  await expect.poll(async () => (await song(page)).tempoBpm).toBe(bpm);
}

test('the §13 fixture plays back in learning mode', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.app')).toHaveAttribute('data-ready', 'yes');
  // iOS rule (§8): no audio context before a user gesture; the first gesture creates it and loads the engine
  expect(await page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine() === null)).toBe(true);
  await page.locator('.title-btn').click();
  await page.getByRole('button', { name: /Jesus Loves Me/ }).click();
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as W).__harmony.getState().song.title)).toBe('Jesus Loves Me');
  await expect(page.getByRole('dialog', { name: 'Songs' })).toBeHidden(); // loading a song closes the panel
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine() !== null), { timeout: 20_000 }).toBe(true);
  await expect.poll(() => page.locator('.preview-body').getAttribute('data-gen').then(Number), { timeout: 60_000 }).toBeGreaterThan(0);

  await setTempo(page, 192);
  await page.getByLabel('Learning mode part').selectOption({ label: 'Melody' });
  expect((await song(page)).view?.playback?.learnPartId).toBe('melody');

  // Space plays from the cursor (tick 0)
  await key(page, 'Space');
  await expect(playState(page)).toHaveAttribute('data-state', 'playing');
  // the playheads move: grid line, and the sounding notes lit in the preview
  await expect(page.getByTestId('playhead')).toBeVisible();
  await expect.poll(() => page.locator('.page .hb-play').count()).toBeGreaterThan(0);
  await expect(page.getByTestId('preview-cursor')).toBeVisible();
  const x1 = await page.getByTestId('playhead').evaluate((el) => el.style.transform);
  await page.waitForTimeout(600);
  expect(await page.getByTestId('playhead').evaluate((el) => el.style.transform)).not.toBe(x1);

  // it stops by itself at the end, and the playheads go away
  await expect(playState(page)).toHaveAttribute('data-state', 'stopped', { timeout: 20_000 });
  await expect(page.getByTestId('playhead')).toBeHidden();
  await expect(page.locator('.page .hb-play')).toHaveCount(0);

  // every sung note, once, in the right part, at the right time, at the learning level
  const s = await song(page);
  const want = soundingEvents(s);
  const got = await log(page);
  expect(got.map((e) => [e.partId, e.midi, e.tick])).toEqual(want.map((e) => [e.partId, e.midi, e.tick]));
  const spt = secondsPerTick(192);
  const t0 = got[0]!.time - want[0]!.tick * spt;
  got.forEach((e, i) => {
    expect(Math.abs(e.time - (t0 + want[i]!.tick * spt)), `note ${i} start`).toBeLessThan(0.002);
    expect(Math.abs(e.dur - want[i]!.dur * spt), `note ${i} length`).toBeLessThan(0.002);
    expect(e.gain, `note ${i} level`).toBe(e.partId === 'melody' ? 1 : 0.3);
  });
  expect(got.length).toBe(21);

  // the sound itself (offline renders through the same graph): learning mode
  // leaves the melody at full level and scales the harmony by 0.3, for both sounds
  const ratios = await page.evaluate(async (song) => {
    const e = (globalThis as unknown as W).__hbAudio.engine()!;
    const energy = (r: number[]): number => Math.sqrt(r.reduce((a, x) => a + x * x, 0));
    const mix = (o: Partial<PlaybackMix>): PlaybackMix => ({ muted: [], solo: [], learnPartId: null, learnLevel: 0.3, sound: 'ooh', ...o });
    const out: Record<string, number> = {};
    for (const sound of ['ooh', 'synth'] as const) {
      for (const part of ['melody', 'h1']) {
        const req = { song, from: 0, loop: null };
        const full = await e.renderOffline({ ...req, mix: mix({ sound, solo: [part] }) }, 6);
        const learn = await e.renderOffline({ ...req, mix: mix({ sound, solo: [part], learnPartId: 'melody' }) }, 6);
        out[`${sound}/${part}`] = energy(learn.rms) / energy(full.rms);
        out[`${sound}/${part}/energy`] = energy(full.rms);
      }
    }
    return out;
  }, s);
  for (const sound of ['ooh', 'synth']) {
    expect(ratios[`${sound}/melody/energy`], `${sound} is audible`).toBeGreaterThan(0.5);
    expect(ratios[`${sound}/melody`]).toBeCloseTo(1, 2);
    expect(ratios[`${sound}/h1`]).toBeCloseTo(0.3, 2);
  }
});

test('loop the selection with the metronome; chord taps play the chord and the sung notes', async ({ page }) => {
  await openExample(page, /Jesus Loves Me/);
  await setTempo(page, 192);
  await page.getByRole('button', { name: 'Metronome' }).click();

  // drag across empty cells (A4 in m. 2) to select m. 2
  const a = (await page.evaluate(() => (globalThis as unknown as W).__harmonyGrid.point(4 * 480 + 60, 69)))!;
  const b = (await page.evaluate(() => (globalThis as unknown as W).__harmonyGrid.point(8 * 480 - 60, 69)))!;
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, a.y, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => (globalThis as unknown as W).__harmony.getState().ui.range)).toEqual({ start: 4 * PPQ, end: 8 * PPQ });
  await expect(page.getByTestId('range-bar')).toContainText('m. 2');

  // L loops it (and starts playback)
  await key(page, 'l');
  await expect(playState(page)).toHaveAttribute('data-state', 'playing');
  expect(await page.evaluate(() => (globalThis as unknown as W).__hbAudio.transport.getState().loop)).toBe(true);
  await page.waitForTimeout(3300); // 1.25 s per pass at ♩ = 192
  await key(page, 'Space');
  await expect(playState(page)).toHaveAttribute('data-state', 'stopped');

  const got = await log(page);
  expect(got.length).toBeGreaterThan(8);
  expect(got.every((e) => e.tick >= 4 * PPQ && e.tick < 8 * PPQ)).toBe(true);
  expect(got.filter((e) => e.tick === 4 * PPQ && e.partId === 'melody').length, 'passes through m. 2').toBeGreaterThanOrEqual(2);
  // the times keep rising across passes: a real loop, not a restart
  for (let i = 1; i < got.length; i++) expect(got[i]!.time).toBeGreaterThanOrEqual(got[i - 1]!.time);
  const clicks = await page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine()!.clickLog);
  expect(clicks.slice(0, 4).map((c) => [c.tick, c.accent])).toEqual([
    [1920, true],
    [2400, false],
    [2880, false],
    [3360, false],
  ]);
  expect(clicks.length).toBeGreaterThanOrEqual(8);

  // tap the chord label: the declared chord (C) voiced close around C4
  await page.getByRole('button', { name: 'Metronome' }).click();
  const before = (await page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine()!.auditionLog.length));
  const lane = (await page.evaluate(() => (globalThis as unknown as W).__harmonyGrid.lanePoint(100)))!;
  await page.mouse.click(lane.x, lane.y);
  await expect(page.locator('.picker')).toBeVisible();
  const tap = await page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine()!.auditionLog.at(-1)!);
  expect(await page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine()!.auditionLog.length)).toBe(before + 1);
  expect(tap.midis).toEqual([60, 64, 67]);
  await page.keyboard.press('Escape');

  // the long-press / right-click menu: what the parts actually sing at the span's start
  await page.mouse.click(lane.x, lane.y, { button: 'right' });
  await page.getByRole('button', { name: '▶ Play what the parts sing' }).click();
  const sung = await page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine()!.auditionLog.at(-1)!);
  const s = await song(page);
  const atStart = s.notes.filter((n) => n.start === 0).map((n) => n.midi).sort((x, y) => x - y);
  expect(sung.midis).toEqual(atStart);
});

test('touch: long-press on a chord label plays the sung notes; iPad shows the silent-switch note', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: false, userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const page = await ctx.newPage();
  await openExample(page, /Jesus Loves Me/);
  await page.getByRole('button', { name: 'Mix…' }).click();
  await expect(page.getByTestId('ios-note')).toBeVisible();
  await expect(page.getByTestId('ios-note')).toContainText('silent');
  await page.getByRole('dialog', { name: 'Mix' }).getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine() !== null), { timeout: 20_000 }).toBe(true);

  // long-press the first chord span with a real touch sequence
  const lane = (await page.evaluate(() => (globalThis as unknown as W).__harmonyGrid.lanePoint(100)))!;
  const cdp = await ctx.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchEnd', pts: Array<{ x: number; y: number }>) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const before = await page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine()!.auditionLog.length);
  await touch('touchStart', [lane]);
  await page.waitForTimeout(700);
  await touch('touchEnd', []);
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine()!.auditionLog.length)).toBe(before + 1);
  const sung = await page.evaluate(() => (globalThis as unknown as W).__hbAudio.engine()!.auditionLog.at(-1)!.midis);
  const s = await song(page);
  expect(sung).toEqual(s.notes.filter((n) => n.start === 0).map((n) => n.midi).sort((x, y) => x - y));
  await ctx.close();
});

// ---------------------------------------------------------------------------
// Lyrics: a round typed in once and copied to the other voices

const read = async (d: Download): Promise<Buffer> => readFileSync((await d.path())!);
async function download(page: Page, testId: string): Promise<Download> {
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId(testId).click()]);
  return d;
}
/** Files in a zip (stored or deflated). */
function unzip(b: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = b.readUInt32LE(eocd + 16);
  for (let i = 0; i < b.readUInt16LE(eocd + 10); i++) {
    const method = b.readUInt16LE(p + 10);
    const size = b.readUInt32LE(p + 20);
    const n = b.readUInt16LE(p + 28);
    const name = b.subarray(p + 46, p + 46 + n).toString('utf8');
    const local = b.readUInt32LE(p + 42);
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(start, start + size);
    out.set(name, method === 8 ? inflateRawSync(raw) : raw);
    p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
interface Syl {
  part: string;
  measure: string;
  voice: string;
  name: string | undefined;
  text: string;
}
/** Every <lyric> with its part, measure and voice (same reader as tests/lyrics.test.ts). */
function lyricsOf(xml: string): Syl[] {
  const out: Syl[] = [];
  for (const pm of xml.matchAll(/<part id="([^"]+)">([\s\S]*?)<\/part>/g)) {
    for (const mm of pm[2]!.matchAll(/<measure number="([^"]+)"[^>]*>([\s\S]*?)<\/measure>/g)) {
      for (const nm of mm[2]!.matchAll(/<note\b[^>]*>([\s\S]*?)<\/note>/g)) {
        const voice = /<voice>(\d+)<\/voice>/.exec(nm[1]!)?.[1] ?? '';
        for (const lm of nm[1]!.matchAll(/<lyric number="(\d+)"(?: name="([^"]*)")?[^>]*>([\s\S]*?)<\/lyric>/g)) {
          const text = /<text>([^<]*)<\/text>/.exec(lm[3]!)?.[1];
          if (text !== undefined) out.push({ part: pm[1]!, measure: mm[1]!, voice, name: lm[2], text });
        }
      }
    }
  }
  return out;
}
const WORDS = 'Row, row, row your boat, gent ly down the stream. Mer ri ly, mer ri ly, mer ri ly, mer ri ly, life is but a dream.';
const words = (s: Syl[]): string => s.map((x) => x.text).join(' ');
/** The PDF's text via poppler's pdftotext; null when it isn't installed (the PDF checks are then skipped). */
function pdfText(b: Buffer): string | null {
  const f = join(tmpdir(), `hb-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`);
  writeFileSync(f, b);
  try {
    return execFileSync('pdftotext', ['-layout', f, '-']).toString('utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}
/** Each voice's words once in the PDF (the title also says “Row, Row, …”: count words only the lyrics have). */
function expectPdfLyrics(text: string | null, what: string): void {
  if (text === null) {
    test.info().annotations.push({ type: 'skipped', description: `${what}: pdftotext not installed` });
    return;
  }
  expect(text.match(/boat,/g)?.length, `${what}: “boat,” once per voice`).toBe(4);
  expect(text.match(/dream\./g)?.length, `${what}: “dream.” once per voice`).toBe(4);
}

test('round lyrics typed once, copied to each voice, export under the right parts in all three layouts', async ({ page }) => {
  test.setTimeout(120_000);
  await openExample(page, /Row, Row, Row Your Boat/);
  const M = 3 * PPQ; // one 6/8 measure
  const voice = (n: number) => page.getByRole('radiogroup', { name: 'Active part' }).getByRole('radio', { name: `Voice ${n}`, exact: true });

  // start from no lyrics: open each voice's phrase from its Lyrics strip and delete it
  for (let n = 1; n <= 4; n++) {
    await voice(n).click();
    const p = (await page.evaluate((t) => (globalThis as unknown as W).__harmonyGrid.lyricPoint(t), (n - 1) * 2 * M + 200))!;
    await page.mouse.click(p.x, p.y);
    const ed = page.getByRole('dialog', { name: 'Edit lyrics' });
    await expect(ed.getByLabel('Lyric text')).toHaveValue(ROUND_TEXT);
    await ed.getByRole('button', { name: 'Delete' }).click();
  }
  expect((await song(page)).lyricPhrases).toEqual([]);

  // Voice 1: drag along the Lyrics strip over its 8 measures, then type the words
  await voice(1).click();
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  const a = (await page.evaluate(() => (globalThis as unknown as W).__harmonyGrid.lyricPoint(10)))!;
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  const b = (await page.evaluate((t) => (globalThis as unknown as W).__harmonyGrid.lyricPoint(t), 8 * M - 10))!;
  await page.mouse.move((a.x + b.x) / 2, a.y, { steps: 5 });
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  const add = page.getByRole('dialog', { name: 'Add lyrics' });
  await expect(add).toBeVisible();
  await add.getByLabel('Lyric text').fill(ROUND_TEXT.replace('dream.', ''));
  // a short text: the counts warn
  await expect(page.getByTestId('lyric-counts')).toContainText('Voice 1: 26 syllables, 27 notes ⚠');
  await add.getByLabel('Lyric text').fill(ROUND_TEXT);
  await expect(page.getByTestId('lyric-counts')).toHaveText('Voice 1: 27 syllables, 27 notes');
  await expect(add.getByRole('button', { name: /Voice 1/ })).toHaveAttribute('aria-pressed', 'true');
  await add.getByRole('button', { name: 'Add' }).click();
  await expect(add).toBeHidden();
  let s = await song(page);
  expect(s.lyricPhrases).toHaveLength(1);
  expect(s.lyricPhrases[0]).toMatchObject({ start: 0, end: 8 * M, partIds: ['v1'], verse: 1, text: ROUND_TEXT });

  // "Duplicate phrase to part at offset…": voices 2–4 enter 2, 4 and 6 measures later
  const p1 = (await page.evaluate(() => (globalThis as unknown as W).__harmonyGrid.lyricPoint(200)))!;
  await page.mouse.click(p1.x, p1.y);
  const ed = page.getByRole('dialog', { name: 'Edit lyrics' });
  await ed.getByText('Duplicate phrase to part at offset…').click();
  for (const [n, by] of [[2, 2], [3, 4], [4, 6]] as const) {
    await ed.getByLabel('Duplicate to part').selectOption({ label: `Voice ${n}` });
    await ed.getByLabel('Offset', { exact: true }).fill(String(by));
    await ed.getByLabel('Offset unit').selectOption('measures');
    await ed.getByRole('button', { name: 'Duplicate', exact: true }).click();
    await expect(ed.getByRole('status')).toHaveText(`Copied to Voice ${n}, ${by} measures later.`);
  }
  await ed.getByRole('button', { name: 'Cancel' }).click();
  s = await song(page);
  expect(s.lyricPhrases.map((p) => [p.partIds, p.start, p.end])).toEqual([
    [['v1'], 0, 8 * M],
    [['v2'], 2 * M, 10 * M],
    [['v3'], 4 * M, 12 * M],
    [['v4'], 6 * M, 14 * M],
  ]);
  // each voice's strip shows its own copy with no warning bracket
  for (let n = 1; n <= 4; n++) {
    await voice(n).click();
    await expect(page.getByTestId('lyric-lane')).toHaveAttribute('data-warnings', '0');
  }

  // close score needs staff groups: voices 1–2 on the upper staff, 3–4 on the lower
  await page.getByRole('button', { name: 'Parts…' }).click();
  const groups = await page.getByLabel('Staff group').all();
  for (const [i, g] of groups.entries()) {
    await g.fill(i < 2 ? 'upper' : 'lower');
    await g.press('Enter');
  }
  await page.getByRole('dialog', { name: 'Parts' }).getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Export…' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Export' });

  // one staff per part: each voice's words under its own staff, entering in m. 1, 3, 5, 7
  await dialog.getByLabel('One staff per part', { exact: true }).check();
  let syl = lyricsOf((await read(await download(page, 'export-musicxml'))).toString('utf8'));
  const parts = [...new Set(syl.map((x) => x.part))];
  expect(parts).toHaveLength(4);
  parts.forEach((p, i) => {
    const mine = syl.filter((x) => x.part === p);
    expect(words(mine)).toBe(WORDS);
    expect(mine[0]!.measure).toBe(String(2 * i + 1));
    expect(mine.at(-1)!.measure).toBe(String(2 * i + 8));
  });
  expectPdfLyrics(pdfText(await read(await download(page, 'export-pdf'))), 'per-part PDF');

  // close score: two staves, each with two named lyric lines (the rhythms differ, so nothing merges)
  await dialog.getByLabel('Close score (staff groups)', { exact: true }).check();
  syl = lyricsOf((await read(await download(page, 'export-musicxml'))).toString('utf8'));
  const [upper, lower] = [...new Set(syl.map((x) => x.part))];
  const line = (part: string, v: string) => syl.filter((x) => x.part === part && x.voice === v);
  const lines = [line(upper!, '1'), line(upper!, '2'), line(lower!, '1'), line(lower!, '2')];
  lines.forEach((l, i) => {
    expect(words(l), `Voice ${i + 1}`).toBe(WORDS);
    expect(l.every((x) => x.name === `Voice ${i + 1}`)).toBe(true);
    expect(l[0]!.measure).toBe(String(2 * i + 1));
  });
  expectPdfLyrics(pdfText(await read(await download(page, 'export-pdf'))), 'close-score PDF');

  // part sheets: one file per voice, each with only its own words
  await dialog.getByLabel('Individual part sheets', { exact: true }).check();
  const zip = unzip(await read(await download(page, 'export-musicxml')));
  expect([...zip.keys()]).toEqual([1, 2, 3, 4].map((n) => `Row, Row, Row Your Boat - Voice ${n}.musicxml`));
  [...zip.values()].forEach((x, i) => {
    const mine = lyricsOf(x.toString('utf8'));
    expect(words(mine)).toBe(WORDS);
    expect(mine[0]!.measure).toBe(String(2 * i + 1));
  });
  expectPdfLyrics(pdfText(await read(await download(page, 'export-pdf'))), 'part-sheet PDF');
});
