import { describe, expect, it } from 'vitest';
import {
  computeContourBoundingBox,
  cubicLength,
  sampleContourVertices,
} from '../src/core/geometry/bezier';
import { hasPolygonSelfIntersections } from '../src/core/geometry/math';
import { buildOffsetContour } from '../src/core/geometry/offset';
import { generateTshirt } from '../src/core/patterns/tshirt/generateTshirt';
import type { Contour, CubicBezierSegment } from '../src/core/types';
import { FIT_DEFAULT, XXXL_DEFAULT } from '../src/data/presets';

describe('7.1. Base Geometry & Seam Allowance Offsets (geometry.test.ts)', () => {
  it('1. computes cubic Bezier arc length of a quarter circle within <= 0.2 mm of (pi * R / 2)', () => {
    const kappa = (4 * (Math.sqrt(2) - 1)) / 3;

    for (const radius of [100, 200]) {
      const quarterCircle: CubicBezierSegment = {
        kind: 'cubic',
        p0: { x: 0, y: radius },
        c1: { x: radius * kappa, y: radius },
        c2: { x: radius, y: radius * kappa },
        p3: { x: radius, y: 0 },
        edgeType: 'seam',
      };

      const expected = (Math.PI * radius) / 2;
      const actual = cubicLength(quarterCircle);
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.2);
    }
  });

  it('2. keeps every point on a "fold" edge strictly at X = 0 ± 0.01 mm when generating seam allowances', () => {
    const bundle = generateTshirt(XXXL_DEFAULT, FIT_DEFAULT);
    const foldPieces = bundle.pieces.filter((p) => p.id === 'back' || p.id === 'front');
    expect(foldPieces.length).toBe(2);

    for (const piece of foldPieces) {
      const foldSegments = piece.cutContour.segments.filter((s) => s.edgeType === 'fold');
      expect(foldSegments.length).toBeGreaterThanOrEqual(1);

      for (const seg of foldSegments) {
        expect(Math.abs(seg.p0.x)).toBeLessThanOrEqual(0.01);
        const endPt = seg.kind === 'line' ? seg.p1 : seg.p3;
        expect(Math.abs(endPt.x)).toBeLessThanOrEqual(0.01);
      }

      // Дополнительно проверяем, что ни одна точка контура припуска не уходит в отрицательную полуплоскость X < -0.01
      const vertices = sampleContourVertices(piece.cutContour, 0.5);
      for (const v of vertices) {
        expect(v.x).toBeGreaterThanOrEqual(-0.01);
      }
    }
  });

  it('3. offsets a 100x200 mm rectangle by 10 mm on all sides to 120x220 ± 0.1 mm with strictly 4 outer corners and no loops', () => {
    const rectContour: Contour = {
      closed: true,
      segments: [
        { kind: 'line', p0: { x: 0, y: 0 }, p1: { x: 100, y: 0 }, edgeType: 'seam' },
        { kind: 'line', p0: { x: 100, y: 0 }, p1: { x: 100, y: 200 }, edgeType: 'seam' },
        { kind: 'line', p0: { x: 100, y: 200 }, p1: { x: 0, y: 200 }, edgeType: 'seam' },
        { kind: 'line', p0: { x: 0, y: 200 }, p1: { x: 0, y: 0 }, edgeType: 'seam' },
      ],
    };

    const offset = buildOffsetContour(rectContour, {
      seamAllowance: 10,
      hemAllowance: 10,
    });

    const bbox = computeContourBoundingBox(offset);
    expect(Math.abs(bbox.minX - -10)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(bbox.minY - -10)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(bbox.width - 120)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(bbox.height - 220)).toBeLessThanOrEqual(0.1);

    // Строго 4 внешних ребра (и 4 внешних угла) без петель
    expect(offset.segments.length).toBe(4);
    const vertices = sampleContourVertices(offset, 0.5);
    expect(hasPolygonSelfIntersections(vertices)).toBe(false);
  });

  it('4. detects self-intersections accurately and verifies zero self-intersections on all seam and cut contours', () => {
    // Позитивная проверка самого детектора на самопересекающемся контуре «бабочка»
    const bowtie = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
    ];
    expect(hasPolygonSelfIntersections(bowtie)).toBe(true);

    // Проверка всех 4 деталей футболки XXXL: ни основной контур, ни контур припусков не самопересекаются
    const bundle = generateTshirt(XXXL_DEFAULT, FIT_DEFAULT);
    for (const piece of bundle.pieces) {
      const seamVerts = sampleContourVertices(piece.seamContour, 0.5);
      const cutVerts = sampleContourVertices(piece.cutContour, 0.5);
      expect(hasPolygonSelfIntersections(seamVerts)).toBe(false);
      expect(hasPolygonSelfIntersections(cutVerts)).toBe(false);
    }
  });
});
