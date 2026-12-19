import { describe, expect, it } from 'vitest';
import {
  measureArcDistanceToChainEnd,
  segmentEndPoint,
  segmentEndTangent,
  segmentLength,
  segmentStartPoint,
  segmentStartTangent,
} from '../src/core/geometry/bezier';
import {
  distanceBetween,
  isValidPoint,
  lineAngleBetweenDeg,
} from '../src/core/geometry/math';
import { packPatternPieces } from '../src/core/layout/packer';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import { getPieceWorldBoundingBox } from '../src/core/pdf/tiler';
import type { Contour, PatternPiece, Segment } from '../src/core/types';
import { FIT_DEFAULT, PRINT_DEFAULT, XXXL_DEFAULT } from '../src/data/presets';

function assertContourClosedAndFinite(contour: Contour, label: string): void {
  expect(contour.closed, `${label}: contour must be closed`).toBe(true);
  expect(contour.segments.length, `${label}: contour must be non-empty`).toBeGreaterThanOrEqual(4);

  for (let i = 0; i < contour.segments.length; i += 1) {
    const seg = contour.segments[i];
    const nextSeg = contour.segments[(i + 1) % contour.segments.length];

    expect(isValidPoint(seg.p0), `${label} seg ${i} p0 finite`).toBe(true);
    if (seg.kind === 'line') {
      expect(isValidPoint(seg.p1), `${label} seg ${i} p1 finite`).toBe(true);
    } else {
      expect(isValidPoint(seg.c1), `${label} seg ${i} c1 finite`).toBe(true);
      expect(isValidPoint(seg.c2), `${label} seg ${i} c2 finite`).toBe(true);
      expect(isValidPoint(seg.p3), `${label} seg ${i} p3 finite`).toBe(true);
    }

    const gap = distanceBetween(segmentEndPoint(seg), segmentStartPoint(nextSeg));
    expect(gap, `${label} gap between seg ${i} and next`).toBeLessThanOrEqual(0.01);
  }
}

function findSegment(piece: PatternPiece, segLabel: string): Segment {
  const found = piece.seamContour.segments.find((s) => s.label === segLabel);
  if (!found) {
    throw new Error(`Сегмент ${segLabel} не найден в детали ${piece.id}`);
  }
  return found;
}

