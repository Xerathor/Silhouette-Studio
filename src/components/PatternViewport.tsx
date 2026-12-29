import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeConstrainedHandleVec,
  countActiveCurveOverrides,
  inverseRotateVector,
  normalizeOverrideKey,
} from '../core/geometry/curveOverrides';
import { clamp, distanceBetween } from '../core/geometry/math';
import {
  buildFullSegmentMeasurement,
  buildRulerMeasurement,
  collectContoursSnapPoints,
  collectPieceSnapPoints,
  type ContourHit,
  type CurvimeterArcMeasurement,
  findNearestContourHit,
  findNearestSnapPoint,
  humanizeSegmentLabel,
  measureContourSubArc,
  type RulerMeasurement,
  type SnapPoint,
} from '../core/geometry/measureTools';
import { computeContourBoundingBox } from '../core/geometry/bezier';
import { rotatePatternPiece } from '../core/geometry/transform';
import { buildSeamTruingInspection } from '../core/patterns/tshirt/truing';
import type {
  Contour,
  CubicBezierSegment,
  HighlightZone,
  PackedCanvas,
  PatternPiece,
  Point,
  RotationDeg,
  Segment,
  TileGrid,
  TshirtPatternBundle,
} from '../core/types';
import type { ViewportLayers } from './Sidebar';

export interface GhostSnapshot {
  bundle: TshirtPatternBundle;
  printableSheets: number;
  capturedAt: string;
}

export interface PatternViewportProps {
  bundle: TshirtPatternBundle;
  baseBundle: TshirtPatternBundle;
  canvas: PackedCanvas;
  tileGrid: TileGrid;
  layers: ViewportLayers;
  autoNestEnabled: boolean;
  highlightedZone: HighlightZone;
  ghostSnapshot: GhostSnapshot | null;
  onToggleLayer: (key: keyof ViewportLayers) => void;
  onToggleAutoNest: () => void;
  onCaptureGhost: () => void;
  onClearGhost: () => void;
  onUpdateCurveHandle: (
    overrideKey: string,
    handle: 'c1' | 'c2',
    vecLocal: Point,
  ) => void;
  onResetSingleCurveHandle: (overrideKey: string, handle: 'c1' | 'c2') => void;
  onResetAllCurves: () => void;
}

interface ViewTransform {
  scale: number;
  tx: number;
  ty: number;
}

const MIN_SCALE = 0.15;
const MAX_SCALE = 8.0;

function segmentToSvgCmd(seg: Segment, origin: Point, withMove: boolean): string {
  const parts: string[] = [];
  if (withMove) {
    parts.push(
      `M ${(origin.x + seg.p0.x).toFixed(2)} ${(origin.y + seg.p0.y).toFixed(2)}`,
    );
  }
  if (seg.kind === 'line') {
    parts.push(
      `L ${(origin.x + seg.p1.x).toFixed(2)} ${(origin.y + seg.p1.y).toFixed(2)}`,
    );
  } else {
    parts.push(
      `C ${(origin.x + seg.c1.x).toFixed(2)} ${(origin.y + seg.c1.y).toFixed(2)}, ` +
        `${(origin.x + seg.c2.x).toFixed(2)} ${(origin.y + seg.c2.y).toFixed(2)}, ` +
        `${(origin.x + seg.p3.x).toFixed(2)} ${(origin.y + seg.p3.y).toFixed(2)}`,
    );
  }
  return parts.join(' ');
}

function segmentsChainToSvgPath(segments: Segment[]): string {
  if (segments.length === 0) return '';
  return segments
    .map((seg, idx) => segmentToSvgCmd(seg, { x: 0, y: 0 }, idx === 0))
    .join(' ');
}

type MeasureToolMode = 'none' | 'ruler' | 'curvimeter';

function contourToSvgPath(contour: Contour, origin: Point): string {
  if (contour.segments.length === 0) return '';
  const parts: string[] = [];
  contour.segments.forEach((seg, idx) => {
    parts.push(segmentToSvgCmd(seg, origin, idx === 0));
  });
  if (contour.closed) parts.push('Z');
  return parts.join(' ');
}

function buildArrowheadPoints(tip: Point, dirUnit: Point, lenMm: number): string {
  const perp = { x: -dirUnit.y, y: dirUnit.x };
  const halfW = lenMm * 0.45;
  const pLeft = {
    x: tip.x - dirUnit.x * lenMm + perp.x * halfW,
    y: tip.y - dirUnit.y * lenMm + perp.y * halfW,
  };
  const pRight = {
    x: tip.x - dirUnit.x * lenMm - perp.x * halfW,
    y: tip.y - dirUnit.y * lenMm - perp.y * halfW,
  };
  return `${pLeft.x.toFixed(2)},${pLeft.y.toFixed(2)} ${tip.x.toFixed(2)},${tip.y.toFixed(2)} ${pRight.x.toFixed(2)},${pRight.y.toFixed(2)}`;
}

