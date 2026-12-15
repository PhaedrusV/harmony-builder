/**
 * Version B "done when": the §13 fixture entered by hand (mouse clicks on the
 * grid, keys for durations and parts, the lane's context menu for span edits,
 * the chord picker for the declared chords) gives the specified labels.
 */
import { expect, test, type Page } from '@playwright/test';

const PPQ = 480;
const BAR = 4 * PPQ;
const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midiOf = (n: string): number => 12 * (Number(n.slice(-1)) + 1) + STEP[n[0]!]!;

interface Hook {
  point(tick: number, midi: number): { x: number; y: number } | null;
  lanePoint(tick: number): { x: number; y: number } | null;
  badgePoint(spanId: string): { x: number; y: number } | null;
}
interface StoreLike {
  getState(): {
    song: { notes: Array<{ midi: number }>; chordSpans: Array<{ start: number; end: number }> };
    analysis: { spans: Array<{ spanId: string; name: string; label: string; picked?: { mismatch: boolean }; extensionMask: number }> };
  };
}
/** The page's test hooks (src/editor/App.tsx, GridView.tsx). Kept local: a `declare global` would leak into the app's typecheck. */
type W = { __harmonyGrid: Hook; __harmony: StoreLike };

function editor(page: Page) {
  const click = async (tick: number, midi: number, button: 'left' | 'right' = 'left') => {
    const p = await page.evaluate(([t, m]) => (globalThis as unknown as W).__harmonyGrid.point(t!, m!), [tick, midi]);
    if (!p) throw new Error(`row ${midi} is not visible`);
    await page.mouse.click(p.x, p.y, { button });
  };
  const lane = async (tick: number) => (await page.evaluate((t) => (globalThis as unknown as W).__harmonyGrid.lanePoint(t), tick))!;
  return {
    click,
    lane,
    /** "G4 E4 | G4:2" — notes in order, ":2" = half note; quarter otherwise. */
    async enter(line: string) {
      let t = 0;
      for (const tok of line.split(/[\s|]+/).filter(Boolean)) {
        const [n, beats] = tok.split(':');
        const dur = (Number(beats) || 1) * PPQ;
        await page.keyboard.press(dur === 2 * PPQ ? 'r' : 'e');
        await click(t + 150, midiOf(n!));
        t += dur;
      }
      await page.keyboard.press('Escape');
    },
    async spanMenu(tick: number, item: string) {
      const p = await lane(tick);
      await page.mouse.click(p.x, p.y, { button: 'right' });
      await page.getByRole('button', { name: item, exact: true }).click();
    },
    async pick(tick: number, roman: string) {
      const p = await lane(tick);
      await page.mouse.click(p.x, p.y);
      await page.locator('.picker .chip', { has: page.locator('.roman', { hasText: new RegExp(`^${roman}$`) }) }).first().click();
    },
    labels: () => page.evaluate(() => (globalThis as unknown as W).__harmony.getState().analysis.spans.slice(0, 3).map((s) => s.label)),
    span0: () => page.evaluate(() => {
      const a = (globalThis as unknown as W).__harmony.getState().analysis.spans[0]!;
      return { name: a.name, mismatch: a.picked?.mismatch, ext: a.extensionMask };
    }),
  };
}

test('enter the §13 fixture by hand; labels, mismatch, undo and autosave', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.waitForSelector('[data-ready=yes]');
  const ed = editor(page);

  await ed.enter('G4 E4 E4 D4 | E4 G4 G4:2 | A4 A4 C5 A4 | A4 G4 G4:2'); // melody is active on a new song
  await page.keyboard.press('Tab'); // → Harmony 1
  await ed.enter('C4 G4 G4 E4 | G4 C5 C5:2');
  expect(await page.evaluate(() => (globalThis as unknown as W).__harmony.getState().song.notes.length)).toBe(21);

  // spans: C (bars 1–2) | F (bar 3 → bar 4 beat 1) | C (bar 4 beats 2–4)
  await ed.spanMenu(BAR / 2, 'Merge with next');
  await ed.spanMenu(3 * BAR + PPQ, 'Split here');
  await ed.spanMenu(2 * BAR + PPQ, 'Merge with next');
  const spans = await page.evaluate(() =>
    [...(globalThis as unknown as W).__harmony.getState().song.chordSpans].sort((a, b) => a.start - b.start).slice(0, 3).map((s) => [s.start, s.end]),
  );
  expect(spans).toEqual([[0, 2 * BAR], [2 * BAR, 3 * BAR + PPQ], [3 * BAR + PPQ, 4 * BAR]]);

  await ed.pick(PPQ, 'I');
  await ed.pick(2 * BAR + PPQ, 'IV');
  await ed.pick(3 * BAR + 2 * PPQ, 'I');
  expect(await ed.labels()).toEqual(['C', 'F · no root', 'C · no root, 3rd']);
  await expect(page.getByTestId('focus-chord')).toBeVisible();

  // §13 test 2: a harmony B in span 1 → Cmaj7, mismatch against the picked C, extension tint
  await page.keyboard.press('Alt+Digit3');
  await ed.click(2 * PPQ + 150, midiOf('B3'));
  expect(await ed.span0()).toEqual({ name: 'Cmaj7', mismatch: true, ext: 1 << 11 });
  const id = await page.evaluate(() => (globalThis as unknown as W).__harmony.getState().analysis.spans[0]!.spanId);
  const badge = (await page.evaluate((s) => (globalThis as unknown as W).__harmonyGrid.badgePoint(s), id))!;
  await page.mouse.click(badge.x, badge.y);
  await expect(page.locator('.badge-pop')).toContainText('Picked C, sounding Cmaj7');
  await page.keyboard.press('Escape');

  // test 3: delete it → back to C; undo / redo
  await page.keyboard.press('Delete');
  expect((await ed.span0()).name).toBe('C');
  await page.keyboard.press('Control+z');
  expect((await ed.span0()).name).toBe('Cmaj7');
  await page.keyboard.press('Control+Shift+z');
  expect((await ed.span0()).name).toBe('C');

  // autosave survives a reload
  await page.waitForTimeout(700);
  await page.reload();
  await page.waitForSelector('[data-ready=yes]');
  expect(await page.evaluate(() => (globalThis as unknown as W).__harmony.getState().song.notes.length)).toBe(21);
  expect(await ed.labels()).toEqual(['C', 'F · no root', 'C · no root, 3rd']);
  expect(errors).toEqual([]);
});