describe('7.2. T-Shirt Dressmaking Engineering Verification (tshirt.engineering.test.ts)', () => {
  const bundle = generateTshirt(XXXL_DEFAULT, FIT_DEFAULT);
  const back = bundle.pieces.find((p) => p.id === 'back')!;
  const front = bundle.pieces.find((p) => p.id === 'front')!;
  const sleeve = bundle.pieces.find((p) => p.id === 'sleeve')!;
  const neckband = bundle.pieces.find((p) => p.id === 'neckband')!;

  it('1. guarantees all 4 pieces are closed (gap <= 0.01 mm) and free of NaN / Infinity', () => {
    expect(bundle.pieces.length).toBe(4);
    for (const piece of bundle.pieces) {
      assertContourClosedAndFinite(piece.seamContour, `${piece.id}.seamContour`);
      assertContourClosedAndFinite(piece.cutContour, `${piece.id}.cutContour`);
      expect(isValidPoint(piece.grainline.start)).toBe(true);
      expect(isValidPoint(piece.grainline.end)).toBe(true);
      expect(isValidPoint(piece.label.position)).toBe(true);
      for (const n of piece.notches) {
        expect(isValidPoint(n.seamPoint)).toBe(true);
        if (n.cutPoint) expect(isValidPoint(n.cutPoint)).toBe(true);
      }
    }
  });

  it('2. matches Back and Front side seam lengths within <= 0.5 mm', () => {
    const sideBack = segmentLength(findSegment(back, 'back-side'));
    const sideFront = segmentLength(findSegment(front, 'front-side'));
    expect(Math.abs(sideBack - sideFront)).toBeLessThanOrEqual(0.5);
  });

  it('3. matches Back and Front shoulder seam lengths within <= 0.5 mm', () => {
    const shoulderBack = segmentLength(findSegment(back, 'back-shoulder'));
    const shoulderFront = segmentLength(findSegment(front, 'front-shoulder'));
    expect(Math.abs(shoulderBack - shoulderFront)).toBeLessThanOrEqual(0.5);
  });

  it('4. converges sleeve cap solver to target ease within ±0.5% and inside [0.0%, 4.0%]', () => {
    const { armscyeTotalMm, sleeveCapLengthMm, sleeveCapEaseActualPercent } = bundle.metrics;
    const recomputedEase = ((sleeveCapLengthMm - armscyeTotalMm) / armscyeTotalMm) * 100;

    expect(Math.abs(recomputedEase - sleeveCapEaseActualPercent)).toBeLessThanOrEqual(1e-4);
    expect(sleeveCapEaseActualPercent).toBeGreaterThanOrEqual(0.0);
    expect(sleeveCapEaseActualPercent).toBeLessThanOrEqual(4.0);
    expect(
      Math.abs(sleeveCapEaseActualPercent - FIT_DEFAULT.sleeveCapEasePercent),
    ).toBeLessThanOrEqual(0.5);
    expect(Math.abs(sleeveCapLengthMm - bundle.metrics.sleeveCapTargetMm)).toBeLessThanOrEqual(0.5);
  });

  it('5. enforces 90° smooth seam angles (no beaks at fold, shoulder, underarm, or sleeve apex)', () => {
    const verticalAxis = { x: 0, y: 1 };

    // Горловина спинки у сгиба: 90° ± 1°
    const backNeck = findSegment(back, 'back-neck');
    expect(
      Math.abs(lineAngleBetweenDeg(segmentStartTangent(backNeck), verticalAxis) - 90),
    ).toBeLessThanOrEqual(1.0);

    // Горловина полочки у сгиба: 90° ± 1°
    const frontNeck = findSegment(front, 'front-neck');
    expect(
      Math.abs(lineAngleBetweenDeg(segmentStartTangent(frontNeck), verticalAxis) - 90),
    ).toBeLessThanOrEqual(1.0);

    // Пройма спинки и полочки в точке Arm_side к боковому шву: 90° ± 2°
    const backArmscye = findSegment(back, 'back-armscye');
    const backSide = findSegment(back, 'back-side');
    expect(
      Math.abs(
        lineAngleBetweenDeg(segmentEndTangent(backArmscye), segmentStartTangent(backSide)) - 90,
      ),
    ).toBeLessThanOrEqual(2.0);

    const frontArmscye = findSegment(front, 'front-armscye');
    const frontSide = findSegment(front, 'front-side');
    expect(
      Math.abs(
        lineAngleBetweenDeg(segmentEndTangent(frontArmscye), segmentStartTangent(frontSide)) - 90,
      ),
    ).toBeLessThanOrEqual(2.0);

    // Пройма спинки и полочки в точке SP к плечевому шву: 90° ± 3°
    const backShoulder = findSegment(back, 'back-shoulder');
    expect(
      Math.abs(
        lineAngleBetweenDeg(segmentStartTangent(backArmscye), segmentEndTangent(backShoulder)) - 90,
      ),
    ).toBeLessThanOrEqual(3.0);

    const frontShoulder = findSegment(front, 'front-shoulder');
    expect(
      Math.abs(
        lineAngleBetweenDeg(segmentStartTangent(frontArmscye), segmentEndTangent(frontShoulder)) - 90,
      ),
    ).toBeLessThanOrEqual(3.0);

    // Вершина оката рукава (Cap_top) к вертикальной оси рукава: 90° ± 1° (обе ветви)
    const capFrontUpper = findSegment(sleeve, 'sleeve-cap-front-upper');
    const capBackUpper = findSegment(sleeve, 'sleeve-cap-back-upper');
    expect(
      Math.abs(lineAngleBetweenDeg(segmentStartTangent(capFrontUpper), verticalAxis) - 90),
    ).toBeLessThanOrEqual(1.0);
    expect(
      Math.abs(lineAngleBetweenDeg(segmentEndTangent(capBackUpper), verticalAxis) - 90),
    ).toBeLessThanOrEqual(1.0);
  });

  it('6. sizes Neckband strictly to L_totalNeck * neckbandStretchFactor ± 0.5 mm with 4 quarter notches', () => {
    const backNeckLen = segmentLength(findSegment(back, 'back-neck'));
    const frontNeckLen = segmentLength(findSegment(front, 'front-neck'));
    const expectedTotalNeck = 2 * (backNeckLen + frontNeckLen);
    const expectedNeckbandLen = expectedTotalNeck * FIT_DEFAULT.neckbandStretchFactor;

    expect(Math.abs(neckband.boundingBox.width - expectedNeckbandLen)).toBeLessThanOrEqual(0.5);
    expect(
      Math.abs(neckband.boundingBox.height - 2 * FIT_DEFAULT.neckbandFinishedWidth),
    ).toBeLessThanOrEqual(0.1);
    expect(neckband.notches.length).toBe(4);
  });

  it('7. ensures XXXL body circumference and sleeve bicep width accommodate body + ease', () => {
    // Полный обхват стана (удвоенная спинка + удвоенная полочка)
    const fullGarmentCircumference = 2 * back.boundingBox.width + 2 * front.boundingBox.width;
    const minRequiredBody =
      Math.max(XXXL_DEFAULT.chest, XXXL_DEFAULT.waist, XXXL_DEFAULT.hip) +
      Math.min(FIT_DEFAULT.chestEase, FIT_DEFAULT.bellyEase);

    expect(fullGarmentCircumference).toBeGreaterThanOrEqual(minRequiredBody - 1e-4);

    // Ширина рукава на уровне бицепса
    const requiredBicepWidth = XXXL_DEFAULT.bicep + FIT_DEFAULT.bicepEase - 0.5;
    expect(sleeve.boundingBox.width).toBeGreaterThanOrEqual(requiredBicepWidth);
  });

  it('8. verifies sleeve has 4 notches (1 apex, 1 front, 2 back) matching armscye arc distances within ±1 mm', () => {
    expect(sleeve.notches.length).toBe(4);
    expect(back.notches.length).toBe(2);
    expect(front.notches.length).toBe(1);

    const apexNotch = sleeve.notches.find((n) => n.id === 'sleeve-apex')!;
    const sleeveFrontNotch = sleeve.notches.find((n) => n.id === 'sleeve-front-1')!;
    const sleeveBackNotch1 = sleeve.notches.find((n) => n.id === 'sleeve-back-1')!;
    const sleeveBackNotch2 = sleeve.notches.find((n) => n.id === 'sleeve-back-2')!;
    expect(apexNotch).toBeDefined();
    expect(distanceBetween(apexNotch.seamPoint, { x: 0, y: 0 })).toBeLessThanOrEqual(0.05);

    // Измеряем фактическое расстояние по дуге от Arm_side до передней надсечки полочки
    const frontArmscye = findSegment(front, 'front-armscye');
    const frontArmscyeArcMm = measureArcDistanceToChainEnd(
      [frontArmscye],
      front.notches[0].seamPoint,
    );

    // И от Underarm_front (конец передней ветви оката) до передней надсечки рукава
    const frontCapChain = [
      findSegment(sleeve, 'sleeve-cap-front-upper'),
      findSegment(sleeve, 'sleeve-cap-front-lower'),
    ];
    const sleeveFrontArcMm = measureArcDistanceToChainEnd(
      frontCapChain,
      sleeveFrontNotch.seamPoint,
    );
    expect(Math.abs(frontArmscyeArcMm - sleeveFrontArcMm)).toBeLessThanOrEqual(1.0);

    // Измеряем фактическое расстояние по дуге от Arm_side до 2 задних надсечек спинки
    const backArmscye = findSegment(back, 'back-armscye');
    const backArmscyeArc1Mm = measureArcDistanceToChainEnd(
      [backArmscye],
      back.notches[0].seamPoint,
    );
    const backArmscyeArc2Mm = measureArcDistanceToChainEnd(
      [backArmscye],
      back.notches[1].seamPoint,
    );
    expect(Math.abs(backArmscyeArc2Mm - backArmscyeArc1Mm - 10)).toBeLessThanOrEqual(0.5);

    // На задней ветви оката обход идет от Underarm_back к Cap_top, поэтому расстояние от Underarm_back = длина ветви минус дуга до Cap_top
    const backCapChain = [
      findSegment(sleeve, 'sleeve-cap-back-lower'),
      findSegment(sleeve, 'sleeve-cap-back-upper'),
    ];
    const backCapTotalLen =
      segmentLength(backCapChain[0]) + segmentLength(backCapChain[1]);
    const sleeveBackArc1Mm =
      backCapTotalLen - measureArcDistanceToChainEnd(backCapChain, sleeveBackNotch1.seamPoint);
    const sleeveBackArc2Mm =
      backCapTotalLen - measureArcDistanceToChainEnd(backCapChain, sleeveBackNotch2.seamPoint);

    expect(Math.abs(backArmscyeArc1Mm - sleeveBackArc1Mm)).toBeLessThanOrEqual(1.0);
    expect(Math.abs(backArmscyeArc2Mm - sleeveBackArc2Mm)).toBeLessThanOrEqual(1.0);
  });

  it('9. packs all 4 pieces on 2D canvas without overlaps and with >= 20 mm clearance', () => {
    const packed = packPatternPieces(bundle.pieces, {
      gapMm: 20,
      printOptions: PRINT_DEFAULT,
    });
    expect(packed.pieces.length).toBe(4);

    const worldBoxes = packed.pieces.map((p) => getPieceWorldBoundingBox(p, true));
    for (let i = 0; i < worldBoxes.length; i += 1) {
      for (let j = i + 1; j < worldBoxes.length; j += 1) {
        const a = worldBoxes[i];
        const b = worldBoxes[j];
        const sepX = Math.max(0, b.minX - a.maxX, a.minX - b.maxX);
        const sepY = Math.max(0, b.minY - a.maxY, a.minY - b.maxY);
        const clearance = Math.hypot(sepX, sepY);
        expect(clearance).toBeGreaterThanOrEqual(20 - 0.05);
      }
    }
  });
});
