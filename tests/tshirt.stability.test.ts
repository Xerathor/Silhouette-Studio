import { describe, expect, it } from 'vitest';
import {
  sampleContourVertices,
  segmentEndPoint,
  segmentStartPoint,
} from '../src/core/geometry/bezier';
import {
  distanceBetween,
  hasPolygonSelfIntersections,
  isValidPoint,
} from '../src/core/geometry/math';
import { packPatternPieces } from '../src/core/layout/packer';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import type { TshirtFitOptions, TshirtMeasurements } from '../src/core/types';
import {
  FIT_DEFAULT,
  MY_SIZE_FIT,
  MY_SIZE_PRESET,
  PRINT_DEFAULT,
  XXXL_DEFAULT,
} from '../src/data/presets';

function scaleMeasurements(
  base: TshirtMeasurements,
  factor: number,
): TshirtMeasurements {
  return {
    chest: Math.round(base.chest * factor),
    waist: Math.round(base.waist * factor),
    hip: Math.round(base.hip * factor),
    neck: Math.round(base.neck * factor),
    shoulderWidth: Math.round(base.shoulderWidth * factor),
    shoulderSlope: Math.round(base.shoulderSlope * factor),
    garmentLength: Math.round(base.garmentLength * factor),
    bicep: Math.round(base.bicep * factor),
    sleeveLength: Math.round(base.sleeveLength * factor),
  };
}

interface StabilityCase {
  name: string;
  measurements: TshirtMeasurements;
  fit: TshirtFitOptions;
}

const STABILITY_MATRIX: StabilityCase[] = [
  {
    name: '1. Baseline XXXL_DEFAULT',
    measurements: XXXL_DEFAULT,
    fit: FIT_DEFAULT,
  },
  {
    name: '2. MY_SIZE_PRESET (Ог 1320 / От 1220 / Об 1500, плечи 471/45, пройма 270, баланс 35)',
    measurements: MY_SIZE_PRESET,
    fit: MY_SIZE_FIT,
  },
  {
    name: '3. All measurements +15%',
    measurements: scaleMeasurements(XXXL_DEFAULT, 1.15),
    fit: FIT_DEFAULT,
  },
  {
    name: '4. All measurements -15%',
    measurements: scaleMeasurements(XXXL_DEFAULT, 0.85),
    fit: FIT_DEFAULT,
  },
  {
    name: '5. Extreme belly (waist = chest + 80)',
    measurements: { ...XXXL_DEFAULT, waist: XXXL_DEFAULT.chest + 80 },
    fit: FIT_DEFAULT,
  },
  {
    name: '6. Prominent hips (hip = chest + 100)',
    measurements: { ...XXXL_DEFAULT, hip: XXXL_DEFAULT.chest + 100 },
    fit: FIT_DEFAULT,
  },
  {
    name: '7. Very large bicep (bicep = 500 mm)',
    measurements: { ...XXXL_DEFAULT, bicep: 500 },
    fit: FIT_DEFAULT,
  },
  {
    name: '8. Slimmer bicep on XXXL torso (bicep = 350 mm)',
    measurements: { ...XXXL_DEFAULT, bicep: 350 },
    fit: FIT_DEFAULT,
  },
  {
    name: '9. Zero front hem drop (frontHemDrop = 0 mm)',
    measurements: XXXL_DEFAULT,
    fit: { ...FIT_DEFAULT, frontHemDrop: 0 },
  },
  {
    name: '10. Maximum front hem drop (frontHemDrop = 25 mm)',
    measurements: XXXL_DEFAULT,
    fit: { ...FIT_DEFAULT, frontHemDrop: 25 },
  },
  {
    name: '11. Zero seam & hem allowances (0 mm)',
    measurements: XXXL_DEFAULT,
    fit: { ...FIT_DEFAULT, seamAllowance: 0, hemAllowance: 0 },
  },
  {
    name: '12. Overlock 7 mm seam allowance',
    measurements: XXXL_DEFAULT,
    fit: { ...FIT_DEFAULT, seamAllowance: 7, hemAllowance: 20 },
  },
  {
    name: '13. Wide 15 mm seam allowance & 35 mm hem',
    measurements: XXXL_DEFAULT,
    fit: { ...FIT_DEFAULT, seamAllowance: 15, hemAllowance: 35 },
  },
  {
    name: '14. Manual armscyeDepth & anomalous wide shoulders guard',
    measurements: { ...XXXL_DEFAULT, armscyeDepth: 260, shoulderWidth: 670 },
    fit: { ...FIT_DEFAULT, sleeveCapEasePercent: 2.5 },
  },
];

describe('7.3. Parametric Stability Stress Matrix (tshirt.stability.test.ts)', () => {
  it('runs >= 12 distinct parametric configurations', () => {
    expect(STABILITY_MATRIX.length).toBeGreaterThanOrEqual(12);
  });

  for (const testCase of STABILITY_MATRIX) {
    it(`maintains valid closed geometry, zero self-intersections, and seam matching for: ${testCase.name}`, () => {
      const bundle = generateTshirt(testCase.measurements, testCase.fit);
      expect(bundle.pieces.length).toBe(4);

      // Проверка сопряжения швов и посадки оката в пределах допусков
      expect(
        Math.abs(bundle.metrics.sideBackMm - bundle.metrics.sideFrontMm),
      ).toBeLessThanOrEqual(0.5);
      expect(
        Math.abs(bundle.metrics.shoulderBackMm - bundle.metrics.shoulderFrontMm),
      ).toBeLessThanOrEqual(0.5);
      expect(bundle.metrics.sleeveCapEaseActualPercent).toBeGreaterThanOrEqual(0.0);
      expect(bundle.metrics.sleeveCapEaseActualPercent).toBeLessThanOrEqual(4.0);
      expect(
        Math.abs(
          bundle.metrics.sleeveCapEaseActualPercent - testCase.fit.sleeveCapEasePercent,
        ),
      ).toBeLessThanOrEqual(0.5);

      for (const piece of bundle.pieces) {
        // Проверка конечности координат и замкнутости
        for (const contour of [piece.seamContour, piece.cutContour]) {
          for (let i = 0; i < contour.segments.length; i += 1) {
            const seg = contour.segments[i];
            const next = contour.segments[(i + 1) % contour.segments.length];
            expect(isValidPoint(seg.p0)).toBe(true);
            expect(isValidPoint(segmentEndPoint(seg))).toBe(true);
            expect(
              distanceBetween(segmentEndPoint(seg), segmentStartPoint(next)),
            ).toBeLessThanOrEqual(0.01);
          }
        }

        // Отсутствие самопересечений на основном контуре и контуре припуска
        const seamVerts = sampleContourVertices(piece.seamContour, 0.5);
        const cutVerts = sampleContourVertices(piece.cutContour, 0.5);
        expect(hasPolygonSelfIntersections(seamVerts)).toBe(false);
        expect(hasPolygonSelfIntersections(cutVerts)).toBe(false);
      }

      // Проверка корректной раскладки на холсте
      const packed = packPatternPieces(bundle.pieces, {
        gapMm: 20,
        printOptions: PRINT_DEFAULT,
      });
      expect(Number.isFinite(packed.widthMm)).toBe(true);
      expect(Number.isFinite(packed.heightMm)).toBe(true);
      expect(packed.widthMm).toBeGreaterThan(100);
      expect(packed.heightMm).toBeGreaterThan(100);
    });
  }
});
