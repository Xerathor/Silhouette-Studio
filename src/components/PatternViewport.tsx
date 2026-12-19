import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Contour,
  PackedCanvas,
  PatternPiece,
  Point,
  TileGrid,
} from '../core/types';
import { clamp } from '../core/geometry/math';
import type { ViewportLayers } from './Sidebar';

export interface PatternViewportProps {
  canvas: PackedCanvas;
  tileGrid: TileGrid;
  layers: ViewportLayers;
  onToggleLayer: (key: keyof ViewportLayers) => void;
}

interface ViewTransform {
  scale: number;
  tx: number;
  ty: number;
}

const MIN_SCALE = 0.15;
const MAX_SCALE = 8.0;

function contourToSvgPath(contour: Contour, origin: Point): string {
  if (contour.segments.length === 0) return '';
  const parts: string[] = [];
  const first = contour.segments[0].p0;
  parts.push(`M ${(origin.x + first.x).toFixed(2)} ${(origin.y + first.y).toFixed(2)}`);

  for (const seg of contour.segments) {
    if (seg.kind === 'line') {
      parts.push(`L ${(origin.x + seg.p1.x).toFixed(2)} ${(origin.y + seg.p1.y).toFixed(2)}`);
    } else {
      parts.push(
        `C ${(origin.x + seg.c1.x).toFixed(2)} ${(origin.y + seg.c1.y).toFixed(2)}, ` +
          `${(origin.x + seg.c2.x).toFixed(2)} ${(origin.y + seg.c2.y).toFixed(2)}, ` +
          `${(origin.x + seg.p3.x).toFixed(2)} ${(origin.y + seg.p3.y).toFixed(2)}`,
      );
    }
  }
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

  const isCompactPiece = piece.boundingBox.height <= 65;
  const arrowSizeMm = isCompactPiece ? 3.5 : 6.0;

  // Маркировка сгиба (двойная стрелка к ребру fold + вертикальная подпись)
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
      y: (topInner.y + botInner.y) / 2,
    };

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
          transform={`rotate(-90 ${textCenter.x.toFixed(2)} ${textCenter.y.toFixed(2)})`}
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

  return (
    <g className="select-none">
      {/* Надсечки (5 мм перпендикулярно линии припуска/шва) */}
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

      {/* Долевая нить со стрелками на обоих концах */}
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
      {isCompactPiece ? (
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
            x={labelPos.x}
            y={labelPos.y}
            fontSize={12.5}
            fontWeight={700}
            fill="#0f172a"
          >
            {piece.label.title}
          </text>
          <text
            x={labelPos.x}
            y={labelPos.y + 14}
            fontSize={9}
            fontWeight={600}
            fill="#334155"
          >
            Размер: {piece.label.size} • {piece.label.cutQuantity}
          </text>
          <text
            x={labelPos.x}
            y={labelPos.y + 26}
            fontSize={8.2}
            fill="#475569"
          >
            {piece.label.allowanceInfo}
          </text>
          <text
            x={labelPos.x}
            y={labelPos.y + 37}
            fontSize={7.8}
            fill="#64748b"
          >
            Габарит детали: {piece.boundingBox.width.toFixed(1)} ×{' '}
            {piece.boundingBox.height.toFixed(1)} мм • Дата: {piece.label.generatedDate}
          </text>
        </g>
      )}
    </g>
  );
}

export function PatternViewport({
  canvas,
  tileGrid,
  layers,
  onToggleLayer,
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

  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originTx: number;
    originTy: number;
  } | null>(null);

  const worldExtent = useMemo(() => {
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
  }, [canvas.widthMm, canvas.heightMm, tileGrid]);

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

  // Отслеживаем размер контейнера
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

  // Первичное вписывание чертежа в экран
  useEffect(() => {
    if (!hasInitializedFit && containerSize.w > 40 && containerSize.h > 40) {
      fitToViewport();
      setHasInitializedFit(true);
    }
  }, [hasInitializedFit, containerSize.w, containerSize.h, fitToViewport]);

  // Плавный Zoom колесом мыши вокруг позиции курсора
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

  // Адаптивная толщина линий в мировых миллиметрах, читаемая на любом масштабе
  const invStroke = (targetPx: number, minMm: number) =>
    Math.max(minMm, targetPx / Math.max(0.1, transform.scale));

  const zoomPercent = Math.round((transform.scale / Math.max(0.05, fitScaleBaseline)) * 100);
  const totalPages = tileGrid.printableTiles.length + 1;

  return (
    <div
      ref={containerRef}
      className="relative flex-1 overflow-hidden bg-slate-100 select-none"
    >
      {/* Плавающая панель слоев (правый верхний угол) */}
      <div className="absolute top-3 right-3 z-10 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white/95 px-3.5 py-2 text-xs shadow-sm backdrop-blur-xs">
        <span className="font-semibold text-slate-500">Слои:</span>
        <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
          <input
            type="checkbox"
            checked={layers.showA4Grid}
            onChange={() => onToggleLayer('showA4Grid')}
          />
          <span>Сетка листов A4</span>
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
          <input
            type="checkbox"
            checked={layers.showSeamAllowance}
            onChange={() => onToggleLayer('showSeamAllowance')}
          />
          <span>Припуски на швы</span>
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
          <input
            type="checkbox"
            checked={layers.showBezierDebug}
            onChange={() => onToggleLayer('showBezierDebug')}
          />
          <span>Отладка Безье</span>
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
          <input
            type="checkbox"
            checked={layers.showAnnotations}
            onChange={() => onToggleLayer('showAnnotations')}
          />
          <span>Размеры и надсечки</span>
        </label>
      </div>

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
          {/* Инженерная штриховка для пустых (пропускаемых) листов A4 */}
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
                  fill={tile.isEmpty ? '#94a3b8' : '#94a3b8'}
                >
                  {tile.isEmpty
                    ? 'пусто (не печатается)'
                    : `стр. ${tile.printPageNumber} из ${totalPages}`}
                </text>
              </g>
            ))}

          {/* 2. Слой деталей лекал */}
          {canvas.pieces.map((piece) => (
            <g key={piece.id}>
              {layers.showSeamAllowance ? (
                <>
                  {/* Внешняя линия реза с припусками (сплошная 0.5 мм) */}
                  <path
                    d={contourToSvgPath(piece.cutContour, piece.origin)}
                    fill="rgba(37, 99, 235, 0.055)"
                    stroke="#0f172a"
                    strokeWidth={invStroke(1.75, 0.5)}
                    strokeLinejoin="round"
                  />
                  {/* Внутренняя линия стачивания (тонкий пунктир 0.3 мм) */}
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
                /* Без припусков — сплошная линия стачивания */
                <path
                  d={contourToSvgPath(piece.seamContour, piece.origin)}
                  fill="rgba(37, 99, 235, 0.055)"
                  stroke="#0f172a"
                  strokeWidth={invStroke(1.75, 0.5)}
                  strokeLinejoin="round"
                />
              )}

              {/* 3. Технические обозначения (надсечки, долевая, сгиб, бирка) */}
              {layers.showAnnotations &&
                renderPieceAnnotations(piece, layers.showSeamAllowance, invStroke)}

              {/* 4. Слой отладки контрольных точек и рычагов кривых Безье */}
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
                  const rAnchor = Math.max(2.2, 4.0 / Math.max(0.2, transform.scale));
                  const rCtrl = Math.max(1.9, 3.3 / Math.max(0.2, transform.scale));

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
          ))}
        </g>
      </svg>
    </div>
  );
}
