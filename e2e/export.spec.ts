/**
 * Version C "done when": the §13 fixture exports correctly in all three
 * layouts. Drives the real export dialog and checks every download against
 * the live preview (pages, staves, parts). Pixel-level PDF-vs-preview
 * comparison is in the README ("Checking the PDF against the preview").
 */
import { expect, test, type Download, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addLine, createSong, makeChordSpan, makePart } from '../src/model/factory';
import { DEFAULT_SETTINGS, serializeSong } from '../src/model/schema';
import { PPQ } from '../src/model/types';

type StoreLike = { getState(): { ui: { selectedNoteId: string | null; activePartId: string }; song: { notes: Array<{ id: string; partId: string; midi: number }> } } };
type W = { __harmony: StoreLike };

const read = async (d: Download): Promise<Buffer> => readFileSync((await d.path())!);
/** PDF page objects ("/Type /Page", not "/Pages"). */
const pdfPages = (b: Buffer): number => (b.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
/** Entry names from a zip's central directory. */
function zipNames(b: Buffer): string[] {
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = b.readUInt32LE(eocd + 16);
  const names: string[] = [];
  for (let i = 0; i < b.readUInt16LE(eocd + 10); i++) {
    const n = b.readUInt16LE(p + 28);
    names.push(b.subarray(p + 46, p + 46 + n).toString('utf8'));
    p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return names;
}

async function previewGen(page: Page): Promise<number> {
  return Number(await page.locator('.preview-body').getAttribute('data-gen'));
}
/** Run `change`, then wait for the preview to engrave again (debounced 300 ms). */
async function rerender(page: Page, change: () => Promise<void>): Promise<void> {
  const before = await previewGen(page);
  await change();
  await expect.poll(() => previewGen(page), { timeout: 30_000 }).toBeGreaterThan(before);
  await page.waitForTimeout(400); // nothing else pending
}
async function download(page: Page, testId: string): Promise<Download> {
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId(testId).click()]);
  return d;
}
async function openExample(page: Page, name: RegExp): Promise<void> {
  await page.goto('/');
  await expect(page.locator('.app')).toHaveAttribute('data-ready', 'yes');
  await page.locator('.title-btn').click();
  await page.getByRole('button', { name }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => previewGen(page), { timeout: 60_000 }).toBeGreaterThan(0);
}

test('the §13 fixture exports in all three layouts, matching the preview', async ({ page }) => {
  await openExample(page, /Jesus Loves Me/);
  // put both parts in one staff group so the close score really merges them
  await page.getByRole('button', { name: 'Parts…' }).click();
  for (const input of await page.getByLabel('Staff group').all()) {
    await input.fill('upper');
    await input.press('Enter');
  }
  await page.getByRole('dialog', { name: 'Parts' }).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Export…' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Export' });

  const layouts = [
    { label: 'One staff per part', staves: 2, files: 1 },
    { label: 'Close score (staff groups)', staves: 1, files: 1 },
    { label: 'Individual part sheets', staves: 1, files: 2 },
  ];
  for (const l of layouts) {
    const radio = dialog.getByLabel(l.label, { exact: true });
    if (await radio.isChecked()) await radio.check();
    else await rerender(page, () => radio.check());

    const previewPages = await page.getByTestId('preview-page').count();
    const staves = await page.locator('.preview-file').first().locator('g.measure').first().locator('g.staff').count();
    expect(staves, `${l.label}: staves per system`).toBe(l.staves);
    expect(await page.locator('.preview-file').count()).toBe(l.files);

    const pdf = await download(page, 'export-pdf');
    expect(pdf.suggestedFilename()).toBe(l.files > 1 ? 'Jesus Loves Me - parts.pdf' : 'Jesus Loves Me.pdf');
    const bytes = await read(pdf);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdfPages(bytes), `${l.label}: PDF pages = preview pages`).toBe(previewPages);
    // Verovio's text glyphs (♩, ♭) need the embedded Leipzig subset
    expect(bytes.toString('latin1')).toMatch(/\/FontFile2/);
    await expect(page.getByTestId('export-result')).toContainText(`${previewPages} page`);

    const xml = await download(page, 'export-musicxml');
    const data = await read(xml);
    if (l.files > 1) {
      expect(xml.suggestedFilename()).toBe('Jesus Loves Me - MusicXML parts.zip');
      expect(zipNames(data)).toEqual(['Jesus Loves Me - Melody.musicxml', 'Jesus Loves Me - Harmony 1.musicxml']);
    } else {
      expect(xml.suggestedFilename()).toBe('Jesus Loves Me.musicxml');
      const text = data.toString('utf8');
      expect(text).toContain('<score-partwise version="4.0">');
      expect(text.match(/<score-part /g)?.length).toBe(l.staves);
      expect(text).not.toContain('<note id='); // preview-only ids stay out of files
    }
  }

  // part sheets as separate PDFs in a zip
  await rerender(page, () => dialog.getByLabel('Separate PDFs in a zip', { exact: true }).check());
  const z = await download(page, 'export-pdf');
  expect(z.suggestedFilename()).toBe('Jesus Loves Me - parts.zip');
  expect(zipNames(await read(z))).toEqual(['Jesus Loves Me - Melody.pdf', 'Jesus Loves Me - Harmony 1.pdf']);

  const proj = await download(page, 'export-project');
  expect(proj.suggestedFilename()).toBe('Jesus Loves Me.harmony.json');
  expect(JSON.parse((await read(proj)).toString('utf8')).title).toBe('Jesus Loves Me');
});

