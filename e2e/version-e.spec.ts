/**
 * Version E "done when" (§12): warnings (§4.4), suggestion mode (§4.5), touch
 * polish (§11) and the #perf page. The §11 budgets themselves are measured on
 * the device with #perf; here it only has to run and report.
 */
import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

interface Note {
  id: string;
  partId: string;
  start: number;
  dur: number;
  midi: number;
}
interface StoreLike {
  getState(): {
    song: { title: string; notes: Note[] };
    ui: { pxPerBeat: number; range: unknown; suggest: boolean; warnings: { range: boolean; crossing: boolean; parallels: boolean }; activePartId: string; selectedNoteId: string | null };
  };
}
interface Dot {
  x: number;
  y: number;
  rank: number;
  midi: number;
  tick: number;
  end: number;
}
interface Hook {
  point(tick: number, midi: number): { x: number; y: number } | null;
  lanePoint(tick: number): { x: number; y: number } | null;
  suggestDots(): Dot[];
}
type W = { __harmonyGrid: Hook; __harmony: StoreLike; __hbPerf: { run(n?: number): Promise<unknown> } };

const state = (page: Page) => page.evaluate(() => (globalThis as unknown as W).__harmony.getState());
const notesOf = async (page: Page, partId: string) => (await state(page)).song.notes.filter((n) => n.partId === partId).sort((a, b) => a.start - b.start);

async function openExample(page: Page, name: RegExp): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.app')).toHaveAttribute('data-ready', 'yes');
  await page.locator('.title-btn').click();
  await page.getByRole('button', { name }).click();
  await expect.poll(async () => (await state(page)).song.title).toMatch(name);
  await expect(page.getByRole('dialog', { name: 'Songs' })).toBeHidden();
}
/** Keys go to the editor, not to a control that has focus. */
async function key(page: Page, k: string, times = 1): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let i = 0; i < times; i++) await page.keyboard.press(k);
}
async function clickNote(page: Page, n: Note): Promise<void> {
  const p = await page.evaluate(([t, m]) => (globalThis as unknown as W).__harmonyGrid.point(t!, m!), [n.start + 60, n.midi]);
  if (!p) throw new Error(`note ${n.id} is not visible`);
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await state(page)).ui.selectedNoteId).toBe(n.id);
}
const warningText = (page: Page) => page.getByTestId('note-warnings');

// ---------------------------------------------------------------------------
// §4.4 warnings

test('warnings: crossing, range and parallels are spelled out for the selected note; each can be turned off and stays off', async ({ page }) => {
  await openExample(page, /Jesus Loves Me/);
  // Harmony 1 (below Melody in score order) sings G4 over the melody's E4 on beat 2: a crossing
  let h1 = await notesOf(page, 'h1');
  await clickNote(page, h1[1]!);
  await expect(warningText(page)).toHaveText('⚠ voice crossing: above Melody');
  // beat 1 (C4 under G4) is fine
  await clickNote(page, h1[0]!);
  await expect(warningText(page)).toBeHidden();
  // three diatonic steps down: G3, under Harmony 1's A3–E5
  await key(page, 'ArrowDown', 3);
  await expect(warningText(page)).toHaveText('⚠ outside Harmony 1’s range A3–E5');
  await key(page, 'ArrowUp', 3);
  await expect(warningText(page)).toBeHidden();
  // beat 2 down to A3: C4/G4 → A3/E4 is a parallel 5th with the melody (both voices fall)
  await clickNote(page, h1[1]!);
  await key(page, 'ArrowDown', 6);
  h1 = await notesOf(page, 'h1');
  expect(h1[1]!.midi).toBe(57);
  await expect(warningText(page)).toHaveText('⚠ parallel 5ths with Melody');

  // Song panel: turn parallels off
  await page.getByRole('button', { name: 'Song…', exact: true }).click();
  const group = page.getByRole('group', { name: 'Warnings' });
  const parallels = group.getByRole('checkbox', { name: /Parallel 5ths and octaves/ });
  await expect(parallels).toBeChecked();
  await parallels.uncheck();
  await expect(warningText(page)).toBeHidden();
  expect((await state(page)).ui.warnings).toEqual({ range: true, crossing: true, parallels: false });

  // a preference, not part of the song: still off after a reload
  await page.reload();
  await expect(page.locator('.app')).toHaveAttribute('data-ready', 'yes');
  expect((await state(page)).ui.warnings.parallels).toBe(false);
  await page.getByRole('button', { name: 'Song…', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Warnings' }).getByRole('checkbox', { name: /Parallel 5ths and octaves/ })).not.toBeChecked();
  await page.getByRole('group', { name: 'Warnings' }).getByRole('checkbox', { name: /Parallel 5ths and octaves/ }).check();
  expect((await state(page)).ui.warnings.parallels).toBe(true);
});

// ---------------------------------------------------------------------------
// §4.5 suggestion mode

test('suggestion mode: S shows ranked dots in the empty slot, 1 places the top one, a tap places another, S hides them', async ({ page }) => {
  await openExample(page, /Jesus Loves Me/);
  await page.getByRole('radiogroup', { name: 'Active part' }).getByRole('radio').nth(1).click();
  expect((await state(page)).ui.activePartId).toBe('h1');
  // empty Harmony 1's first beat
  const first = (await notesOf(page, 'h1'))[0]!;
  await clickNote(page, first);
  await key(page, 'Delete');
  await expect.poll(async () => (await notesOf(page, 'h1')).length).toBe(6);
  await key(page, 'Escape');
  await key(page, 'ArrowLeft', 8); // cursor to the start

  await key(page, 's');
  await expect(page.getByRole('button', { name: 'Suggest' })).toHaveAttribute('aria-pressed', 'true');
  const dots = await page.evaluate(() => (globalThis as unknown as W).__harmonyGrid.suggestDots());
  const slot = dots.filter((d) => d.tick === 0).sort((a, b) => a.rank - b.rank);
  expect(slot.map((d) => d.rank)).toEqual([1, 2, 3]);
  expect(slot.every((d) => d.end === 480)).toBe(true); // up to the melody's next onset
  // C major under the melody's G4: the dots are chord tones in Harmony 1's range
  for (const d of slot) expect([0, 4, 7]).toContain(d.midi % 12);
  expect(slot.every((d) => d.midi >= 57 && d.midi <= 76)).toBe(true);

  await key(page, '1');
  let placed = (await notesOf(page, 'h1'))[0]!;
  expect(placed).toMatchObject({ start: 0, dur: 480, midi: slot[0]!.midi });
  await key(page, 'Control+z');
  await expect.poll(async () => (await notesOf(page, 'h1')).length).toBe(6);

  // tap the 2nd dot
  const again = (await page.evaluate(() => (globalThis as unknown as W).__harmonyGrid.suggestDots())).find((d) => d.tick === 0 && d.rank === 2)!;
  await page.mouse.click(again.x, again.y);
  placed = (await notesOf(page, 'h1'))[0]!;
  expect(placed).toMatchObject({ start: 0, dur: 480, midi: slot[1]!.midi });

  await key(page, 's');
  await expect(page.getByRole('button', { name: 'Suggest' })).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => (globalThis as unknown as W).__harmonyGrid.suggestDots())).toEqual([]);
});

