import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Help Manual for 1990s Tailoring System (help-manual/index.html)', () => {
  it('contains standalone HTML manual with schematic SVG diagrams, 90s ЦОТШЛ terms, Fit & Style, and Seam Allowances', async () => {
    const manualPath = path.resolve(process.cwd(), 'help-manual', 'index.html');
    const html = await fs.readFile(manualPath, 'utf-8');

    expect(html).toContain('<!doctype html>');

    // Проверяем наличие всех запрошенных классических мерок 90-х
    for (const term of ['СгIII', 'Шс', 'Шг', 'ДтсII', 'ДтпII', 'Впк', 'Впрз', 'Оп']) {
      expect(html).toContain(term);
    }

    // Проверяем разделы «Посадка и фасон» и «Припуски на швы»
    expect(html).toContain('Посадка и фасон');
    expect(html).toContain('Припуски на швы');

    // Проверяем наличие 4 встроенных схематических SVG-иллюстраций и отсутствие внешних CDN-скриптов
    const svgOpenCount = (html.match(/<svg\b/g) ?? []).length;
    const svgCloseCount = (html.match(/<\/svg>/g) ?? []).length;
    expect(svgOpenCount).toBe(4);
    expect(svgCloseCount).toBe(4);
    expect(html).not.toMatch(/<script[^>]+src=/i);
  });
});
