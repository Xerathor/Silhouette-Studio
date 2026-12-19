import { PRINT_DEFAULT } from '../../data/presets';
import { buildTileGrid } from '../pdf/tiler';
import type { BoundingBox, PackedCanvas, PatternPiece, PrintOptions } from '../types';

export interface PackPiecesOptions {
  /** Минимальный зазор между bounding boxes деталей (по ТЗ >= 20 мм, по умолчанию 24 мм). */
  gapMm?: number;
  /** Отступ от верхнего/левого края холста (мм). */
  outerPaddingMm?: number;
  /** Настройки печати для оптимизации под минимальное число непустых листов A4. */
  printOptions?: PrintOptions;
}

interface PlacedRect {
  pieceIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

function getEffectiveLocalBox(piece: PatternPiece, includeSeamAllowance: boolean): BoundingBox {
  if (!includeSeamAllowance) {
    return piece.boundingBox;
  }
  const minX = Math.min(piece.boundingBox.minX, piece.cutBoundingBox.minX);
  const minY = Math.min(piece.boundingBox.minY, piece.cutBoundingBox.minY);
  const maxX = Math.max(piece.boundingBox.maxX, piece.cutBoundingBox.maxX);
  const maxY = Math.max(piece.boundingBox.maxY, piece.cutBoundingBox.maxY);
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

function rectsOverlapWithGap(a: PlacedRect, b: PlacedRect, gapMm: number): boolean {
  return (
    a.x < b.x + b.width + gapMm - 1e-6 &&
    a.x + a.width + gapMm > b.x + 1e-6 &&
    a.y < b.y + b.height + gapMm - 1e-6 &&
    a.y + a.height + gapMm > b.y + 1e-6
  );
}

/**
 * Раскладывает прямоугольники в полосу фиксированной ширины `stripWidthMm` методом Bottom-Left
 * по кандидатным точкам (гарантируя зазор >= `gapMm` между всеми парами деталей).
 */
function packBottomLeftInStrip(
  items: Array<{ pieceIndex: number; width: number; height: number }>,
  stripWidthMm: number,
  gapMm: number,
  outerPaddingMm: number,
): { placements: PlacedRect[]; canvasWidthMm: number; canvasHeightMm: number } {
  const placements: PlacedRect[] = [];
  const candidateXs = new Set<number>([outerPaddingMm]);
  const candidateYs = new Set<number>([outerPaddingMm]);

  for (const item of items) {
    let bestPos: { x: number; y: number } | null = null;
    const sortedYs = Array.from(candidateYs).sort((a, b) => a - b);
    const sortedXs = Array.from(candidateXs).sort((a, b) => a - b);

    for (const cy of sortedYs) {
      for (const cx of sortedXs) {
        if (
          placements.length > 0 &&
          cx + item.width + outerPaddingMm > stripWidthMm + 1e-6
        ) {
          continue;
        }

        const trial: PlacedRect = {
          pieceIndex: item.pieceIndex,
          x: cx,
          y: cy,
          width: item.width,
          height: item.height,
        };

        const collides = placements.some((placed) =>
          rectsOverlapWithGap(trial, placed, gapMm),
        );
        if (!collides) {
          if (
            !bestPos ||
            cy < bestPos.y - 1e-6 ||
            (Math.abs(cy - bestPos.y) <= 1e-6 && cx < bestPos.x)
          ) {
            bestPos = { x: cx, y: cy };
          }
        }
      }
      if (bestPos && Math.abs(bestPos.y - cy) <= 1e-6) {
        break;
      }
    }

    if (!bestPos) {
      // Если полоса слишком узка для детали, ставим на новую полку снизу
      const maxBottom = placements.reduce(
        (acc, p) => Math.max(acc, p.y + p.height),
        outerPaddingMm - gapMm,
      );
      bestPos = { x: outerPaddingMm, y: maxBottom + gapMm };
    }

    const placed: PlacedRect = {
      pieceIndex: item.pieceIndex,
      x: bestPos.x,
      y: bestPos.y,
      width: item.width,
      height: item.height,
    };
    placements.push(placed);
    candidateXs.add(placed.x + placed.width + gapMm);
    candidateYs.add(placed.y + placed.height + gapMm);
  }

  let maxRight = outerPaddingMm;
  let maxBottom = outerPaddingMm;
  for (const p of placements) {
    if (p.x + p.width > maxRight) maxRight = p.x + p.width;
    if (p.y + p.height > maxBottom) maxBottom = p.y + p.height;
  }

  return {
    placements,
    canvasWidthMm: maxRight + outerPaddingMm,
    canvasHeightMm: maxBottom + outerPaddingMm,
  };
}

/**
 * Размещает все детали лекал на общем 2D-холсте без наложений (с минимальным зазором >= 20 мм),
 * выбирая ширину полосы, минимизирующую количество печатных листов A4.
 */
export function packPatternPieces(
  pieces: PatternPiece[],
  options: PackPiecesOptions = {},
): PackedCanvas {
  const gapMm = Math.max(20, options.gapMm ?? 24);
  const outerPaddingMm = Math.max(5, options.outerPaddingMm ?? 12);
  const printOptions = options.printOptions ?? PRINT_DEFAULT;

  if (pieces.length === 0) {
    return {
      widthMm: 2 * outerPaddingMm,
      heightMm: 2 * outerPaddingMm,
      gapMm,
      pieces: [],
    };
  }

  const localBoxes = pieces.map((piece) =>
    getEffectiveLocalBox(piece, printOptions.includeSeamAllowance),
  );

  // Сортируем детали по убыванию высоты (затем ширины) для плотной полочной/колоночной укладки
  const sortedItems = pieces
    .map((_, idx) => ({
      pieceIndex: idx,
      width: localBoxes[idx].width,
      height: localBoxes[idx].height,
    }))
    .sort((a, b) => b.height - a.height || b.width - a.width);

  const widestItem = Math.max(...sortedItems.map((i) => i.width));
  const sumWidths =
    sortedItems.reduce((acc, i) => acc + i.width, 0) +
    gapMm * Math.max(0, sortedItems.length - 1) +
    2 * outerPaddingMm;

  const tileW = Math.max(100, printOptions.paperWidthMm - 2 * printOptions.marginMm);
  const candidateStripWidths = new Set<number>([
    widestItem + 2 * outerPaddingMm,
    sumWidths,
  ]);
  for (let cols = 2; cols <= 9; cols += 1) {
    const w = cols * tileW;
    if (w >= widestItem + 2 * outerPaddingMm) {
      candidateStripWidths.add(w);
    }
  }

  let bestCanvas: PackedCanvas | null = null;
  let bestScore = Infinity;

  for (const stripW of candidateStripWidths) {
    const layout = packBottomLeftInStrip(sortedItems, stripW, gapMm, outerPaddingMm);

    const placedPieces: PatternPiece[] = pieces.map((piece) => ({ ...piece }));
    for (const pl of layout.placements) {
      const box = localBoxes[pl.pieceIndex];
      // Сдвигаем origin так, чтобы левый верхний угол локального boundingBox совпал с (pl.x, pl.y)
      placedPieces[pl.pieceIndex] = {
        ...pieces[pl.pieceIndex],
        origin: {
          x: pl.x - box.minX,
          y: pl.y - box.minY,
        },
      };
    }

    const candidateCanvas: PackedCanvas = {
      widthMm: layout.canvasWidthMm,
      heightMm: layout.canvasHeightMm,
      gapMm,
      pieces: placedPieces,
    };

    const grid = buildTileGrid(candidateCanvas, printOptions);
    // Главный критерий: минимум непустых листов A4; вторичный — компактность и близкий к 4:3 формат холста
    const aspectPenalty =
      Math.abs(
        Math.log(
          Math.max(1, candidateCanvas.widthMm) / Math.max(1, candidateCanvas.heightMm * 1.3),
        ),
      ) * 0.25;
    const areaPenalty = (candidateCanvas.widthMm * candidateCanvas.heightMm) * 1e-7;
    const score = grid.printableTiles.length + aspectPenalty + areaPenalty;

    if (score < bestScore) {
      bestScore = score;
      bestCanvas = candidateCanvas;
    }
  }

  return bestCanvas!;
}