// ---------------------------------------------------------------------------
// §11 touch (iPad emulation: touch events, coarse pointer)

async function ipad(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const { defaultBrowserType: _, ...descriptor } = devices['iPad Pro 11 landscape'];
  const ctx = await browser.newContext(descriptor);
  return { ctx, page: await ctx.newPage() };
}

test('touch: pinch zooms horizontally around the fingers, two-finger drag pans, a single tap still adds a note', async ({ browser }) => {
  const { ctx, page } = await ipad(browser);
  await openExample(page, /Jesus Loves Me/);
  const cdp = await ctx.newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', pts: Array<[number, number]>) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const view = () =>
    page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid=grid-scroller]')!;
      const r = el.getBoundingClientRect();
      const s = (globalThis as unknown as W).__harmony.getState();
      return { ppb: s.ui.pxPerBeat, sl: el.scrollLeft, st: el.scrollTop, left: r.left, top: r.top, notes: s.song.notes.length, range: s.ui.range };
    });
  const v0 = await view();
  const cx = v0.left + 300;
  const cy = v0.top + 200;
  const tickAt = (v: typeof v0, x: number) => ((v.sl + x - v.left) / v.ppb) * 480;

  // pinch out: fingers 120 → 240 px apart
  await touch('touchStart', [[cx - 60, cy], [cx + 60, cy]]);
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', [[cx - 60 - 6 * i, cy], [cx + 60 + 6 * i, cy]]);
    await page.waitForTimeout(16);
  }
  await touch('touchEnd', []);
  await page.waitForTimeout(100);
  const v1 = await view();
  expect(v1.ppb / v0.ppb).toBeCloseTo(2, 1);
  expect(Math.abs(tickAt(v1, cx) - tickAt(v0, cx))).toBeLessThan(30); // the music under the fingers stays put

  // two-finger drag: left 200, up 60 → the grid scrolls right and down by as much
  await touch('touchStart', [[cx - 50, cy + 40], [cx + 50, cy + 40]]);
  for (let i = 1; i <= 10; i++) {
    await touch('touchMove', [[cx - 50 - 20 * i, cy + 40 - 6 * i], [cx + 50 - 20 * i, cy + 40 - 6 * i]]);
    await page.waitForTimeout(16);
  }
  await touch('touchEnd', []);
  await page.waitForTimeout(100);
  const v2 = await view();
  expect(v2.sl - v1.sl).toBeCloseTo(200, -1);
  expect(v2.st - v1.st).toBeCloseTo(60, -1);
  expect(v2.ppb).toBe(v1.ppb);
  // the gestures added nothing and selected no range
  expect(v2.notes).toBe(v0.notes);
  expect(v2.range).toBeNull();

  // a one-finger tap on an empty cell adds a note (Harmony 1 is silent after bar 2; the
  // melody sings everywhere, so a tap there would replace its note, monophonic §3)
  await page.getByRole('radiogroup', { name: 'Active part' }).getByRole('radio').nth(1).tap();
  await expect.poll(async () => (await state(page)).ui.activePartId).toBe('h1');
  const t = 2 * 1920 + 480; // bar 3, beat 2
  const p = (await page.evaluate((tick) => (globalThis as unknown as W).__harmonyGrid.point(tick, 65), t))!;
  const box = (await page.getByTestId('grid-scroller').boundingBox())!;
  expect(p.x).toBeGreaterThan(box.x);
  expect(p.x + 10).toBeLessThan(box.x + box.width); // in view after the zoom and pan
  await page.touchscreen.tap(p.x + 10, p.y);
  await expect.poll(async () => (await view()).notes).toBe(v0.notes + 1);
  expect((await notesOf(page, 'h1')).at(-1)).toMatchObject({ start: t, midi: 65 });
  await ctx.close();
});

