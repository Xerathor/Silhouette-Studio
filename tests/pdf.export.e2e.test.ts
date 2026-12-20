import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { packPatternPieces } from '../src/core/layout/packer';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import { exportCalibrationPdf } from '../src/core/pdf/exportCalibration';
import { exportPatternPdf } from '../src/core/pdf/exportPdf';
import {
  FIT_DEFAULT,
  MY_SIZE_FIT,
  MY_SIZE_PRESET,
  PRINT_DEFAULT,
  XXXL_DEFAULT,
} from '../src/data/presets';

describe('Stage 4: End-to-End PDF Export Bundle Integrity', () => {
  it('exports valid non-empty binary PDFs for full XXXL T-shirt pattern (19 pages) and 300x300 mm calibration (4 pages)', async () => {
    const bundle = generateTshirt(XXXL_DEFAULT, FIT_DEFAULT, {
      sizeLabel: 'XXXL',
      generatedDate: '2026-12-19',
    });
    const canvas = packPatternPieces(bundle.pieces, {
      gapMm: 24,
      printOptions: PRINT_DEFAULT,
    });

    const patternPdf = await exportPatternPdf({
      canvas,
      printOptions: PRINT_DEFAULT,
      measurements: bundle.measurements,
      fit: bundle.fit,
      metrics: bundle.metrics,
      title: 'Базовая трикотажная футболка',
      sizeLabel: 'XXXL',
      generatedDate: '2026-12-19',
    });

    const calibrationPdf = await exportCalibrationPdf(PRINT_DEFAULT);

    // Проверяем PDF-заголовок %PDF-
    const headerPattern = Buffer.from(patternPdf.pdfBytes.slice(0, 5)).toString('ascii');
    const headerCalib = Buffer.from(calibrationPdf.pdfBytes.slice(0, 5)).toString('ascii');
    expect(headerPattern).toBe('%PDF-');
    expect(headerCalib).toBe('%PDF-');
    expect(patternPdf.totalPages).toBe(19);
    expect(calibrationPdf.tileGrid.printableTiles.length).toBe(4);

    const artifactOutDir = process.env.STAGE4_ARTIFACT_OUT_DIR;
    if (artifactOutDir) {
      await fs.mkdir(artifactOutDir, { recursive: true });
      await fs.writeFile(
        path.join(artifactOutDir, 'tshirt-xxxl-A4-1to1.pdf'),
        patternPdf.pdfBytes,
      );
      await fs.writeFile(
        path.join(artifactOutDir, 'calibration-300x300mm-A4.pdf'),
        calibrationPdf.pdfBytes,
      );
    }
  });

  it('exports valid A4 PDF for user personal MY_SIZE_PRESET (1320/1220/1500, shoulder 471/45, bicep 480, armscye 270, drop 35)', async () => {
    const bundle = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT, {
      sizeLabel: 'XXXL (MY_SIZE)',
      generatedDate: '2026-12-20',
    });
    expect(
      Math.abs(bundle.metrics.sleeveCapEaseActualPercent - MY_SIZE_FIT.sleeveCapEasePercent),
    ).toBeLessThanOrEqual(0.5);

    const canvas = packPatternPieces(bundle.pieces, {
      gapMm: 24,
      printOptions: PRINT_DEFAULT,
    });

    const mySizePdf = await exportPatternPdf({
      canvas,
      printOptions: PRINT_DEFAULT,
      measurements: bundle.measurements,
      fit: bundle.fit,
      metrics: bundle.metrics,
      title: 'Базовая трикотажная футболка',
      sizeLabel: 'XXXL (MY_SIZE)',
      generatedDate: '2026-12-20',
    });

    const header = Buffer.from(mySizePdf.pdfBytes.slice(0, 5)).toString('ascii');
    expect(header).toBe('%PDF-');
    expect(mySizePdf.totalPages).toBeGreaterThanOrEqual(20);

    const artifactOutDir = process.env.STAGE4_ARTIFACT_OUT_DIR;
    if (artifactOutDir) {
      await fs.mkdir(artifactOutDir, { recursive: true });
      await fs.writeFile(
        path.join(artifactOutDir, 'tshirt-my-size-A4-1to1.pdf'),
        mySizePdf.pdfBytes,
      );
    }
  });
});