function renderPieceAnnotations(
  piece: PatternPiece,
  showSeamAllowance: boolean,
  invStroke: (px: number, minMm: number) => number,
) {
  const ox = piece.origin.x;
  const oy = piece.origin.y;

  const gStart = {
    x: ox + piece.grainline.start.x,
    y: oy + piece.grainline.start.y,
  };
  const gEnd = {
    x: ox + piece.grainline.end.x,
    y: oy + piece.grainline.end.y,
  };
  const gDx = gEnd.x - gStart.x;
  const gDy = gEnd.y - gStart.y;
  const gLen = Math.hypot(gDx, gDy);
  const gDir = gLen > 1e-6 ? { x: gDx / gLen, y: gDy / gLen } : { x: 0, y: 1 };
  const gMid = { x: (gStart.x + gEnd.x) / 2, y: (gStart.y + gEnd.y) / 2 };

  const minDim = Math.min(piece.boundingBox.width, piece.boundingBox.height);
  const isCompactPiece = minDim <= 65;
  const isVerticalCompact =
    isCompactPiece && piece.boundingBox.height > piece.boundingBox.width;
  const isGrainHorizontal = Math.abs(gDx) > Math.abs(gDy);
  const arrowSizeMm = isCompactPiece ? 3.5 : 6.0;

  let foldElement: React.ReactNode = null;
  if (piece.foldLine) {
    const fStart = {
      x: ox + piece.foldLine.start.x,
      y: oy + piece.foldLine.start.y,
    };
    const fEnd = {
      x: ox + piece.foldLine.end.x,
      y: oy + piece.foldLine.end.y,
    };
    const fDx = fEnd.x - fStart.x;
    const fDy = fEnd.y - fStart.y;
    const inward = piece.foldLine.inwardNormal;
    const toFold = { x: -inward.x, y: -inward.y };
    const bracketOffset = 13;

    const topFold = { x: fStart.x + fDx * 0.16, y: fStart.y + fDy * 0.16 };
    const botFold = { x: fStart.x + fDx * 0.84, y: fStart.y + fDy * 0.84 };
    const topInner = {
      x: topFold.x + inward.x * bracketOffset,
      y: topFold.y + inward.y * bracketOffset,
    };
    const botInner = {
      x: botFold.x + inward.x * bracketOffset,
      y: botFold.y + inward.y * bracketOffset,
    };
    const textCenter = {
      x: (topInner.x + botInner.x) / 2 + inward.x * 8,
      y: (topInner.y + botInner.y) / 2 + inward.y * 8,
    };
    const isFoldHorizontal = Math.abs(fDx) > Math.abs(fDy);

    foldElement = (
      <g className="select-none">
        <line
          x1={topInner.x}
          y1={topInner.y}
          x2={botInner.x}
          y2={botInner.y}
          stroke="#15803d"
          strokeWidth={invStroke(1.1, 0.35)}
        />
        <line
          x1={topInner.x}
          y1={topInner.y}
          x2={topFold.x}
          y2={topFold.y}
          stroke="#15803d"
          strokeWidth={invStroke(1.2, 0.4)}
        />
        <line
          x1={botInner.x}
          y1={botInner.y}
          x2={botFold.x}
          y2={botFold.y}
          stroke="#15803d"
          strokeWidth={invStroke(1.2, 0.4)}
        />
        <polyline
          points={buildArrowheadPoints(topFold, toFold, 4.5)}
          fill="none"
          stroke="#15803d"
          strokeWidth={invStroke(1.2, 0.4)}
        />
        <polyline
          points={buildArrowheadPoints(botFold, toFold, 4.5)}
          fill="none"
          stroke="#15803d"
          strokeWidth={invStroke(1.2, 0.4)}
        />
        <text
          x={textCenter.x}
          y={textCenter.y}
          transform={
            isFoldHorizontal
              ? undefined
              : `rotate(-90 ${textCenter.x.toFixed(2)} ${textCenter.y.toFixed(2)})`
          }
          textAnchor="middle"
          fontSize={8.5}
          fontWeight={700}
          fill="#15803d"
        >
          {piece.foldLine.label}
        </text>
      </g>
    );
  }

  const labelPos = {
    x: ox + piece.label.position.x,
    y: oy + piece.label.position.y,
  };

  const centerBox = {
    x: ox + (piece.boundingBox.minX + piece.boundingBox.maxX) / 2,
    y: oy + (piece.boundingBox.minY + piece.boundingBox.maxY) / 2,
  };

  return (
    <g className="select-none">
      {/* Внутренние конструктивные линии (вытачка, разметка кармана, линия сгиба манжеты, разрез, середина детали) */}
      {piece.internalPaths?.map((mk) => {
        let labelTransform: string | undefined;
        if (mk.alignWithContour && mk.labelPos && mk.contour.segments.length > 0) {
          const s0 = mk.contour.segments[0];
          const pEnd = s0.kind === 'line' ? s0.p1 : s0.p3;
          const dx = pEnd.x - s0.p0.x;
          const dy = pEnd.y - s0.p0.y;
          if (Math.abs(dy) > Math.abs(dx)) {
            const lx = ox + mk.labelPos.x;
            const ly = oy + mk.labelPos.y;
            labelTransform = `rotate(-90 ${lx.toFixed(2)} ${ly.toFixed(2)})`;
          }
        }
        return (
          <g key={mk.id}>
            <path
              d={contourToSvgPath(mk.contour, piece.origin)}
              fill="none"
              stroke="#4f46e5"
              strokeWidth={invStroke(1.3, 0.35)}
              strokeDasharray={mk.dashed ? '4.5 3' : undefined}
              strokeLinejoin="round"
            />
            {mk.label && mk.labelPos && (
              <text
                x={ox + mk.labelPos.x}
                y={oy + mk.labelPos.y}
                transform={labelTransform}
                textAnchor="middle"
                fontSize={mk.fontSizeMm ?? 7.4}
                fontWeight={700}
                fill="#4338ca"
              >
                {mk.label}
              </text>
            )}
          </g>
        );
      })}

      {/* Метки кнопок Ø9 мм с перекрестием (левое плечо детского кроя) */}
      {piece.snapMarkers?.map((sm) => {
        const cx = ox + sm.center.x;
        const cy = oy + sm.center.y;
        const r = sm.diameterMm * 0.5;
        const crossArm = r + 1.5;
        return (
          <g key={sm.id}>
            <circle
              cx={cx}
              cy={cy}
              r={r}
              fill="rgba(225, 29, 72, 0.12)"
              stroke="#be123c"
              strokeWidth={invStroke(1.6, 0.4)}
            />
            <line
              x1={cx - crossArm}
              y1={cy}
              x2={cx + crossArm}
              y2={cy}
              stroke="#be123c"
              strokeWidth={invStroke(1.3, 0.32)}
            />
            <line
              x1={cx}
              y1={cy - crossArm}
              x2={cx}
              y2={cy + crossArm}
              stroke="#be123c"
              strokeWidth={invStroke(1.3, 0.32)}
            />
          </g>
        );
      })}

      {/* Надсечки */}
      {piece.notches.map((notch) => {
        const baseLocal =
          showSeamAllowance && notch.cutPoint ? notch.cutPoint : notch.seamPoint;
        const x1 = ox + baseLocal.x;
        const y1 = oy + baseLocal.y;
        const x2 = x1 + notch.inwardNormal.x * notch.lengthMm;
        const y2 = y1 + notch.inwardNormal.y * notch.lengthMm;
        return (
          <line
            key={notch.id}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="#dc2626"
            strokeWidth={invStroke(1.9, 0.55)}
            strokeLinecap="round"
          />
        );
      })}

      {/* Долевая нить */}
      {gLen > 6 && (
        <g>
          <line
            x1={gStart.x}
            y1={gStart.y}
            x2={gEnd.x}
            y2={gEnd.y}
            stroke="#334155"
            strokeWidth={invStroke(1.15, 0.35)}
          />
          <polyline
            points={buildArrowheadPoints(gEnd, gDir, arrowSizeMm)}
            fill="none"
            stroke="#334155"
            strokeWidth={invStroke(1.15, 0.35)}
          />
          <polyline
            points={buildArrowheadPoints(
              gStart,
              { x: -gDir.x, y: -gDir.y },
              arrowSizeMm,
            )}
            fill="none"
            stroke="#334155"
            strokeWidth={invStroke(1.15, 0.35)}
          />
          {!isCompactPiece ? (
            isGrainHorizontal ? (
              <text
                x={gMid.x}
                y={gMid.y - 5}
                textAnchor="middle"
                fontSize={9}
                fontWeight={700}
                letterSpacing={1}
                fill="#334155"
              >
                {piece.grainline.label}
              </text>
            ) : (
              <text
                x={gMid.x - 5}
                y={gMid.y}
                transform={`rotate(-90 ${(gMid.x - 5).toFixed(2)} ${gMid.y.toFixed(2)})`}
                textAnchor="middle"
                fontSize={9}
                fontWeight={700}
                letterSpacing={1}
                fill="#334155"
              >
                {piece.grainline.label}
              </text>
            )
          ) : isVerticalCompact ? (
            <text
              x={gMid.x - 3}
              y={gMid.y}
              transform={`rotate(-90 ${(gMid.x - 3).toFixed(2)} ${gMid.y.toFixed(2)})`}
              textAnchor="middle"
              fontSize={5.4}
              fontWeight={700}
              fill="#334155"
            >
              {piece.grainline.label}
            </text>
          ) : (
            <text
              x={gMid.x - 4}
              y={gMid.y + 2}
              textAnchor="end"
              fontSize={6.2}
              fontWeight={700}
              fill="#334155"
            >
              {piece.grainline.label}
            </text>
          )}
        </g>
      )}

      {foldElement}

      {/* Информационная бирка детали (с гарантированным разнесением от стрелки ДОЛЕВАЯ на компактных деталях) */}
      {isVerticalCompact ? (
        (() => {
          // Сдвигаем вертикальный текстовый блок в противоположную от стрелки ДОЛЕВАЯ половину полосы
          const shiftFromGrainY =
            Math.abs(gMid.y - centerBox.y) > 15
              ? gMid.y > centerBox.y
                ? -piece.boundingBox.height * 0.11
                : piece.boundingBox.height * 0.11
              : 0;
          const vAnchorY = centerBox.y + shiftFromGrainY;
          return (
            <g
              transform={`rotate(-90 ${centerBox.x.toFixed(2)} ${vAnchorY.toFixed(2)})`}
            >
              <text
                x={centerBox.x}
                y={vAnchorY - 1.5}
                textAnchor="middle"
                fontSize={piece.boundingBox.height < 300 ? 6.2 : 7.6}
                fontWeight={700}
                fill="#0f172a"
              >
                {piece.label.title} — {piece.label.size}
              </text>
              <text
                x={centerBox.x}
                y={vAnchorY + 6.5}
                textAnchor="middle"
                fontSize={piece.boundingBox.height < 300 ? 4.8 : 6.1}
                fill="#475569"
              >
                {piece.boundingBox.height < 300
                  ? `${piece.label.cutQuantity} • ${piece.label.allowanceInfo}`
                  : `${piece.label.cutQuantity} • ${piece.label.allowanceInfo}`}
              </text>
            </g>
          );
        })()
      ) : isCompactPiece ? (
        (() => {
          // Если стрелка ДОЛЕВАЯ оказалась слева (после поворота 180°), сдвигаем текст правее от неё
          const startX =
            gMid.x < centerBox.x
              ? Math.max(labelPos.x, gMid.x + 14)
              : ox + piece.boundingBox.minX + 10;
          return (
            <g>
              <text
                x={startX}
                y={labelPos.y + 3}
                fontSize={piece.boundingBox.width < 300 ? 6.2 : 7.6}
                fontWeight={700}
                fill="#0f172a"
              >
                {piece.label.title} — {piece.label.size}
              </text>
              <text
                x={startX}
                y={labelPos.y + 11.5}
                fontSize={piece.boundingBox.width < 300 ? 4.9 : 6.3}
                fill="#475569"
              >
                {piece.boundingBox.width < 300
                  ? `${piece.label.cutQuantity} • ${piece.label.allowanceInfo}`
                  : `${piece.label.cutQuantity} • ${piece.label.allowanceInfo} • ${piece.label.generatedDate}`}
              </text>
            </g>
          );
        })()
      ) : (
        (() => {
          const isNarrowTall =
            piece.boundingBox.width < 150 &&
            piece.boundingBox.height > piece.boundingBox.width * 1.25;
          const availSpan = isNarrowTall
            ? piece.boundingBox.height
            : piece.boundingBox.width;
          const textScale =
            minDim < 120
              ? 0.54
              : minDim < 280 || availSpan < 300
                ? 0.62
                : 1;
          const hasCenterline = piece.internalPaths?.some((p) =>
            p.id.endsWith('-centerline'),
          );
          const gVecX = gMid.x - centerBox.x;
          const gVecY = gMid.y - centerBox.y;
          const isSmallSleeveOrPart = minDim < 150;

          const cardX = isSmallSleeveOrPart
            ? centerBox.x - gVecX * 0.52
            : centerBox.x;
          const cardY = isSmallSleeveOrPart
            ? centerBox.y - gVecY * 0.52
            : hasCenterline && isGrainHorizontal
              ? centerBox.y + 24
              : centerBox.y;

          return (
            <g
              transform={
                isNarrowTall
                  ? `rotate(-90 ${cardX.toFixed(2)} ${cardY.toFixed(2)})`
                  : undefined
              }
            >
              <text
                x={cardX}
                y={cardY - 14 * textScale}
                textAnchor="middle"
                fontSize={12.5 * textScale}
                fontWeight={700}
                fill="#0f172a"
              >
                {piece.label.title}
              </text>
              <text
                x={cardX}
                y={cardY}
                textAnchor="middle"
                fontSize={8.8 * textScale}
                fontWeight={600}
                fill="#334155"
              >
                {piece.label.size} • {piece.label.cutQuantity}
              </text>
              <text
                x={cardX}
                y={cardY + 12 * textScale}
                textAnchor="middle"
                fontSize={8.2 * textScale}
                fill="#475569"
              >
                {piece.label.allowanceInfo}
              </text>
              <text
                x={cardX}
                y={cardY + 23 * textScale}
                textAnchor="middle"
                fontSize={7.8 * textScale}
                fill="#64748b"
              >
                Габарит: {piece.boundingBox.width.toFixed(1)} ×{' '}
                {piece.boundingBox.height.toFixed(1)} мм • {piece.label.generatedDate}
              </text>
            </g>
          );
        })()
      )}
    </g>
  );
}

/**
 * Рисует подсветку участка лекала при наведении курсора на соответствующую мерку в левой панели.
 */