test('touch: every control is at least a 44 px target, in the main view and in every panel and popup', async ({ browser }) => {
  const { ctx, page } = await ipad(browser);
  await page.goto('/');
  await expect(page.locator('.app')).toHaveAttribute('data-ready', 'yes');
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
  const small = () =>
    page.evaluate(() => {
      const out: string[] = [];
      const sel = 'button, select, input, textarea, summary, a[href], label:has(input[type=checkbox]), label:has(input[type=radio])';
      for (const el of document.querySelectorAll<HTMLElement>(sel)) {
        if (el.matches('label input')) continue; // the label is the target
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
        if (r.width < 44 || r.height < 44) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
      return out;
    });
  expect(await small(), 'main view').toEqual([]);
  for (const name of ['Song…', 'Parts…', 'Export…', 'Mix…']) {
    await page.getByRole('button', { name, exact: true }).first().tap();
    const dialog = page.getByRole('dialog').first();
    await expect(dialog).toBeVisible();
    expect(await small(), name).toEqual([]);
    await dialog.getByRole('button', { name: 'Close' }).first().tap();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  // chord picker
  const lane = (await page.evaluate(() => (globalThis as unknown as W).__harmonyGrid.lanePoint(100)))!;
  await page.touchscreen.tap(lane.x, lane.y);
  await expect(page.locator('.picker')).toBeVisible();
  expect(await small(), 'chord picker').toEqual([]);
  await key(page, 'Escape');
  // long-press on a note: its menu
  const p = (await page.evaluate(() => (globalThis as unknown as W).__harmonyGrid.point(0, 67)))!;
  await page.touchscreen.tap(p.x + 10, p.y);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x + 10, y: p.y }] });
  await page.waitForTimeout(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByRole('menu')).toBeVisible();
  expect(await small(), 'note menu').toEqual([]);
  await ctx.close();
});

// ---------------------------------------------------------------------------
// §11 budgets: the #perf page runs and reports (the pass/fail that counts is on the iPad)

test('#perf: the 8-part × 128-measure check runs and reports edit and scroll timings', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/#perf');
  await expect(page.locator('.app')).toHaveAttribute('data-ready', 'yes');
  const panel = page.getByRole('region', { name: 'Performance check' });
  await expect(panel).toContainText('8-part × 128-measure');
  await panel.getByRole('button', { name: 'Run' }).click();
  await expect(panel).toHaveAttribute('data-results', /.+/, { timeout: 150_000 });
  const res = JSON.parse((await panel.getAttribute('data-results'))!) as {
    env: { notes: number; parts: number; measures: number };
    edits: { all: { total: { n: number; p95: number } } };
    scroll: Array<{ frames: number; draw: { p95: number } }>;
    preview: { pages: number } | null;
    pass: { edit: boolean; scroll: boolean };
  };
  expect(res.env).toMatchObject({ parts: 8, measures: 128 });
  expect(res.env.notes).toBeGreaterThan(3000);
  expect(res.edits.all.total.n).toBeGreaterThanOrEqual(100); // 40 each of add / move / chord (a move is skipped where the part has no note)
  expect(Number.isFinite(res.edits.all.total.p95)).toBe(true);
  expect(res.scroll.map((s) => s.frames)).toEqual([240, 240]);
  expect(res.preview?.pages).toBeGreaterThan(20);
  await expect(panel.getByText(/All edits \(budget p95/)).toBeVisible();
  // the saved songs are untouched: nothing of the perf song went to storage
  await page.goto('/');
  await expect(page.locator('.app')).toHaveAttribute('data-ready', 'yes');
  expect((await state(page)).song.notes.length).toBeLessThan(1000);
});
