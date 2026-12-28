import { describe, expect, it } from 'vitest';
import {
  buildFullSegmentMeasurement,
  buildRulerMeasurement,
  collectPieceSnapPoints,
  findNearestContourHit,
  findNearestSnapPoint,
  measureContourSubArc,
} from '../src/core/geometry/measureTools';
import { addPoints } from '../src/core/geometry/math';
import { packPatternPieces } from '../src/core/layout/packer';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import {
  MY_SIZE_FIT,
  MY_SIZE_PRESET,
  PRINT_DEFAULT,
} from '../src/data/presets';

describe('Stage 8.2 (v1.4): Interactive Ruler & Tailor Curvimeter on Canvas', () => {
  it('1. snaps Ruler accurately to piece vertices and notches and computes exact mm/cm distances and projections', () => {
    const bundle = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);
    const canvas = packPatternPieces(bundle.pieces, { printOptions: PRINT_DEFAULT });

    const snaps = collectPieceSnapPoints(canvas.pieces, true);
    expect(snaps.length).toBeGreaterThan(25);

    const front = canvas.pieces.find((p) => p.id === 'front')!;
    const frontNotchWorld = addPoints(front.origin, front.notches[0].seamPoint);

    // Подносим курсор на 3.5 мм к передней надсечке -> магнит обязан точно захватить координату надсечки
    const hitSnap = findNearestSnapPoint(
      { x: frontNotchWorld.x + 2.5, y: frontNotchWorld.y - 2.0 },
      snaps,
      10,
    );
    expect(hitSnap).not.toBeNull();
    expect(hitSnap!.kind).toBe('notch');
    expect(hitSnap!.point.x).toBeCloseTo(frontNotchWorld.x, 4);
    expect(hitSnap!.point.y).toBeCloseTo(frontNotchWorld.y, 4);

    // Измеряем линейкой ширину полустана Полочки под проймой (от сгиба x=0 до Arm_side x=355 мм)
    const sideSeg = front.seamContour.segments.find((s) => s.label === 'front-side')!;
    const foldAtUnderarm = addPoints(front.origin, { x: 0, y: sideSeg.p0.y });
    const underarmWorld = addPoints(front.origin, sideSeg.p0);

    const ruler = buildRulerMeasurement(foldAtUnderarm, underarmWorld);
    // (1320 + 100) / 4 = 355.0 мм
    expect(ruler.distanceMm).toBeCloseTo(355.0, 2);
    expect(ruler.dxMm).toBeCloseTo(355.0, 2);
    expect(Math.abs(ruler.dyMm)).toBeLessThanOrEqual(0.01);
  });

  it('2. measures exact single-segment Bezier lengths and sub-arc distance from underarm to 80 mm notch via Curvimeter', () => {
    const bundle = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);
    const canvas = packPatternPieces(bundle.pieces, { printOptions: PRINT_DEFAULT });
    const front = canvas.pieces.find((p) => p.id === 'front')!;

    // 1) Полный замер одного криволинейного сегмента (Пройма переда) совпадает с метрикой ядра ±0.05 мм
    const armIdx = front.seamContour.segments.findIndex((s) => s.label === 'front-armscye');
    const fullArm = buildFullSegmentMeasurement(front, 'seam', armIdx);
    expect(Math.abs(fullArm.arcLengthMm - bundle.metrics.armscyeFrontMm)).toBeLessThanOrEqual(
      0.05,
    );

    // 2) Замер выбранного участка дуги: клик 1 в точку подмышки Arm_side, клик 2 в надсечку проймы переда (ровно 80.0 мм!)
    const armSeg = front.seamContour.segments[armIdx];
    const underarmWorld = addPoints(
      front.origin,
      armSeg.kind === 'cubic' ? armSeg.p3 : armSeg.p1,
    );
    const notchWorld = addPoints(front.origin, front.notches[0].seamPoint);

    const hitUnderarm = findNearestContourHit(underarmWorld, [front], {
      maxDistMm: 10,
    })!;
    const hitNotch = findNearestContourHit(notchWorld, [front], {
      maxDistMm: 10,
    })!;
    expect(hitUnderarm).not.toBeNull();
    expect(hitNotch).not.toBeNull();

    const subArc = measureContourSubArc(front, 'seam', hitUnderarm, hitNotch);
    expect(Math.abs(subArc.arcLengthMm - 80.0)).toBeLessThanOrEqual(0.25);
  });

  it('3. measures multi-segment curved chains accurately (e.g. half or full Sleeve cap across 4 Bezier segments)', () => {
    const bundle = generateTshirt(MY_SIZE_PRESET, MY_SIZE_FIT);
    const canvas = packPatternPieces(bundle.pieces, { printOptions: PRINT_DEFAULT });
    const sleeve = canvas.pieces.find((p) => p.id === 'sleeve')!;

    // Измеряем курвиметром переднюю ветвь оката рукава от вершины Cap_top (0,0) до передней подмышки Underarm_front
    // (проходит сразу через 2 сопряженных сегмента Безье: sleeve-cap-front-upper + sleeve-cap-front-lower!)
    const apexWorld = addPoints(sleeve.origin, { x: 0, y: 0 });
    const underFrontSeg = sleeve.seamContour.segments.find(
      (s) => s.label === 'sleeve-underarm-front',
    )!;
    const underFrontWorld = addPoints(sleeve.origin, underFrontSeg.p0);

    const hitApex = findNearestContourHit(apexWorld, [sleeve], { maxDistMm: 10 })!;
    const hitUnderFront = findNearestContourHit(underFrontWorld, [sleeve], {
      maxDistMm: 10,
    })!;

    const frontCapArc = measureContourSubArc(
      sleeve,
      'seam',
      hitApex,
      hitUnderFront,
    );

    // Также измеряем заднюю ветвь оката от Underarm_back до вершины Cap_top
    const underBackSeg = sleeve.seamContour.segments.find(
      (s) => s.label === 'sleeve-cap-back-lower',
    )!;
    const underBackWorld = addPoints(sleeve.origin, underBackSeg.p0);
    const hitUnderBack = findNearestContourHit(underBackWorld, [sleeve], {
      maxDistMm: 10,
    })!;

    const backCapArc = measureContourSubArc(
      sleeve,
      'seam',
      hitUnderBack,
      hitApex,
    );

    // Сумма двух измеренных курвиметром ветвей обязана равняться полной длине оката рукава ±0.2 мм!
    expect(
      Math.abs(
        frontCapArc.arcLengthMm + backCapArc.arcLengthMm - bundle.metrics.sleeveCapLengthMm,
      ),
    ).toBeLessThanOrEqual(0.2);
  });
});