function renderPieceHighlightOverlay(
  piece: PatternPiece,
  zone: HighlightZone,
  invStroke: (px: number, minMm: number) => number,
): React.ReactNode {
  if (!zone) return null;

  if (zone === 'seamAllowance') {
    return (
      <path
        d={contourToSvgPath(piece.cutContour, piece.origin)}
        fill="none"
        stroke="#f59e0b"
        strokeWidth={invStroke(3.8, 1.3)}
        strokeLinecap="round"
      />
    );
  }

  const matchSegmentLabels = new Set<string>();
  if (zone === 'neck') {
    matchSegmentLabels.add('back-neck');
    matchSegmentLabels.add('front-neck');
  } else if (zone === 'shoulder') {
    matchSegmentLabels.add('back-shoulder');
    matchSegmentLabels.add('front-shoulder');
  } else if (zone === 'armscye') {
    matchSegmentLabels.add('back-armscye');
    matchSegmentLabels.add('front-armscye');
    matchSegmentLabels.add('sleeve-cap-front-upper');
    matchSegmentLabels.add('sleeve-cap-front-lower');
    matchSegmentLabels.add('sleeve-cap-back-lower');
    matchSegmentLabels.add('sleeve-cap-back-upper');
  } else if (zone === 'backWidth') {
    matchSegmentLabels.add('back-armscye');
  } else if (zone === 'frontWidth') {
    matchSegmentLabels.add('front-armscye');
  } else if (zone === 'chest' || zone === 'waist') {
    matchSegmentLabels.add('back-side');
    matchSegmentLabels.add('front-side');
  } else if (zone === 'hip') {
    matchSegmentLabels.add('back-side');
    matchSegmentLabels.add('front-side');
    matchSegmentLabels.add('back-hem');
    matchSegmentLabels.add('front-hem');
  } else if (zone === 'length') {
    matchSegmentLabels.add('back-fold');
    matchSegmentLabels.add('front-fold');
  } else if (zone === 'frontDrop') {
    matchSegmentLabels.add('front-hem');
    matchSegmentLabels.add('front-fold');
  } else if (zone === 'bicep') {
    matchSegmentLabels.add('sleeve-cap-front-lower');
    matchSegmentLabels.add('sleeve-cap-back-lower');
  } else if (zone === 'sleeveLength') {
    matchSegmentLabels.add('sleeve-underarm-front');
    matchSegmentLabels.add('sleeve-underarm-back');
    matchSegmentLabels.add('sleeve-hem');
  } else if (zone === 'hemAllowance') {
    matchSegmentLabels.add('back-hem');
    matchSegmentLabels.add('front-hem');
    matchSegmentLabels.add('sleeve-hem');
  }

  const extraElements: React.ReactNode[] = [];
  if (zone === 'neck' && piece.id === 'neckband') {
    extraElements.push(
      <path
        key="hl-neckband"
        d={contourToSvgPath(piece.seamContour, piece.origin)}
        fill="rgba(245, 158, 11, 0.16)"
        stroke="#f59e0b"
        strokeWidth={invStroke(3.8, 1.3)}
      />,
    );
  }

  // Поперечные размерные линии для обхватов груди / талии / бицепса (на неповернутых базовых деталях)
  const rot = piece.rotationDeg ?? 0;
  if (
    rot === 0 &&
    (zone === 'chest' || zone === 'waist') &&
    (piece.id === 'back' || piece.id === 'front')
  ) {
    const sideSeg = piece.seamContour.segments.find((s) =>
      s.label?.endsWith('-side'),
    );
    if (sideSeg) {
      const yLocal =
        zone === 'chest'
          ? sideSeg.p0.y
          : sideSeg.p0.y +
            ((sideSeg.kind === 'line' ? sideSeg.p1.y : sideSeg.p3.y) - sideSeg.p0.y) *
              0.38;
      const xRight =
        zone === 'chest'
          ? sideSeg.p0.x
          : piece.boundingBox.maxX * 0.96;
      extraElements.push(
        <line
          key={`hl-span-${zone}`}
          x1={piece.origin.x + piece.boundingBox.minX}
          y1={piece.origin.y + yLocal}
          x2={piece.origin.x + xRight}
          y2={piece.origin.y + yLocal}
          stroke="#f59e0b"
          strokeWidth={invStroke(3.8, 1.3)}
          strokeDasharray="7 4"
        />,
      );
    }
  }

  if (rot === 0 && zone === 'bicep' && piece.id === 'sleeve') {
    const underFront = piece.seamContour.segments.find(
      (s) => s.label === 'sleeve-underarm-front',
    );
    const underBack = piece.seamContour.segments.find(
      (s) => s.label === 'sleeve-underarm-back',
    );
    if (underFront && underBack && underBack.kind === 'line') {
      extraElements.push(
        <line
          key="hl-bicep-line"
          x1={piece.origin.x + underBack.p1.x}
          y1={piece.origin.y + underBack.p1.y}
          x2={piece.origin.x + underFront.p0.x}
          y2={piece.origin.y + underFront.p0.y}
          stroke="#f59e0b"
          strokeWidth={invStroke(3.8, 1.3)}
          strokeDasharray="7 4"
        />,
      );
    }
  }

  const matchedSegs = piece.seamContour.segments.filter(
    (s) => s.label && matchSegmentLabels.has(s.label),
  );

  if (matchedSegs.length === 0 && extraElements.length === 0) return null;

  return (
    <g className="pointer-events-none">
      {matchedSegs.map((seg, idx) => (
        <path
          key={`hl-seg-${piece.id}-${idx}`}
          d={segmentToSvgCmd(seg, piece.origin, true)}
          fill="none"
          stroke="#f59e0b"
          strokeWidth={invStroke(4.2, 1.4)}
          strokeLinecap="round"
        />
      ))}
      {extraElements}
    </g>
  );
}

function forwardRotateVector(vec: Point, rotationDeg: RotationDeg = 0): Point {
  if (rotationDeg === 90) {
    return { x: -vec.y, y: vec.x };
  }
  if (rotationDeg === 180) {
    return { x: -vec.x, y: -vec.y };
  }
  if (rotationDeg === 270) {
    return { x: vec.y, y: -vec.x };
  }
  return { x: vec.x, y: vec.y };
}

interface LiveBezierPreview {
  overrideKey: string;
  handle: 'c1' | 'c2';
  localVec: Point;
  isLocked90: boolean;
  isMagnetSnapped: boolean;
}

