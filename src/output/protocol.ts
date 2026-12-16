/** Messages between the editor and the Verovio render worker. */
import type { ExportSettings } from '../export/settings';
import type { Song } from '../model/types';
import type { RenderResult } from './renderCore';

export interface RenderRequest {
  id: number;
  song: Song;
  settings: ExportSettings;
  noteIds: boolean;
}

export type RenderResponse = { id: number; ok: true; result: RenderResult } | { id: number; ok: false; error: string };
