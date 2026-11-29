import { saveFile } from '../../core/download/saveFile';

/** Saves CSV text as a file. Keeps the UTF-8 BOM so Excel reads Vietnamese (fetch's text() drops it). */
export function saveCsv(text: string, filename: string) {
  saveFile(text.startsWith('﻿') ? text : `﻿${text}`, filename, 'text/csv;charset=utf-8');
}