export function PatternViewport({
  bundle,
  baseBundle,
  canvas,
  tileGrid,
  layers,
  autoNestEnabled,
  highlightedZone,
  ghostSnapshot,
  onToggleLayer,
  onToggleAutoNest,
  onCaptureGhost,
  onClearGhost,
  onUpdateCurveHandle,
  onResetSingleCurveHandle,
  onResetAllCurves,
}: PatternViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });
  const [transform, setTransform] = useState<ViewTransform>({
    scale: 0.55,
    tx: 48,
    ty: 48,
  });
  const [hasInitializedFit, setHasInitializedFit] = useState(false);
  const [truingMode, setTruingMode] = useState(false);
  const [showGhostLayer, setShowGhostLayer] = useState(true);
  // По умолчанию рычаги двигаются СВОБОДНО в любую сторону (с мягким магнитом ±7° к зеленому лучу 90°),
  // без необходимости зажимать Shift! При желании можно включить строгий рельс 90° кнопкой или зажав Shift.
  const [strict90LockMode, setStrict90LockMode] = useState(false);
  const [livePreview, setLivePreview] = useState<LiveBezierPreview | null>(null);

  // Этап 8.2: Инструменты «Линейка» и «Курвиметр» на холсте
  const [measureTool, setMeasureTool] = useState<MeasureToolMode>('none');
  const [rulerLines, setRulerLines] = useState<RulerMeasurement[]>([]);
  const [curvArcs, setCurvArcs] = useState<CurvimeterArcMeasurement[]>([]);
  const [pendingRulerStart, setPendingRulerStart] = useState<{
    point: Point;
    label?: string;
  } | null>(null);
  const [pendingCurvStart, setPendingCurvStart] = useState<ContourHit | null>(null);
  const [hoverWorldPt, setHoverWorldPt] = useState<Point | null>(null);
  const [hoverSnapPt, setHoverSnapPt] = useState<SnapPoint | null>(null);
  const [hoverContourHit, setHoverContourHit] = useState<ContourHit | null>(null);

  const clickTrackRef = useRef<{
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originTx: number;
    originTy: number;
  } | null>(null);

  const bezierDragRef = useRef<{
    pointerId: number;
    overrideKey: string;
    handle: 'c1' | 'c2';
    anchorWorld: Point;
    rotationDeg: RotationDeg;
    baseSegUnrotated: CubicBezierSegment;
    latestLocalVec: Point;
  } | null>(null);

  const activeOverridesCount = useMemo(
    () => countActiveCurveOverrides(bundle.fit.curveOverrides),
    [bundle.fit.curveOverrides],
  );

  const truingInspection = useMemo(
    () => (truingMode ? buildSeamTruingInspection(bundle) : null),
    [truingMode, bundle],
  );

  // Активный набор деталей для измерений (включая синтетические детали в режиме «Проверка швов»)
  const measurablePieces = useMemo<PatternPiece[]>(() => {
    if (!truingInspection) return canvas.pieces;
    const synth: PatternPiece[] = [];
    for (const grp of truingInspection.groups) {
      for (const [suffix, title, contour] of [
        ['back', 'Спинка', grp.backSeamContour],
        ['front', 'Полочка', grp.frontSeamContour],
      ] as const) {
        const box = computeContourBoundingBox(contour);
        synth.push({
          id: `truing-${grp.id}-${suffix}`,
          name: title,
          origin: { x: 0, y: 0 },
          seamContour: contour,
          cutContour: contour,
          notches: [],
          grainline: { start: { x: 0, y: 0 }, end: { x: 0, y: 10 }, label: '' },
          label: {
            position: { x: 0, y: 0 },
            title,
            size: '',
            cutQuantity: '',
            allowanceInfo: '',
            generatedDate: '',
          },
          boundingBox: box,
          cutBoundingBox: box,
        });
      }
    }
    return synth;
  }, [truingInspection, canvas.pieces]);

  const snapPoints = useMemo<SnapPoint[]>(() => {
    if (measureTool === 'none') return [];
    if (truingInspection) {
      const list: Array<{ contour: Contour; name: string }> = [];
      for (const grp of truingInspection.groups) {
        list.push({ contour: grp.backSeamContour, name: 'Спинка' });
        list.push({ contour: grp.frontSeamContour, name: 'Полочка' });
      }
      return collectContoursSnapPoints(list);
    }
    return collectPieceSnapPoints(canvas.pieces, layers.showSeamAllowance);
  }, [measureTool, truingInspection, canvas.pieces, layers.showSeamAllowance]);

  // Клавиша Escape сбрасывает незавершенный первый клик или выключает линейку/курвиметр
  useEffect(() => {
    if (measureTool === 'none') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingRulerStart || pendingCurvStart) {
          setPendingRulerStart(null);
          setPendingCurvStart(null);
        } else {
          setMeasureTool('none');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [measureTool, pendingRulerStart, pendingCurvStart]);

  const switchMeasureTool = (next: MeasureToolMode) => {
    setPendingRulerStart(null);
    setPendingCurvStart(null);
    setHoverSnapPt(null);
    setHoverContourHit(null);
    setMeasureTool((prev) => (prev === next ? 'none' : next));
  };

  const worldExtent = useMemo(() => {
    if (truingInspection) {
      return {
        widthMm: Math.max(200, truingInspection.widthMm),
        heightMm: Math.max(200, truingInspection.heightMm),
      };
    }
    const gridW =
      tileGrid.cols > 0
        ? (tileGrid.cols - 1) * tileGrid.stepXMm + tileGrid.tileWidthMm
        : canvas.widthMm;
    const gridH =
      tileGrid.rows > 0
        ? (tileGrid.rows - 1) * tileGrid.stepYMm + tileGrid.tileHeightMm
        : canvas.heightMm;
    return {
      widthMm: Math.max(200, canvas.widthMm, gridW),
      heightMm: Math.max(200, canvas.heightMm, gridH),
    };
  }, [truingInspection, canvas.widthMm, canvas.heightMm, tileGrid]);

  const fitScaleBaseline = useMemo(() => {
    if (containerSize.w <= 40 || containerSize.h <= 40) return 0.55;
    const padPx = 56;
    const scaleX = (containerSize.w - padPx * 2) / worldExtent.widthMm;
    const scaleY = (containerSize.h - padPx * 2) / worldExtent.heightMm;
    return clamp(Math.min(scaleX, scaleY), MIN_SCALE, MAX_SCALE);
  }, [containerSize.w, containerSize.h, worldExtent.widthMm, worldExtent.heightMm]);

  const fitToViewport = useCallback(() => {
    if (containerSize.w <= 40 || containerSize.h <= 40) return;
    const nextScale = fitScaleBaseline;
    const tx = (containerSize.w - worldExtent.widthMm * nextScale) / 2;
    const ty = (containerSize.h - worldExtent.heightMm * nextScale) / 2;
    setTransform({ scale: nextScale, tx, ty });
  }, [containerSize.w, containerSize.h, fitScaleBaseline, worldExtent]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setContainerSize({ w: rect.width, h: rect.height });
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!hasInitializedFit && containerSize.w > 40 && containerSize.h > 40) {
      fitToViewport();
      setHasInitializedFit(true);
    }
  }, [hasInitializedFit, containerSize.w, containerSize.h, fitToViewport]);

  // Авто-вписывание при переключении режима «Проверка швов»
  useEffect(() => {
    if (hasInitializedFit) {
      fitToViewport();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [truingMode]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;
      const zoomFactor = e.deltaY < 0 ? 1.14 : 1 / 1.14;

      setTransform((prev) => {
        const nextScale = clamp(prev.scale * zoomFactor, MIN_SCALE, MAX_SCALE);
        const worldX = (cursorX - prev.tx) / prev.scale;
        const worldY = (cursorY - prev.ty) / prev.scale;
        return {
          scale: nextScale,
          tx: cursorX - worldX * nextScale,
          ty: cursorY - worldY * nextScale,
        };
      });
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const zoomByStep = (factor: number) => {
    const cx = containerSize.w > 0 ? containerSize.w / 2 : 400;
    const cy = containerSize.h > 0 ? containerSize.h / 2 : 300;
    setTransform((prev) => {
      const nextScale = clamp(prev.scale * factor, MIN_SCALE, MAX_SCALE);
      const worldX = (cx - prev.tx) / prev.scale;
      const worldY = (cy - prev.ty) / prev.scale;
      return {
        scale: nextScale,
        tx: cx - worldX * nextScale,
        ty: cy - worldY * nextScale,
      };
    });
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
    clickTrackRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originTx: transform.tx,
      originTy: transform.ty,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const bz = bezierDragRef.current;
    if (bz && bz.pointerId === e.pointerId) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const worldX = (e.clientX - rect.left - transform.tx) / transform.scale;
      const worldY = (e.clientY - rect.top - transform.ty) / transform.scale;
      const rawVecWorld = {
        x: worldX - bz.anchorWorld.x,
        y: worldY - bz.anchorWorld.y,
      };
      const rawVecLocal = inverseRotateVector(rawVecWorld, bz.rotationDeg);
      const useFreeAngle = strict90LockMode ? e.shiftKey : !e.shiftKey;
      const nextVecLocal = computeConstrainedHandleVec(
        rawVecLocal,
        bz.baseSegUnrotated,
        bz.handle,
        useFreeAngle,
        { magneticSnapDeg: 6 },
      );

      const strictVec = computeConstrainedHandleVec(
        rawVecLocal,
        bz.baseSegUnrotated,
        bz.handle,
        false,
      );
      const isSnapped =
        Math.hypot(nextVecLocal.x - strictVec.x, nextVecLocal.y - strictVec.y) <
        0.05;

      bz.latestLocalVec = nextVecLocal;
      setLivePreview({
        overrideKey: bz.overrideKey,
        handle: bz.handle,
        localVec: nextVecLocal,
        isLocked90: !useFreeAngle,
        isMagnetSnapped: useFreeAngle && isSnapped,
      });
      return;
    }

    const drag = dragStateRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.hypot(dx, dy) > 4 && clickTrackRef.current) {
        clickTrackRef.current.moved = true;
      }
      if (clickTrackRef.current?.moved || measureTool === 'none') {
        setTransform((prev) => ({
          ...prev,
          tx: drag.originTx + dx,
          ty: drag.originTy + dy,
        }));
      }
      return;
    }

    // Живое отслеживание курсора для инструментов «Линейка» и «Курвиметр»
    if (measureTool !== 'none') {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const rawWorld = {
        x: (e.clientX - rect.left - transform.tx) / transform.scale,
        y: (e.clientY - rect.top - transform.ty) / transform.scale,
      };
      const snapRadiusMm = Math.max(4, 11 / Math.max(0.2, transform.scale));
      const snapped = !e.altKey
        ? findNearestSnapPoint(rawWorld, snapPoints, snapRadiusMm)
        : null;
      const effectiveWorld = snapped ? snapped.point : rawWorld;

      setHoverSnapPt(snapped);
      setHoverWorldPt(effectiveWorld);

      if (measureTool === 'curvimeter') {
        const targetPieces = pendingCurvStart
          ? measurablePieces.filter((p) => p.id === pendingCurvStart.pieceId)
          : measurablePieces;
        const hit = findNearestContourHit(effectiveWorld, targetPieces, {
          maxDistMm: Math.max(14, 26 / Math.max(0.2, transform.scale)),
          includeCutContour: pendingCurvStart
            ? pendingCurvStart.contourKind === 'cut'
            : layers.showSeamAllowance && !truingInspection,
        });
        if (
          hit &&
          pendingCurvStart &&
          hit.contourKind !== pendingCurvStart.contourKind
        ) {
          setHoverContourHit(null);
        } else {
          setHoverContourHit(hit);
        }
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const bz = bezierDragRef.current;
    if (bz && bz.pointerId === e.pointerId) {
      bezierDragRef.current = null;
      setLivePreview(null);
      if ((e.currentTarget as SVGSVGElement).hasPointerCapture(e.pointerId)) {
        (e.currentTarget as SVGSVGElement).releasePointerCapture(e.pointerId);
      }
      onUpdateCurveHandle(bz.overrideKey, bz.handle, bz.latestLocalVec);
      return;
    }

    const wasCleanClick =
      clickTrackRef.current !== null && !clickTrackRef.current.moved;
    clickTrackRef.current = null;

    if (dragStateRef.current?.pointerId === e.pointerId) {
      dragStateRef.current = null;
      if ((e.currentTarget as SVGSVGElement).hasPointerCapture(e.pointerId)) {
        (e.currentTarget as SVGSVGElement).releasePointerCapture(e.pointerId);
      }
    }

    if (wasCleanClick && measureTool !== 'none') {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const rawWorld = {
        x: (e.clientX - rect.left - transform.tx) / transform.scale,
        y: (e.clientY - rect.top - transform.ty) / transform.scale,
      };
      const snapRadiusMm = Math.max(4, 11 / Math.max(0.2, transform.scale));
      const snapped = !e.altKey
        ? findNearestSnapPoint(rawWorld, snapPoints, snapRadiusMm)
        : null;
      const pt = snapped ? snapped.point : rawWorld;

      if (measureTool === 'ruler') {
        if (!pendingRulerStart) {
          setPendingRulerStart({ point: pt, label: snapped?.label });
        } else if (distanceBetween(pendingRulerStart.point, pt) > 0.25) {
          const item = buildRulerMeasurement(
            pendingRulerStart.point,
            pt,
            `ruler-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            pendingRulerStart.label,
            snapped?.label,
          );
          setRulerLines((prev) => [...prev, item]);
          setPendingRulerStart(null);
        }
      } else if (measureTool === 'curvimeter') {
        const targetPieces = pendingCurvStart
          ? measurablePieces.filter((p) => p.id === pendingCurvStart.pieceId)
          : measurablePieces;
        const hit = findNearestContourHit(pt, targetPieces, {
          maxDistMm: Math.max(14, 26 / Math.max(0.2, transform.scale)),
          includeCutContour: pendingCurvStart
            ? pendingCurvStart.contourKind === 'cut'
            : layers.showSeamAllowance && !truingInspection,
        });

        if (!hit) {
          setPendingCurvStart(null);
        } else if (!pendingCurvStart) {
          setPendingCurvStart(hit);
        } else if (hit.pieceId === pendingCurvStart.pieceId) {
          const piece = measurablePieces.find((p) => p.id === hit.pieceId);
          if (piece) {
            const id = `curv-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
            // Повторный клик в ту же точку контура фиксирует длину ВСЕГО текущего сегмента (горловины, проймы и т.д.)
            const measured =
              distanceBetween(pendingCurvStart.worldPoint, hit.worldPoint) < 1.8
                ? buildFullSegmentMeasurement(
                    piece,
                    pendingCurvStart.contourKind,
                    pendingCurvStart.segmentIndex,
                    id,
                  )
                : measureContourSubArc(
                    piece,
                    pendingCurvStart.contourKind,
                    pendingCurvStart,
                    hit,
                    id,
                  );
            if (measured.arcLengthMm > 0.2) {
              setCurvArcs((prev) => [...prev, measured]);
            }
          }
          setPendingCurvStart(null);
        }
      }
    }
  };

  const invStroke = (targetPx: number, minMm: number) =>
    Math.max(minMm, targetPx / Math.max(0.1, transform.scale));

  const zoomPercent = Math.round(
    (transform.scale / Math.max(0.05, fitScaleBaseline)) * 100,
  );
  const totalPages = tileGrid.printableTiles.length + 1;

  // Сравнение метрик с сохраненным «Призраком»
  const ghostDiff = useMemo(() => {
    if (!ghostSnapshot) return null;
    const gm = ghostSnapshot.bundle.metrics;
    const cm = bundle.metrics;
    const fmt = (delta: number, unit = 'мм', digits = 1) => {
      const sign = delta > 0.04 ? '+' : '';
      return `${sign}${delta.toFixed(digits)} ${unit}`;
    };
    return {
      chestHalfDelta: fmt((cm.chestGarmentWidthMm - gm.chestGarmentWidthMm) / 2),
      hemHalfDelta: fmt((cm.hemGarmentWidthMm - gm.hemGarmentWidthMm) / 2),
      neckSeamDelta: fmt(cm.totalNeckMm - gm.totalNeckMm, 'мм', 0),
      armscyeDelta: fmt(cm.armscyeTotalMm - gm.armscyeTotalMm),
      sheetsDelta: tileGrid.printableTiles.length - ghostSnapshot.printableSheets,
    };
  }, [ghostSnapshot, bundle.metrics, tileGrid.printableTiles.length]);

  return (
    <div
      ref={containerRef}
      className="relative flex-1 overflow-hidden bg-slate-100 select-none"
    >
      {/* Инструменты портного (левый верхний угол холста): Проверка швов (Truing) и Призрак (Diff) */}
      <div className="absolute top-3 left-3 z-10 flex flex-col items-start gap-2">
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-white/95 p-1.5 text-xs shadow-sm backdrop-blur-xs">
          <button
            type="button"
            onClick={() => setTruingMode((prev) => !prev)}
            className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold transition ${
              truingMode
                ? 'bg-indigo-600 text-white shadow-2xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
            title="Виртуальное совмещение плечевого и бокового швов спинки и полочки на угол 180°"
          >
            {truingMode ? '← К раскладке A4' : '📐 Проверка швов'}
          </button>

          <button
            type="button"
            onClick={() => switchMeasureTool('ruler')}
            className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold transition ${
              measureTool === 'ruler'
                ? 'bg-sky-600 text-white shadow-2xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
            title="Измерение расстояний по прямой между любыми двумя точками с магнитной привязкой к узлам и надсечкам"
          >
            📏 Линейка
          </button>

          <button
            type="button"
            onClick={() => switchMeasureTool('curvimeter')}
            className={`cursor-pointer rounded-md px-2.5 py-1 font-semibold transition ${
              measureTool === 'curvimeter'
                ? 'bg-teal-600 text-white shadow-2xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
            title="Курвиметр портного: точное измерение длины кривой или любого участка дуги между двумя точками"
          >
            〰 Курвиметр
          </button>

          {(rulerLines.length > 0 || curvArcs.length > 0) && (
            <button
              type="button"
              onClick={() => {
                setRulerLines([]);
                setCurvArcs([]);
                setPendingRulerStart(null);
                setPendingCurvStart(null);
              }}
              className="cursor-pointer rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
              title="Удалить все размерные линии и дуги с холста"
            >
              ✕ Очистить замеры ({rulerLines.length + curvArcs.length})
            </button>
          )}

          {!ghostSnapshot ? (
            <button
              type="button"
              onClick={() => {
                onCaptureGhost();
                setShowGhostLayer(true);
              }}
              className="cursor-pointer rounded-md bg-slate-100 px-2.5 py-1 font-medium text-slate-700 transition hover:bg-purple-50 hover:text-purple-800"
              title="Зафиксировать текущий чертёж полупрозрачной подложкой для сравнения двух вариантов посадки"
            >
              👻 Фикс. «Призрак»
            </button>
          ) : (
            <div className="flex items-center gap-1 rounded-md border border-purple-200 bg-purple-50 px-1.5 py-0.5">
              <button
                type="button"
                onClick={() => setShowGhostLayer((prev) => !prev)}
                className="cursor-pointer px-1 font-semibold text-purple-900 hover:text-purple-700"
                title="Показать / скрыть контур подложки"
              >
                {showGhostLayer ? '👻 Призрак: ВКЛ' : '👻 Призрак: скр.'}
              </button>
              <button
                type="button"
                onClick={onCaptureGhost}
                className="cursor-pointer rounded bg-white px-1.5 py-0.5 text-[11px] font-medium text-purple-800 hover:bg-purple-100"
                title="Перезаписать подложку текущим чертежом"
              >
                Обновить
              </button>
              <button
                type="button"
                onClick={onClearGhost}
                className="cursor-pointer px-1 font-bold text-purple-500 hover:text-rose-600"
                title="Удалить подложку"
              >
                ×
              </button>
            </div>
          )}

          {activeOverridesCount > 0 && (
            <button
              type="button"
              onClick={onResetAllCurves}
              className="cursor-pointer rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900 transition hover:bg-amber-100"
              title="Вернуть все отредактированные вручную кривые Безье к базовой параметрической форме"
            >
              ↺ Сбросить кривые ({activeOverridesCount})
            </button>
          )}
        </div>

        {/* Живая плашка инструментов «Линейка» и «Курвиметр» */}
        {measureTool !== 'none' && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-teal-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-700 shadow-sm backdrop-blur-xs">
            {measureTool === 'ruler' ? (
              <>
                <strong className="text-sky-800">📏 Линейка:</strong>
                {pendingRulerStart && hoverWorldPt ? (
                  <span className="font-mono font-semibold text-sky-900">
                    {distanceBetween(pendingRulerStart.point, hoverWorldPt).toFixed(1)} мм (
                    {(distanceBetween(pendingRulerStart.point, hoverWorldPt) / 10).toFixed(2)}{' '}
                    см) • ΔX={Math.abs(hoverWorldPt.x - pendingRulerStart.point.x).toFixed(1)}{' '}
                    ΔY={Math.abs(hoverWorldPt.y - pendingRulerStart.point.y).toFixed(1)} мм —
                    кликните 2-ю точку
                  </span>
                ) : (
                  <span>
                    кликните 1-ю и 2-ю точку (автомагнит к узлам и надсечкам •{' '}
                    <kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono text-[10px]">
                      Alt
                    </kbd>{' '}
                    без магнита •{' '}
                    <kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono text-[10px]">
                      Esc
                    </kbd>{' '}
                    выход)
                  </span>
                )}
              </>
            ) : (
              <>
                <strong className="text-teal-800">〰 Курвиметр:</strong>
                {pendingCurvStart ? (
                  <span className="font-medium text-teal-900">
                    Точка А зафиксирована — ведите вдоль контура и кликните точку Б (или кликните в ту же точку для замера всего среза)
                  </span>
                ) : hoverContourHit ? (
                  <span className="font-mono font-semibold text-teal-900">
                    {humanizeSegmentLabel(hoverContourHit.segmentLabel)}:{' '}
                    {hoverContourHit.singleSegmentLengthMm.toFixed(1)} мм (
                    {(hoverContourHit.singleSegmentLengthMm / 10).toFixed(2)} см) — кликните 2
                    точки для участка дуги
                  </span>
                ) : (
                  <span>
                    наведите на любой срез и кликните начало и конец измеряемой дуги (
                    <kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono text-[10px]">
                      Esc
                    </kbd>{' '}
                    выход)
                  </span>
                )}
              </>
            )}
          </div>
        )}

        {/* Живая подсказка САПР-редактора кривых Безье + переключатель Свободно / Строго 90° */}
        {layers.showBezierDebug && !truingMode && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-orange-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-700 shadow-sm backdrop-blur-xs">
            <button
              type="button"
              onClick={() => setStrict90LockMode((prev) => !prev)}
              className={`cursor-pointer rounded px-2 py-0.5 font-semibold transition ${
                strict90LockMode
                  ? 'bg-emerald-600 text-white'
                  : 'bg-orange-100 text-orange-900 hover:bg-orange-200'
              }`}
              title="Переключить режим перемещения рычагов Безье"
            >
              {strict90LockMode ? '🔒 Строго по лучу 90°' : '🧲 Свободно (магнит 90°)'}
            </button>

            {livePreview ? (
              <div className="flex items-center gap-2 font-mono font-semibold text-orange-900">
                <span>
                  🎯 {livePreview.overrideKey} ({livePreview.handle.toUpperCase()}):{' '}
                  {Math.hypot(
                    livePreview.localVec.x,
                    livePreview.localVec.y,
                  ).toFixed(1)}{' '}
                  мм
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] ${
                    livePreview.isLocked90 || livePreview.isMagnetSnapped
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {livePreview.isLocked90
                    ? 'Рельс 90°'
                    : livePreview.isMagnetSnapped
                      ? '✓ Магнит 90°'
                      : 'Свободный 2D'}
                </span>
              </div>
            ) : (
              <span>
                Тяните оранжевые точки мышью без клавиш (
                <kbd className="rounded border border-slate-300 bg-slate-100 px-1 font-mono text-[10px]">
                  Shift
                </kbd>{' '}
                — рельс 90° • двойной клик — сброс точки)
              </span>
            )}
          </div>
        )}

        {/* Сводка разницы в мм при активном «Призраке» */}
        {ghostSnapshot && ghostDiff && !truingMode && (
          <div className="rounded-lg border border-purple-200 bg-white/95 px-3 py-2 text-[11px] text-slate-700 shadow-sm backdrop-blur-xs">
            <div className="mb-1 flex items-center justify-between gap-4 font-semibold text-purple-900">
              <span>Сравнение с «Призраком» ({ghostSnapshot.capturedAt})</span>
              <span className="inline-block h-0.5 w-5 border-b-2 border-dashed border-purple-600" />
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 font-mono">
              <span>Δ П/о груди: {ghostDiff.chestHalfDelta}</span>
              <span>Δ П/о низа: {ghostDiff.hemHalfDelta}</span>
              <span>Δ Горловина: {ghostDiff.neckSeamDelta}</span>
              <span>Δ Пройма: {ghostDiff.armscyeDelta}</span>
            </div>
            {ghostDiff.sheetsDelta !== 0 && (
              <div className="mt-1 border-t border-purple-100 pt-0.5 font-semibold text-purple-800">
                Листов A4: {ghostDiff.sheetsDelta > 0 ? `+${ghostDiff.sheetsDelta}` : ghostDiff.sheetsDelta} шт.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Плавающая панель слоев (правый верхний угол) */}
      {!truingMode && (
        <div className="absolute top-3 right-3 z-10 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white/95 px-3.5 py-2 text-xs shadow-sm backdrop-blur-xs">
          <label
            className="flex cursor-pointer items-center gap-1.5 rounded bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-900 ring-1 ring-emerald-200"
            title="Поворот деталей на 90°/180° и вложение в свободные ниши для экономии 20–25% листов A4"
          >
            <input
              type="checkbox"
              checked={autoNestEnabled}
              onChange={onToggleAutoNest}
            />
            <span>Экономия A4 (Auto-Nest)</span>
          </label>
          <span className="font-semibold text-slate-400">|</span>
          <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
            <input
              type="checkbox"
              checked={layers.showA4Grid}
              onChange={() => onToggleLayer('showA4Grid')}
            />
            <span>Сетка A4</span>
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
            <input
              type="checkbox"
              checked={layers.showSeamAllowance}
              onChange={() => onToggleLayer('showSeamAllowance')}
            />
            <span>Припуски</span>
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
            <input
              type="checkbox"
              checked={layers.showBezierDebug}
              onChange={() => onToggleLayer('showBezierDebug')}
            />
            <span>Безье</span>
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
            <input
              type="checkbox"
              checked={layers.showAnnotations}
              onChange={() => onToggleLayer('showAnnotations')}
            />
            <span>Надписи</span>
          </label>
        </div>
      )}

      {/* Плавающая панель управления Zoom/Pan и легенда (нижняя панель) */}
      <div className="absolute bottom-3 left-3 z-10 flex items-center gap-2">
        <div className="flex items-center rounded-lg border border-slate-200 bg-white/95 p-1 shadow-sm backdrop-blur-xs">
          <button
            type="button"
            onClick={() => zoomByStep(1 / 1.25)}
            title="Отдалить"
            className="cursor-pointer rounded px-2.5 py-1 font-mono text-sm font-bold text-slate-700 hover:bg-slate-100"
          >
            −
          </button>
          <span className="w-14 text-center font-mono text-xs font-semibold text-slate-700">
            {zoomPercent}%
          </span>
          <button
            type="button"
            onClick={() => zoomByStep(1.25)}
            title="Приблизить"
            className="cursor-pointer rounded px-2.5 py-1 font-mono text-sm font-bold text-slate-700 hover:bg-slate-100"
          >
            +
          </button>
          <div className="mx-1 h-4 w-px bg-slate-200" />
          <button
            type="button"
            onClick={fitToViewport}
            className="cursor-pointer rounded px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Вместить
          </button>
        </div>

        <div className="hidden items-center gap-3 rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-600 shadow-sm backdrop-blur-xs xl:flex">
          {truingMode ? (
            <>
              <span className="flex items-center gap-1.5 font-medium text-blue-800">
                <span className="inline-block h-2.5 w-2.5 rounded-xs bg-blue-600/20 ring-1 ring-blue-600" />{' '}
                Спинка (база)
              </span>
              <span className="flex items-center gap-1.5 font-medium text-amber-800">
                <span className="inline-block h-2.5 w-2.5 rounded-xs bg-amber-500/20 ring-1 ring-amber-600" />{' '}
                Полочка (совмещена по шву)
              </span>
              <span className="flex items-center gap-1.5 font-medium text-emerald-800">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" />{' '}
                Плавный угол 180° ± 3°
              </span>
            </>
          ) : (
            <>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 bg-slate-900" /> Линия реза
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 border-b border-dashed border-blue-600" />{' '}
                Линия шва
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-0.5 bg-red-600" /> Надсечка 5 мм
              </span>
            </>
          )}
        </div>
      </div>

      {/* Главный интерактивный SVG-холст */}
      <svg
        ref={svgRef}
        className={`h-full w-full ${
          measureTool !== 'none'
            ? 'cursor-crosshair'
            : 'cursor-grab active:cursor-grabbing'
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <defs>
          <pattern
            id="empty-a4-hatch"
            width="16"
            height="16"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="16" height="16" fill="#f1f5f9" />
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="16"
              stroke="#cbd5e1"
              strokeWidth="2"
            />
          </pattern>
        </defs>

        <g
          transform={`translate(${transform.tx.toFixed(2)}, ${transform.ty.toFixed(2)}) scale(${transform.scale.toFixed(5)})`}
        >
          {/* Подложка холста */}
          <rect
            x={-16}
            y={-16}
            width={worldExtent.widthMm + 32}
            height={worldExtent.heightMm + 32}
            rx={6}
            fill="#ffffff"
            stroke="#cbd5e1"
            strokeWidth={invStroke(1, 0.4)}
          />

          {truingInspection ? (
            /* РЕЖИМ ВИРТУАЛЬНОЙ ПРОВЕРКИ СОПРЯЖЕНИЯ ШВОВ (TRUING) */
            <g>
              {truingInspection.groups.map((grp) => (
                <g key={grp.id}>
                  {/* Заголовок узла */}
                  <text
                    x={grp.boundingBox.minX}
                    y={grp.boundingBox.minY - 16}
                    fontSize={16}
                    fontWeight={700}
                    fill="#0f172a"
                  >
                    {grp.title} (Δ длины = {grp.seamDiffMm.toFixed(2)} мм)
                  </text>
                  <text
                    x={grp.boundingBox.minX}
                    y={grp.boundingBox.minY - 4}
                    fontSize={11}
                    fill="#475569"
                  >
                    {grp.subtitle}
                  </text>

                  {/* Спинка */}
                  <path
                    d={contourToSvgPath(grp.backSeamContour, { x: 0, y: 0 })}
                    fill="rgba(37, 99, 235, 0.08)"
                    stroke="#1d4ed8"
                    strokeWidth={invStroke(2.0, 0.6)}
                    strokeLinejoin="round"
                  />
                  {/* Отраженная и совмещенная по шву Полочка */}
                  <path
                    d={contourToSvgPath(grp.frontSeamContour, { x: 0, y: 0 })}
                    fill="rgba(217, 119, 6, 0.09)"
                    stroke="#d97706"
                    strokeWidth={invStroke(2.0, 0.6)}
                    strokeLinejoin="round"
                  />

                  {/* Линия совмещенного шва */}
                  <line
                    x1={grp.sharedSeamStart.x}
                    y1={grp.sharedSeamStart.y}
                    x2={grp.sharedSeamEnd.x}
                    y2={grp.sharedSeamEnd.y}
                    stroke="#16a34a"
                    strokeWidth={invStroke(3.0, 0.9)}
                    strokeDasharray="6 4"
                  />

                  {/* Подсветка зоны взаимного перекрытия проймы (36 мм) в режиме американской проймы */}
                  {grp.overlapArcSegments && grp.overlapArcSegments.length > 0 && (
                    <g>
                      {grp.overlapArcSegments.map((seg, idx) => (
                        <path
                          key={`env-ov-${idx}`}
                          d={segmentToSvgCmd(seg, { x: 0, y: 0 }, true)}
                          fill="none"
                          stroke="#7c3aed"
                          strokeWidth={invStroke(5.2, 1.8)}
                          strokeLinecap="round"
                          opacity={0.75}
                        />
                      ))}
                    </g>
                  )}

                  {/* Совмещение меток кнопок Ø9 мм на левом плече (узел 3) */}
                  {grp.snapPairs?.map((sp) => {
                    const r = 4.5;
                    const cross = 6.0;
                    const isOk = sp.mismatchMm <= 0.1;
                    return (
                      <g key={`snap-pair-${sp.index}`}>
                        <circle
                          cx={sp.backCenter.x}
                          cy={sp.backCenter.y}
                          r={r}
                          fill={isOk ? 'rgba(22, 163, 74, 0.22)' : 'rgba(225, 29, 72, 0.22)'}
                          stroke={isOk ? '#15803d' : '#be123c'}
                          strokeWidth={invStroke(2.0, 0.5)}
                        />
                        <line
                          x1={sp.frontCenter.x - cross}
                          y1={sp.frontCenter.y}
                          x2={sp.frontCenter.x + cross}
                          y2={sp.frontCenter.y}
                          stroke={isOk ? '#15803d' : '#be123c'}
                          strokeWidth={invStroke(1.6, 0.4)}
                        />
                        <line
                          x1={sp.frontCenter.x}
                          y1={sp.frontCenter.y - cross}
                          x2={sp.frontCenter.x}
                          y2={sp.frontCenter.y + cross}
                          stroke={isOk ? '#15803d' : '#be123c'}
                          strokeWidth={invStroke(1.6, 0.4)}
                        />
                      </g>
                    );
                  })}

                  {/* Контрольные точки плавности углов 180° */}
                  {grp.junctions.map((j) => (
                    <g key={j.id}>
                      <circle
                        cx={j.position.x}
                        cy={j.position.y}
                        r={Math.max(5, 8 / Math.max(0.25, transform.scale))}
                        fill={j.isSmooth ? 'rgba(22, 163, 74, 0.18)' : 'rgba(225, 29, 72, 0.2)'}
                        stroke={j.isSmooth ? '#16a34a' : '#e11d48'}
                        strokeWidth={invStroke(2.2, 0.6)}
                      />
                      <rect
                        x={j.position.x + 10}
                        y={j.position.y - 11}
                        width={168}
                        height={20}
                        rx={4}
                        fill={j.isSmooth ? '#ecfdf5' : '#fff1f2'}
                        stroke={j.isSmooth ? '#34d399' : '#fda4af'}
                        strokeWidth={invStroke(1, 0.3)}
                      />
                      <text
                        x={j.position.x + 15}
                        y={j.position.y + 3}
                        fontSize={10.5}
                        fontWeight={700}
                        fill={j.isSmooth ? '#065f46' : '#9f1239'}
                      >
                        {j.isSmooth ? '✓' : '⚠'} {j.title}: {j.angleDeg.toFixed(1)}°
                      </text>
                    </g>
                  ))}
                </g>
              ))}
            </g>
          ) : (
            /* СТАНДАРТНЫЙ РЕЖИМ ХОЛСТА A4 (+ ПРИЗРАК И ПОДСВЕТКА МЕРОК) */
            <>
              {/* 1. Слой сетки листов A4 */}
              {layers.showA4Grid &&
                tileGrid.allTiles.map((tile) => (
                  <g key={tile.id}>
                    <rect
                      x={tile.xMm}
                      y={tile.yMm}
                      width={tile.widthMm}
                      height={tile.heightMm}
                      fill={tile.isEmpty ? 'url(#empty-a4-hatch)' : 'none'}
                      stroke={tile.isEmpty ? '#cbd5e1' : '#94a3b8'}
                      strokeWidth={invStroke(1, 0.3)}
                      strokeDasharray="5 4"
                    />
                    <text
                      x={tile.xMm + 7}
                      y={tile.yMm + 17}
                      fontSize={13}
                      fontWeight={700}
                      fill={tile.isEmpty ? '#94a3b8' : '#64748b'}
                    >
                      {tile.id}
                    </text>
                    <text
                      x={tile.xMm + 7}
                      y={tile.yMm + 27}
                      fontSize={7.8}
                      fill="#94a3b8"
                    >
                      {tile.isEmpty
                        ? 'пусто (не печатается)'
                        : `стр. ${tile.printPageNumber} из ${totalPages}`}
                    </text>
                  </g>
                ))}

              {/* 2. Слой деталей лекал */}
              {canvas.pieces.map((piece) => {
                const pieceRot = piece.rotationDeg ?? 0;

                // Если прямо сейчас тянется рычаг Безье на этой детали — мгновенно подменяем его в SVG без пересчета Clipper2!
                const displaySeamContour: Contour = livePreview
                  ? {
                      ...piece.seamContour,
                      segments: piece.seamContour.segments.map((seg) => {
                        if (seg.kind !== 'cubic') return seg;
                        const ovKey = normalizeOverrideKey(seg.label);
                        if (ovKey !== livePreview.overrideKey) return seg;
                        const rotDelta = forwardRotateVector(
                          livePreview.localVec,
                          pieceRot,
                        );
                        return livePreview.handle === 'c1'
                          ? {
                              ...seg,
                              c1: {
                                x: seg.p0.x + rotDelta.x,
                                y: seg.p0.y + rotDelta.y,
                              },
                            }
                          : {
                              ...seg,
                              c2: {
                                x: seg.p3.x + rotDelta.x,
                                y: seg.p3.y + rotDelta.y,
                              },
                            };
                      }),
                    }
                  : piece.seamContour;

                // Находим соответствующую деталь в снимке «Призрака» и поворачиваем под текущий угол детали
                const rawGhostPiece =
                  ghostSnapshot && showGhostLayer
                    ? ghostSnapshot.bundle.pieces.find((gp) => gp.id === piece.id)
                    : undefined;
                const alignedGhostPiece = rawGhostPiece
                  ? rotatePatternPiece(rawGhostPiece, pieceRot)
                  : undefined;

                return (
                  <g key={piece.id}>
                    {/* Полупрозрачная подложка «Призрака» (совмещена по локальному началу координат детали) */}
                    {alignedGhostPiece && (
                      <path
                        d={contourToSvgPath(
                          layers.showSeamAllowance
                            ? alignedGhostPiece.cutContour
                            : alignedGhostPiece.seamContour,
                          piece.origin,
                        )}
                        fill="rgba(147, 51, 234, 0.06)"
                        stroke="#9333ea"
                        strokeWidth={invStroke(1.8, 0.55)}
                        strokeDasharray="7 4.5"
                        strokeLinejoin="round"
                      />
                    )}

                    {layers.showSeamAllowance ? (
                      <>
                        <path
                          d={contourToSvgPath(piece.cutContour, piece.origin)}
                          fill="rgba(37, 99, 235, 0.055)"
                          stroke="#0f172a"
                          strokeWidth={invStroke(1.75, 0.5)}
                          strokeLinejoin="round"
                          opacity={livePreview ? 0.45 : 1}
                        />
                        <path
                          d={contourToSvgPath(displaySeamContour, piece.origin)}
                          fill="none"
                          stroke="#2563eb"
                          strokeWidth={invStroke(livePreview ? 1.8 : 1.15, 0.35)}
                          strokeDasharray={livePreview ? undefined : '5 3.5'}
                          strokeLinejoin="round"
                        />
                      </>
                    ) : (
                      <path
                        d={contourToSvgPath(displaySeamContour, piece.origin)}
                        fill="rgba(37, 99, 235, 0.055)"
                        stroke="#0f172a"
                        strokeWidth={invStroke(1.75, 0.5)}
                        strokeLinejoin="round"
                      />
                    )}

                    {/* 3. Интерактивная подсветка мерок при наведении в панели */}
                    {renderPieceHighlightOverlay(piece, highlightedZone, invStroke)}

                    {/* 4. Технические обозначения */}
                    {layers.showAnnotations &&
                      renderPieceAnnotations(
                        piece,
                        layers.showSeamAllowance,
                        invStroke,
                      )}

                    {/* 5. Живой САПР-редактор контрольных точек и рычагов кривых Безье */}
                    {layers.showBezierDebug &&
                      displaySeamContour.segments.map((seg, idx) => {
                        if (seg.kind !== 'cubic') return null;
                        const overrideKey = normalizeOverrideKey(seg.label);
                        const basePiece = baseBundle.pieces.find(
                          (bp) => bp.id === piece.id,
                        );
                        const rawBaseSeg = basePiece?.seamContour.segments[idx];
                        const baseSeg =
                          rawBaseSeg && rawBaseSeg.kind === 'cubic' ? rawBaseSeg : seg;
                        const ovEntry = overrideKey
                          ? bundle.fit.curveOverrides?.[overrideKey]
                          : undefined;
                        const isLiveThisSeg =
                          Boolean(livePreview) &&
                          livePreview?.overrideKey === overrideKey;
                        const isC1Edited =
                          Boolean(ovEntry?.c1Vec) ||
                          (isLiveThisSeg && livePreview?.handle === 'c1');
                        const isC2Edited =
                          Boolean(ovEntry?.c2Vec) ||
                          (isLiveThisSeg && livePreview?.handle === 'c2');

                        const p0 = {
                          x: piece.origin.x + seg.p0.x,
                          y: piece.origin.y + seg.p0.y,
                        };
                        const c1 = {
                          x: piece.origin.x + seg.c1.x,
                          y: piece.origin.y + seg.c1.y,
                        };
                        const c2 = {
                          x: piece.origin.x + seg.c2.x,
                          y: piece.origin.y + seg.c2.y,
                        };
                        const p3 = {
                          x: piece.origin.x + seg.p3.x,
                          y: piece.origin.y + seg.p3.y,
                        };
                        const rAnchor = Math.max(
                          2.2,
                          4.0 / Math.max(0.2, transform.scale),
                        );
                        const rCtrl = Math.max(
                          2.4,
                          4.4 / Math.max(0.2, transform.scale),
                        );
                        const rHit = Math.max(
                          5.5,
                          12.0 / Math.max(0.2, transform.scale),
                        );

                        // Опорный зеленый пунктирный луч 90° рисуется во время активного перетаскивания этого рычага
                        let guide90RayEnd: Point | null = null;
                        let guide90Anchor: Point | null = null;
                        if (isLiveThisSeg && livePreview) {
                          const baseLocalVec =
                            livePreview.handle === 'c1'
                              ? {
                                  x: baseSeg.c1.x - baseSeg.p0.x,
                                  y: baseSeg.c1.y - baseSeg.p0.y,
                                }
                              : {
                                  x: baseSeg.c2.x - baseSeg.p3.x,
                                  y: baseSeg.c2.y - baseSeg.p3.y,
                                };
                          const bLen = Math.hypot(baseLocalVec.x, baseLocalVec.y);
                          if (bLen > 1e-3) {
                            const worldRayVec = forwardRotateVector(
                              {
                                x: (baseLocalVec.x / bLen) * 180,
                                y: (baseLocalVec.y / bLen) * 180,
                              },
                              pieceRot,
                            );
                            guide90Anchor = livePreview.handle === 'c1' ? p0 : p3;
                            guide90RayEnd = {
                              x: guide90Anchor.x + worldRayVec.x,
                              y: guide90Anchor.y + worldRayVec.y,
                            };
                          }
                        }

                        const startHandleDrag = (
                          e: React.PointerEvent<SVGCircleElement>,
                          which: 'c1' | 'c2',
                        ) => {
                          if (e.button !== 0 || !overrideKey) return;
                          e.stopPropagation();
                          e.preventDefault();
                          svgRef.current?.setPointerCapture(e.pointerId);
                          const anchor = which === 'c1' ? p0 : p3;
                          const currPt = which === 'c1' ? c1 : c2;
                          const initLocalVec = inverseRotateVector(
                            {
                              x: currPt.x - anchor.x,
                              y: currPt.y - anchor.y,
                            },
                            pieceRot,
                          );
                          bezierDragRef.current = {
                            pointerId: e.pointerId,
                            overrideKey,
                            handle: which,
                            anchorWorld: anchor,
                            rotationDeg: pieceRot,
                            baseSegUnrotated: baseSeg,
                            latestLocalVec: initLocalVec,
                          };
                          setLivePreview({
                            overrideKey,
                            handle: which,
                            localVec: initLocalVec,
                            isLocked90: strict90LockMode,
                            isMagnetSnapped: false,
                          });
                        };

                        return (
                          <g key={`${piece.id}-bezier-debug-${idx}`}>
                            {guide90Anchor && guide90RayEnd && (
                              <line
                                x1={guide90Anchor.x}
                                y1={guide90Anchor.y}
                                x2={guide90RayEnd.x}
                                y2={guide90RayEnd.y}
                                stroke="#16a34a"
                                strokeWidth={invStroke(1.3, 0.35)}
                                strokeDasharray="4 3"
                              />
                            )}
                            <line
                              x1={p0.x}
                              y1={p0.y}
                              x2={c1.x}
                              y2={c1.y}
                              stroke={isC1Edited ? '#d97706' : '#ea580c'}
                              strokeWidth={invStroke(isC1Edited ? 1.8 : 1.2, 0.35)}
                            />
                            <line
                              x1={p3.x}
                              y1={p3.y}
                              x2={c2.x}
                              y2={c2.y}
                              stroke={isC2Edited ? '#d97706' : '#ea580c'}
                              strokeWidth={invStroke(isC2Edited ? 1.8 : 1.2, 0.35)}
                            />
                            <circle
                              cx={p0.x}
                              cy={p0.y}
                              r={rAnchor}
                              fill="#16a34a"
                              stroke="#ffffff"
                              strokeWidth={invStroke(0.9, 0.25)}
                            />
                            <circle
                              cx={p3.x}
                              cy={p3.y}
                              r={rAnchor}
                              fill="#16a34a"
                              stroke="#ffffff"
                              strokeWidth={invStroke(0.9, 0.25)}
                            />

                            {/* Рычаг C1 (перетаскиваемый мышью) */}
                            <circle
                              cx={c1.x}
                              cy={c1.y}
                              r={isC1Edited ? rCtrl * 1.18 : rCtrl}
                              fill={isC1Edited ? '#f59e0b' : '#ea580c'}
                              stroke={isC1Edited ? '#0f172a' : '#ffffff'}
                              strokeWidth={invStroke(1.1, 0.25)}
                            />
                            {overrideKey && (
                              <circle
                                cx={c1.x}
                                cy={c1.y}
                                r={rHit}
                                fill="transparent"
                                className="cursor-pointer"
                                onPointerDown={(e) => startHandleDrag(e, 'c1')}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  onResetSingleCurveHandle(overrideKey, 'c1');
                                }}
                              />
                            )}

                            {/* Рычаг C2 (перетаскиваемый мышью) */}
                            <circle
                              cx={c2.x}
                              cy={c2.y}
                              r={isC2Edited ? rCtrl * 1.18 : rCtrl}
                              fill={isC2Edited ? '#f59e0b' : '#ea580c'}
                              stroke={isC2Edited ? '#0f172a' : '#ffffff'}
                              strokeWidth={invStroke(1.1, 0.25)}
                            />
                            {overrideKey && (
                              <circle
                                cx={c2.x}
                                cy={c2.y}
                                r={rHit}
                                fill="transparent"
                                className="cursor-pointer"
                                onPointerDown={(e) => startHandleDrag(e, 'c2')}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  onResetSingleCurveHandle(overrideKey, 'c2');
                                }}
                              />
                            )}
                          </g>
                        );
                      })}
                  </g>
                );
              })}
            </>
          )}

          {/* 6. Слой измерений портного: «Линейка» и «Курвиметр» (работает и на раскладке A4, и в «Проверке швов») */}
          <g>
            {/* Подсветка сегмента или живой дуги Курвиметра до второго клика */}
            {measureTool === 'curvimeter' &&
              (() => {
                if (pendingCurvStart && hoverContourHit && hoverContourHit.pieceId === pendingCurvStart.pieceId) {
                  const piece = measurablePieces.find(
                    (p) => p.id === pendingCurvStart.pieceId,
                  );
                  if (!piece) return null;
                  const previewArc =
                    distanceBetween(
                      pendingCurvStart.worldPoint,
                      hoverContourHit.worldPoint,
                    ) < 1.8
                      ? buildFullSegmentMeasurement(
                          piece,
                          pendingCurvStart.contourKind,
                          pendingCurvStart.segmentIndex,
                          'preview',
                        )
                      : measureContourSubArc(
                          piece,
                          pendingCurvStart.contourKind,
                          pendingCurvStart,
                          hoverContourHit,
                          'preview',
                        );
                  return (
                    <g className="pointer-events-none">
                      <path
                        d={segmentsChainToSvgPath(previewArc.worldSegments)}
                        fill="none"
                        stroke="#0d9488"
                        strokeWidth={invStroke(4.5, 1.4)}
                        strokeLinecap="round"
                      />
                      <circle
                        cx={pendingCurvStart.worldPoint.x}
                        cy={pendingCurvStart.worldPoint.y}
                        r={Math.max(3, 5.5 / Math.max(0.25, transform.scale))}
                        fill="#0f766e"
                        stroke="#ffffff"
                        strokeWidth={invStroke(1.2, 0.3)}
                      />
                      <circle
                        cx={hoverContourHit.worldPoint.x}
                        cy={hoverContourHit.worldPoint.y}
                        r={Math.max(3, 5.5 / Math.max(0.25, transform.scale))}
                        fill="#14b8a6"
                        stroke="#ffffff"
                        strokeWidth={invStroke(1.2, 0.3)}
                      />
                      <rect
                        x={previewArc.midWorld.x - 54}
                        y={previewArc.midWorld.y - 22}
                        width={108}
                        height={18}
                        rx={4}
                        fill="#0f766e"
                      />
                      <text
                        x={previewArc.midWorld.x}
                        y={previewArc.midWorld.y - 9.5}
                        textAnchor="middle"
                        fontSize={9.5}
                        fontWeight={700}
                        fill="#ffffff"
                      >
                        〰 {previewArc.arcLengthMm.toFixed(1)} мм (
                        {(previewArc.arcLengthMm / 10).toFixed(2)} см)
                      </text>
                    </g>
                  );
                }

                if (!pendingCurvStart && hoverContourHit) {
                  const piece = measurablePieces.find(
                    (p) => p.id === hoverContourHit.pieceId,
                  );
                  const contour =
                    hoverContourHit.contourKind === 'cut'
                      ? piece?.cutContour
                      : piece?.seamContour;
                  const seg = contour?.segments[hoverContourHit.segmentIndex];
                  if (!piece || !seg) return null;
                  return (
                    <g className="pointer-events-none">
                      <path
                        d={segmentToSvgCmd(seg, piece.origin, true)}
                        fill="none"
                        stroke="#14b8a6"
                        strokeWidth={invStroke(3.4, 1.1)}
                        strokeLinecap="round"
                        opacity={0.75}
                      />
                      <circle
                        cx={hoverContourHit.worldPoint.x}
                        cy={hoverContourHit.worldPoint.y}
                        r={Math.max(2.8, 5 / Math.max(0.25, transform.scale))}
                        fill="#0d9488"
                        stroke="#ffffff"
                        strokeWidth={invStroke(1.1, 0.3)}
                      />
                    </g>
                  );
                }
                return null;
              })()}

            {/* Сохраненные дуги Курвиметра (клик по бейджу удаляет замер) */}
            {curvArcs.map((arc) => (
              <g key={arc.id}>
                <path
                  d={segmentsChainToSvgPath(arc.worldSegments)}
                  fill="none"
                  stroke="#0d9488"
                  strokeWidth={invStroke(3.8, 1.2)}
                  strokeLinecap="round"
                />
                <circle
                  cx={arc.startWorld.x}
                  cy={arc.startWorld.y}
                  r={Math.max(2.6, 4.5 / Math.max(0.25, transform.scale))}
                  fill="#0f766e"
                  stroke="#ffffff"
                  strokeWidth={invStroke(1, 0.25)}
                />
                <circle
                  cx={arc.endWorld.x}
                  cy={arc.endWorld.y}
                  r={Math.max(2.6, 4.5 / Math.max(0.25, transform.scale))}
                  fill="#0f766e"
                  stroke="#ffffff"
                  strokeWidth={invStroke(1, 0.25)}
                />
                <g
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCurvArcs((prev) => prev.filter((item) => item.id !== arc.id));
                  }}
                >
                  <title>Нажмите, чтобы удалить этот замер дуги</title>
                  <rect
                    x={arc.midWorld.x - 56}
                    y={arc.midWorld.y - 10}
                    width={112}
                    height={19}
                    rx={4}
                    fill="#f0fdfa"
                    stroke="#0d9488"
                    strokeWidth={invStroke(1.2, 0.35)}
                  />
                  <text
                    x={arc.midWorld.x}
                    y={arc.midWorld.y + 3}
                    textAnchor="middle"
                    fontSize={9.2}
                    fontWeight={700}
                    fill="#115e59"
                  >
                    〰 {arc.arcLengthMm.toFixed(1)} мм ({(arc.arcLengthMm / 10).toFixed(2)} см)
                  </text>
                </g>
              </g>
            ))}

            {/* Живая тянущаяся линия Линейки до второго клика */}
            {measureTool === 'ruler' && pendingRulerStart && hoverWorldPt && (
              <g className="pointer-events-none">
                <line
                  x1={pendingRulerStart.point.x}
                  y1={pendingRulerStart.point.y}
                  x2={hoverWorldPt.x}
                  y2={hoverWorldPt.y}
                  stroke="#0284c7"
                  strokeWidth={invStroke(2.2, 0.65)}
                  strokeDasharray="5 3"
                />
                <circle
                  cx={pendingRulerStart.point.x}
                  cy={pendingRulerStart.point.y}
                  r={Math.max(2.8, 5 / Math.max(0.25, transform.scale))}
                  fill="#0284c7"
                  stroke="#ffffff"
                  strokeWidth={invStroke(1, 0.25)}
                />
                <rect
                  x={(pendingRulerStart.point.x + hoverWorldPt.x) / 2 - 54}
                  y={(pendingRulerStart.point.y + hoverWorldPt.y) / 2 - 22}
                  width={108}
                  height={18}
                  rx={4}
                  fill="#0369a1"
                />
                <text
                  x={(pendingRulerStart.point.x + hoverWorldPt.x) / 2}
                  y={(pendingRulerStart.point.y + hoverWorldPt.y) / 2 - 9.5}
                  textAnchor="middle"
                  fontSize={9.5}
                  fontWeight={700}
                  fill="#ffffff"
                >
                  {distanceBetween(pendingRulerStart.point, hoverWorldPt).toFixed(1)} мм (
                  {(distanceBetween(pendingRulerStart.point, hoverWorldPt) / 10).toFixed(2)} см)
                </text>
              </g>
            )}

            {/* Сохраненные размерные линии Линейки (клик по бейджу удаляет замер) */}
            {rulerLines.map((rl) => (
              <g key={rl.id}>
                <line
                  x1={rl.start.x}
                  y1={rl.start.y}
                  x2={rl.end.x}
                  y2={rl.end.y}
                  stroke="#0284c7"
                  strokeWidth={invStroke(2.1, 0.6)}
                />
                <circle
                  cx={rl.start.x}
                  cy={rl.start.y}
                  r={Math.max(2.5, 4.4 / Math.max(0.25, transform.scale))}
                  fill="#0284c7"
                  stroke="#ffffff"
                  strokeWidth={invStroke(1, 0.25)}
                />
                <circle
                  cx={rl.end.x}
                  cy={rl.end.y}
                  r={Math.max(2.5, 4.4 / Math.max(0.25, transform.scale))}
                  fill="#0284c7"
                  stroke="#ffffff"
                  strokeWidth={invStroke(1, 0.25)}
                />
                <g
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRulerLines((prev) => prev.filter((item) => item.id !== rl.id));
                  }}
                >
                  <title>Нажмите, чтобы удалить этот замер</title>
                  <rect
                    x={rl.midpoint.x - 55}
                    y={rl.midpoint.y - 10}
                    width={110}
                    height={19}
                    rx={4}
                    fill="#f0f9ff"
                    stroke="#0284c7"
                    strokeWidth={invStroke(1.2, 0.35)}
                  />
                  <text
                    x={rl.midpoint.x}
                    y={rl.midpoint.y + 3}
                    textAnchor="middle"
                    fontSize={9.2}
                    fontWeight={700}
                    fill="#0c4a6e"
                  >
                    📏 {rl.distanceMm.toFixed(1)} мм ({(rl.distanceMm / 10).toFixed(2)} см)
                  </text>
                </g>
              </g>
            ))}

            {/* Индикатор магнитной привязки к узлу или надсечке */}
            {measureTool !== 'none' && hoverSnapPt && (
              <g className="pointer-events-none">
                <circle
                  cx={hoverSnapPt.point.x}
                  cy={hoverSnapPt.point.y}
                  r={Math.max(4.5, 8.5 / Math.max(0.25, transform.scale))}
                  fill="rgba(16, 185, 129, 0.18)"
                  stroke="#059669"
                  strokeWidth={invStroke(1.8, 0.5)}
                />
              </g>
            )}
          </g>
        </g>
      </svg>
    </div>
  );
}