test('Δ7 chord style in the PDF, page settings, and tap-to-select from the preview', async ({ page }) => {
  // a four-part Cmaj7 song in the Δ7 chord style, opened from a project file
  const song = createSong({ title: 'Delta Check', settings: { ...DEFAULT_SETTINGS, chordStyle: 'Δ7' } });
  const parts = ['Tenor', 'Lead', 'Baritone', 'Bass'].map((name, order) => makePart({ id: `p${order}`, name, order, clef: order < 2 ? 'treble8vb' : 'bass', rangeLow: 36, rangeHigh: 72 }));
  song.parts = parts;
  addLine(song, 'p0', 0, 'B4w');
  addLine(song, 'p1', 0, 'G4w');
  addLine(song, 'p2', 0, 'E4w');
  addLine(song, 'p3', 0, 'C3w');
  song.lengthTicks = 4 * PPQ;
  song.chordSpans = [makeChordSpan(0, 4 * PPQ)];

  await page.goto('/');
  await expect(page.locator('.app')).toHaveAttribute('data-ready', 'yes');
  await page.locator('.title-btn').click();
  await page.locator('.chip.file input[type=file]').setInputFiles({ name: 'delta.harmony.json', mimeType: 'application/json', buffer: Buffer.from(serializeSong(song)) });
  await page.keyboard.press('Escape');
  await expect(page.locator('.preview-body')).toContainText('Δ7');

  await page.getByRole('button', { name: 'Export…' }).first().click();
  await rerender(page, async () => {
    await page.getByLabel('Paper').selectOption('a4');
  });
  await expect(page.locator('.preview-sum')).toContainText('A4 · 100%');
  // the preview's page is A4 (Verovio page units: tenths of a mm)
  await expect(page.getByTestId('preview-page').first().locator('svg').first()).toHaveAttribute('viewBox', '0 0 2100 2970');

  const pdf = await read(await download(page, 'export-pdf'));
  const s = pdf.toString('latin1');
  expect(s).toMatch(/\/MediaBox \[0 0 595\.2\d* 841\.8\d*\]/);
  expect(s).toMatch(/\/BaseFont \/Symbol/); // Δ drawn from the standard Symbol font
  await expect(page.getByTestId('export-result')).not.toContainText('can\'t show');

  // tap the bass note in the preview: the grid selects it
  await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Close' }).click();
  const bass = (await page.evaluate(() => (globalThis as unknown as W).__harmony.getState().song.notes.find((n) => n.partId === 'p3')))!;
  // a whole note's centre is the hollow of its notehead: the tap lands on the
  // page, and the nearest-note rule picks the note (force skips Playwright's hit-target check)
  await page.locator('.preview g.note').last().click({ force: true });
  const ui = await page.evaluate(() => (globalThis as unknown as W).__harmony.getState().ui);
  expect(ui.selectedNoteId).toBe(bass.id);
  expect(ui.activePartId).toBe('p3');
  await expect(page.locator('.preview .hb-sel')).toHaveCount(1);
});
