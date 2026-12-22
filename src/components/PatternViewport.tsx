import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clamp } from '../core/geometry/math';
import { rotatePatternPiece } from '../core/geometry/transform';
import { buildSeamTruingInspection } from '../core/patterns/tshirt/truing';
import type {
  Contour,
  HighlightZone,
  PackedCanvas,
  PatternPiece,
  Point,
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

      {/* Информационная бирка детали */}
      {isVerticalCompact ? (
        <g
          transform={`rotate(-90 ${centerBox.x.toFixed(2)} ${centerBox.y.toFixed(2)})`}
        >
          <text
            x={centerBox.x}
            y={centerBox.y - 2}
            textAnchor="middle"
            fontSize={7.8}
            fontWeight={700}
            fill="#0f172a"
          >
            {piece.label.title} — {piece.label.size}
          </text>
          <text
            x={centerBox.x}
            y={centerBox.y + 8}
            textAnchor="middle"
            fontSize={6.3}
            fill="#475569"
          >
            {piece.label.cutQuantity} • {piece.label.allowanceInfo}
          </text>
        </g>
      ) : isCompactPiece ? (
        <g>
          <text
            x={labelPos.x}
            y={labelPos.y + 3}
            fontSize={7.8}
            fontWeight={700}
            fill="#0f172a"
          >
            {piece.label.title} — {piece.label.size}
          </text>
          <text
            x={labelPos.x}
            y={labelPos.y + 13}
            fontSize={6.5}
            fill="#475569"
          >
            {piece.label.cutQuantity} • {piece.label.allowanceInfo} • {piece.label.generatedDate}
          </text>
        </g>
      ) : (
        <g>
          <text
            x={centerBox.x}
            y={centerBox.y - 14}
            textAnchor="middle"
            fontSize={12.5}
            fontWeight={700}
            fill="#0f172a"
          >
            {piece.label.title}
          </text>
          <text
            x={centerBox.x}
            y={centerBox.y}
            textAnchor="middle"
            fontSize={9}
            fontWeight={600}
            fill="#334155"
          >
            Размер: {piece.label.size} • {piece.label.cutQuantity}
          </text>
          <text
            x={centerBox.x}
            y={centerBox.y + 12}
            textAnchor="middle"
            fontSize={8.2}
            fill="#475569"
          >
            {piece.label.allowanceInfo}
          </text>
          <text
            x={centerBox.x}
            y={centerBox.y + 23}
            textAnchor="middle"
            fontSize={7.8}
            fill="#64748b"
          >
            Габарит: {piece.boundingBox.width.toFixed(1)} ×{' '}
            {piece.boundingBox.height.toFixed(1)} мм • {piece.label.generatedDate}
          </text>
        </g>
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
          x1={piece.origin.x}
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

export function PatternViewport({
  bundle,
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
}: PatternViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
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

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originTx: number;
    originTy: number;
  } | null>(null);

  const truingInspection = useMemo(
    () => (truingMode ? buildSeamTruingInspection(bundle) : null),
    [truingMode, bundle],
  );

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
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originTx: transform.tx,
      originTy: transform.ty,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    setTransform((prev) => ({
      ...prev,
      tx: drag.originTx + dx,
      ty: drag.originTy + dy,
    }));
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragStateRef.current?.pointerId === e.pointerId) {
      dragStateRef.current = null;
      if ((e.currentTarget as SVGSVGElement).hasPointerCapture(e.pointerId)) {
        (e.currentTarget as SVGSVGElement).releasePointerCapture(e.pointerId);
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
        </div>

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
        className="h-full w-full cursor-grab active:cursor-grabbing"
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
                // Находим соответствующую деталь в снимке «Призрака» и поворачиваем под текущий угол детали
                const rawGhostPiece =
                  ghostSnapshot && showGhostLayer
                    ? ghostSnapshot.bundle.pieces.find((gp) => gp.id === piece.id)
                    : undefined;
                const alignedGhostPiece = rawGhostPiece
                  ? rotatePatternPiece(rawGhostPiece, piece.rotationDeg ?? 0)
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
                        />
                        <path
                          d={contourToSvgPath(piece.seamContour, piece.origin)}
                          fill="none"
                          stroke="#2563eb"
                          strokeWidth={invStroke(1.15, 0.3)}
                          strokeDasharray="5 3.5"
                          strokeLinejoin="round"
                        />
                      </>
                    ) : (
                      <path
                        d={contourToSvgPath(piece.seamContour, piece.origin)}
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

                    {/* 5. Отладка контрольных точек Безье */}
                    {layers.showBezierDebug &&
                      piece.seamContour.segments.map((seg, idx) => {
                        if (seg.kind !== 'cubic') return null;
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
                          1.9,
                          3.3 / Math.max(0.2, transform.scale),
                        );

                        return (
                          <g key={`${piece.id}-bezier-debug-${idx}`}>
                            <line
                              x1={p0.x}
                              y1={p0.y}
                              x2={c1.x}
                              y2={c1.y}
                              stroke="#ea580c"
                              strokeWidth={invStroke(1.2, 0.35)}
                            />
                            <line
                              x1={p3.x}
                              y1={p3.y}
                              x2={c2.x}
                              y2={c2.y}
                              stroke="#ea580c"
                              strokeWidth={invStroke(1.2, 0.35)}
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
                            <circle
                              cx={c1.x}
                              cy={c1.y}
                              r={rCtrl}
                              fill="#ea580c"
                              stroke="#ffffff"
                              strokeWidth={invStroke(0.8, 0.2)}
                            />
                            <circle
                              cx={c2.x}
                              cy={c2.y}
                              r={rCtrl}
                              fill="#ea580c"
                              stroke="#ffffff"
                              strokeWidth={invStroke(0.8, 0.2)}
                            />
                          </g>
                        );
                      })}
                  </g>
                );
              })}
            </>
          )}
        </g>
      </svg>
    </div>
  );
}
