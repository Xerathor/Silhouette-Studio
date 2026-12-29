import { FillRule, intersectD, type PathD } from 'clipper2-ts';
import { PRINT_DEFAULT } from '../../data/presets';
import { sampleContourVertices } from '../geometry/bezier';
import { rotatePatternPiece } from '../geometry/transform';
import { buildTileGrid } from '../pdf/tiler';
import type {
  BoundingBox,
  PackedCanvas,
  PatternPiece,
  Point,
  PrintOptions,
  RotationDeg,
} from '../types';

export interface PackPiecesOptions {
  /** Минимальный зазор между bounding boxes деталей в базовом режиме (по ТЗ >= 20 мм, по умолчанию 24 мм). */
  gapMm?: number;
  /** Отступ от верхнего/левого края холста (мм). */
  outerPaddingMm?: number;
  /** Настройки печати для оптимизации под минимальное число непустых листов A4. */
  printOptions?: PrintOptions;
  /** Принудительное включение плотной полигональной раскладки Auto-Nesting (с поворотом деталей). */
  autoNest?: boolean;
  /** Минимальный истинный зазор между полигонами реза в режиме Auto-Nesting (по умолчанию 12 мм). */
  nestGapMm?: number;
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

// ============================================================================
// Полигональный Auto-Nesting (Этап 7 v1.3): битовая растеризация контуров + повороты
// ============================================================================

const NEST_CELL_MM = 8;

interface RasterPieceVariant {
  piece: PatternPiece;
  box: BoundingBox;
  cols: number;
  rows: number;
  /** Массив непустых строк полигона: для каждой строки список занятых ячеек X [0..cols-1] */
  rowSpans: Array<{ ry: number; minC: number; maxC: number; cells: number[] }>;
  /** Опорные граничные точки полигона (в ячейках) для мгновенного подсчета задетых листов A4 */
  probeCells: Array<{ cx: number; cy: number }>;
}

function pointInPolygon(px: number, py: number, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function rasterizePieceVariant(
  piece: PatternPiece,
  includeSeamAllowance: boolean,
): RasterPieceVariant {
  const box = getEffectiveLocalBox(piece, includeSeamAllowance);
  const contour = includeSeamAllowance ? piece.cutContour : piece.seamContour;
  const poly = sampleContourVertices(contour, 3.0).map((pt) => ({
    x: pt.x - box.minX,
    y: pt.y - box.minY,
  }));

  const cols = Math.max(1, Math.ceil(box.width / NEST_CELL_MM));
  const rows = Math.max(1, Math.ceil(box.height / NEST_CELL_MM));
  const grid = new Uint8Array(rows * cols);

  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / 2.0));
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      const cx = Math.min(cols - 1, Math.max(0, Math.floor(x / NEST_CELL_MM)));
      const cy = Math.min(rows - 1, Math.max(0, Math.floor(y / NEST_CELL_MM)));
      grid[cy * cols + cx] = 1;
    }
  }

  for (let ry = 0; ry < rows; ry += 1) {
    const py = (ry + 0.5) * NEST_CELL_MM;
    for (let cx = 0; cx < cols; cx += 1) {
      if (grid[ry * cols + cx]) continue;
      const px = (cx + 0.5) * NEST_CELL_MM;
      if (pointInPolygon(px, py, poly)) {
        grid[ry * cols + cx] = 1;
      }
    }
  }

  const rowSpans: RasterPieceVariant['rowSpans'] = [];
  const probeCells: Array<{ cx: number; cy: number }> = [];
  for (let ry = 0; ry < rows; ry += 1) {
    const cells: number[] = [];
    for (let cx = 0; cx < cols; cx += 1) {
      if (grid[ry * cols + cx]) cells.push(cx);
    }
    if (cells.length > 0) {
      rowSpans.push({
        ry,
        minC: cells[0],
        maxC: cells[cells.length - 1],
        cells,
      });
      if (ry === 0 || ry === rows - 1 || ry % 3 === 0) {
        probeCells.push({ cx: cells[0], cy: ry });
        if (cells[cells.length - 1] !== cells[0]) {
          probeCells.push({ cx: cells[cells.length - 1], cy: ry });
        }
        const mid = cells[cells.length >> 1];
        if (mid !== cells[0] && mid !== cells[cells.length - 1]) {
          probeCells.push({ cx: mid, cy: ry });
        }
      }
    }
  }

  return {
    piece,
    box,
    cols,
    rows,
    rowSpans,
    probeCells,
  };
}

function popcount32(n: number): number {
  let x = n >>> 0;
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function packVariantsTileAware(
  orderedVariants: RasterPieceVariant[],
  maxCols: number,
  maxRows: number,
  gapRadiusCells: number,
  tileColsCount: number,
  stepXMm: number,
  stepYMm: number,
): {
  placedPieces: PatternPiece[];
  widthMm: number;
  heightMm: number;
  occupiedTilesEst: number;
} | null {
  const forbidden = new Uint8Array(maxRows * maxCols);

  const offsets: Array<{ dx: number; dy: number }> = [];
  for (let dy = -gapRadiusCells; dy <= gapRadiusCells; dy += 1) {
    for (let dx = -gapRadiusCells; dx <= gapRadiusCells; dx += 1) {
      if (dx * dx + dy * dy <= gapRadiusCells * gapRadiusCells) {
        offsets.push({ dx, dy });
      }
    }
  }

  const placedPieces: PatternPiece[] = [];
  let actualMaxX = 0;
  let actualMaxY = 0;
  const insetMm = 1;
  // Битовая маска занятых тайлов A4 (до 32 тайлов в сетке)
  let activeTileMask = 0;

  const canPlaceAt = (gx: number, gy: number, variant: RasterPieceVariant): boolean => {
    for (let s = 0; s < variant.rowSpans.length; s += 1) {
      const span = variant.rowSpans[s];
      const rowBase = (gy + span.ry) * maxCols + gx;
      if (forbidden[rowBase + span.minC] || forbidden[rowBase + span.maxC]) {
        return false;
      }
      for (let k = 0; k < span.cells.length; k += 1) {
        if (forbidden[rowBase + span.cells[k]]) {
          return false;
        }
      }
    }
    return true;
  };

  const computeTileMaskAt = (
    gx: number,
    gy: number,
    variant: RasterPieceVariant,
  ): number => {
    let mask = 0;
    for (let i = 0; i < variant.probeCells.length; i += 1) {
      const pc = variant.probeCells[i];
      const xMm = insetMm + (gx + pc.cx + 0.5) * NEST_CELL_MM;
      const yMm = insetMm + (gy + pc.cy + 0.5) * NEST_CELL_MM;
      const tc = Math.min(tileColsCount - 1, Math.max(0, Math.floor(xMm / stepXMm)));
      const tr = Math.max(0, Math.floor(yMm / stepYMm));
      const bit = tr * tileColsCount + tc;
      if (bit < 31) {
        mask |= 1 << bit;
      }
    }
    return mask;
  };

  for (let pIdx = 0; pIdx < orderedVariants.length; pIdx += 1) {
    const variant = orderedVariants[pIdx];
    if (variant.cols > maxCols || variant.rows > maxRows) {
      return null;
    }

    const maxStartCol = maxCols - variant.cols;
    const maxStartRow = maxRows - variant.rows;
    let chosenCol = -1;
    let chosenRow = -1;
    let bestCombinedTiles = Infinity;
    let bestTieBreak = Infinity;

    // Первую (крупнейшую) деталь ставим в (0, 0), остальные — в позицию, открывающую МИНИМУМ новых листов A4!
    if (pIdx === 0) {
      if (!canPlaceAt(0, 0, variant)) return null;
      chosenCol = 0;
      chosenRow = 0;
    } else {
      const isCompactGrid = maxCols * maxRows <= 6500;
      const stepScan = isCompactGrid ? 1 : 3; // точный шаг 8 мм на компактных детских сетках, 24 мм на крупных взрослых
      const candXs: number[] = [0];
      for (let gx = stepScan; gx <= maxStartCol; gx += stepScan) candXs.push(gx);
      for (let tc = 1; tc < tileColsCount; tc += 1) {
        const boundaryCol = Math.ceil((tc * stepXMm) / NEST_CELL_MM);
        if (boundaryCol <= maxStartCol) candXs.push(boundaryCol);
      }

      const candYs: number[] = [0];
      for (let gy = stepScan; gy <= maxStartRow; gy += stepScan) candYs.push(gy);
      for (let tr = 1; tr <= 6; tr += 1) {
        const boundaryRow = Math.ceil((tr * stepYMm) / NEST_CELL_MM);
        if (boundaryRow <= maxStartRow) candYs.push(boundaryRow);
      }

      for (let yi = 0; yi < candYs.length; yi += 1) {
        const gy = candYs[yi];
        for (let xi = 0; xi < candXs.length; xi += 1) {
          const gx = candXs[xi];
          if (!canPlaceAt(gx, gy, variant)) continue;

          const pMask = computeTileMaskAt(gx, gy, variant);
          const combinedCount = popcount32(activeTileMask | pMask);
          const tie = gy * 2 + gx;

          if (
            combinedCount < bestCombinedTiles ||
            (combinedCount === bestCombinedTiles && tie < bestTieBreak)
          ) {
            bestCombinedTiles = combinedCount;
            bestTieBreak = tie;
            chosenCol = gx;
            chosenRow = gy;
          }
        }
      }
    }

    if (chosenRow < 0 || chosenCol < 0) return null;

    activeTileMask |= computeTileMaskAt(chosenCol, chosenRow, variant);

    for (const span of variant.rowSpans) {
      const baseY = chosenRow + span.ry;
      for (const c of span.cells) {
        const baseX = chosenCol + c;
        for (let o = 0; o < offsets.length; o += 1) {
          const nx = baseX + offsets[o].dx;
          const ny = baseY + offsets[o].dy;
          if (nx >= 0 && nx < maxCols && ny >= 0 && ny < maxRows) {
            forbidden[ny * maxCols + nx] = 1;
          }
        }
      }
    }

    const worldMinX = insetMm + chosenCol * NEST_CELL_MM;
    const worldMinY = insetMm + chosenRow * NEST_CELL_MM;
    placedPieces.push({
      ...variant.piece,
      origin: {
        x: worldMinX - variant.box.minX,
        y: worldMinY - variant.box.minY,
      },
    });

    const pieceMaxX = worldMinX + variant.box.width;
    const pieceMaxY = worldMinY + variant.box.height;
    if (pieceMaxX > actualMaxX) actualMaxX = pieceMaxX;
    if (pieceMaxY > actualMaxY) actualMaxY = pieceMaxY;
  }

  return {
    placedPieces,
    widthMm: actualMaxX,
    heightMm: actualMaxY,
    occupiedTilesEst: popcount32(activeTileMask),
  };
}

/**
 * Специализированная вертикальная укладка «валетом» (Front 0° + Back 180° или наоборот)
 * с шагом профиля 2 мм: широкие бедра одной детали ложатся напротив узкого плеча/проймы другой,
 * за счет чего обе крупные детали стана помещаются в 4 колонки A4 (760 мм) вместо 5 колонок!
 */
function buildValetCandidates(
  pieces: PatternPiece[],
  printOptions: PrintOptions,
  clearanceMm: number,
): Array<{
  placedPieces: PatternPiece[];
  widthMm: number;
  heightMm: number;
  estTiles: number;
}> {
  const frontOrig = pieces.find((p) => p.id === 'front');
  const backOrig = pieces.find((p) => p.id === 'back');
  const sleeveOrig = pieces.find((p) => p.id === 'sleeve');
  const neckOrig = pieces.find((p) => p.id === 'neckband');
  if (!frontOrig || !backOrig || !sleeveOrig || !neckOrig) return [];

  const includeSA = printOptions.includeSeamAllowance;
  const tileW = Math.max(100, printOptions.paperWidthMm - 2 * printOptions.marginMm);
  const tileH = Math.max(100, printOptions.paperHeightMm - 2 * printOptions.marginMm);
  const stepX = Math.max(60, tileW - Math.max(0, printOptions.overlapMm));
  const stepY = Math.max(60, tileH - Math.max(0, printOptions.overlapMm));
  const fourColMaxW = tileW + 3 * stepX - 1; // 759 мм для стандартного A4 с полем 10 мм

  const SLICE_MM = 2;

  const buildHorizProfile = (piece: PatternPiece) => {
    const box = getEffectiveLocalBox(piece, includeSA);
    const contour = includeSA ? piece.cutContour : piece.seamContour;
    const poly = sampleContourVertices(contour, 1.5).map((pt) => ({
      x: pt.x - box.minX,
      y: pt.y - box.minY,
    }));
    const nSlices = Math.ceil(box.height / SLICE_MM) + 1;
    const minXs = new Float64Array(nSlices).fill(Infinity);
    const maxXs = new Float64Array(nSlices).fill(-Infinity);

    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 1.0));
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t;
        const idx = Math.min(nSlices - 1, Math.max(0, Math.floor(y / SLICE_MM)));
        if (x < minXs[idx]) minXs[idx] = x;
        if (x > maxXs[idx]) maxXs[idx] = x;
      }
    }
    return { piece, box, poly, nSlices, minXs, maxXs };
  };

  // Два варианта «валета»:
  // A) Справа Back 180° (сгиб справа) при y=1, слева Front 0° (сгиб слева) со ступенчатым сдвигом y
  // B) Справа Front 180° (сгиб справа) при y=1, слева Back 0° (сгиб слева) со ступенчатым сдвигом y
  const pairs: Array<{ left: PatternPiece; right: PatternPiece }> = [
    { left: rotatePatternPiece(frontOrig, 0), right: rotatePatternPiece(backOrig, 180) },
    { left: rotatePatternPiece(backOrig, 0), right: rotatePatternPiece(frontOrig, 180) },
  ];

  const results: Array<{
    placedPieces: PatternPiece[];
    widthMm: number;
    heightMm: number;
    estTiles: number;
  }> = [];

  const VCELL = 4;
  const rasterFine = (p: PatternPiece) => {
    const box = getEffectiveLocalBox(p, includeSA);
    const contour = includeSA ? p.cutContour : p.seamContour;
    const poly = sampleContourVertices(contour, 2.5).map((pt) => ({
      x: pt.x - box.minX,
      y: pt.y - box.minY,
    }));
    const cols = Math.max(1, Math.ceil(box.width / VCELL));
    const rows = Math.max(1, Math.ceil(box.height / VCELL));
    const g = new Uint8Array(rows * cols);
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const st = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2.0));
      for (let s = 0; s <= st; s += 1) {
        const t = s / st;
        const cx = Math.min(cols - 1, Math.max(0, Math.floor((a.x + (b.x - a.x) * t) / VCELL)));
        const cy = Math.min(rows - 1, Math.max(0, Math.floor((a.y + (b.y - a.y) * t) / VCELL)));
        g[cy * cols + cx] = 1;
      }
    }
    for (let ry = 0; ry < rows; ry += 1) {
      const py = (ry + 0.5) * VCELL;
      for (let cx = 0; cx < cols; cx += 1) {
        if (!g[ry * cols + cx] && pointInPolygon((cx + 0.5) * VCELL, py, poly)) {
          g[ry * cols + cx] = 1;
        }
      }
    }
    const rowSpans: RasterPieceVariant['rowSpans'] = [];
    const probeCells: Array<{ cx: number; cy: number }> = [];
    for (let ry = 0; ry < rows; ry += 1) {
      const cells: number[] = [];
      for (let cx = 0; cx < cols; cx += 1) if (g[ry * cols + cx]) cells.push(cx);
      if (cells.length > 0) {
        rowSpans.push({ ry, minC: cells[0], maxC: cells[cells.length - 1], cells });
        if (ry === 0 || ry === rows - 1 || ry % 5 === 0) {
          probeCells.push({ cx: cells[0], cy: ry }, { cx: cells[cells.length - 1], cy: ry });
        }
      }
    }
    return { piece: p, box, cols, rows, rowSpans, probeCells };
  };

  const fineSleeves = ([0, 90, 270] as const).map((r) =>
    rasterFine(rotatePatternPiece(sleeveOrig, r)),
  );
  const fineNecks = ([0, 90] as const).map((r) =>
    rasterFine(rotatePatternPiece(neckOrig, r)),
  );
  const extraSmallRasters = pieces
    .filter(
      (p) =>
        p.id !== 'front' &&
        p.id !== 'back' &&
        p.id !== 'sleeve' &&
        p.id !== 'neckband',
    )
    .map((p) => rasterFine(p));
  const needsSixRows =
    extraSmallRasters.length > 0 || sleeveOrig.boundingBox.height >= 390;

  for (const pair of pairs) {
    const leftProf = buildHorizProfile(pair.left);
    const rightProf = buildHorizProfile(pair.right);
    const leftFine = rasterFine(pair.left);
    const rightFine = rasterFine(pair.right);

    for (const staggerLeftMm of [0, 75]) {
      const leftY = 0.2 + staggerLeftMm;
      const rightY = 0.2;
      const padSlices = Math.ceil(clearanceMm / SLICE_MM);

      // Находим минимальный X для правой детали так, чтобы на каждом горизонтальном срезе зазор был >= clearanceMm
      let requiredRightX = 1;
      for (let rs = 0; rs < rightProf.nSlices; rs += 1) {
        if (rightProf.minXs[rs] > rightProf.maxXs[rs]) continue;
        const worldY = rightY + rs * SLICE_MM;
        const lsCenter = Math.floor((worldY - leftY) / SLICE_MM);

        for (let ds = -padSlices; ds <= padSlices; ds += 1) {
          const ls = lsCenter + ds;
          if (ls < 0 || ls >= leftProf.nSlices) continue;
          if (leftProf.minXs[ls] > leftProf.maxXs[ls]) continue;

          const minAllowedRightOriginX =
            1 + leftProf.maxXs[ls] + clearanceMm - rightProf.minXs[rs];
          if (minAllowedRightOriginX > requiredRightX) {
            requiredRightX = minAllowedRightOriginX;
          }
        }
      }

      const pairWidthMm = Math.max(
        1 + leftProf.box.width,
        requiredRightX + rightProf.box.width,
      );
      if (pairWidthMm > fourColMaxW) continue;

      // Прижимаем правую деталь сгибом к правому краю 4-й колонки (освобождая максимум места в центре под рукав/бейку)
      const rightX = Math.max(requiredRightX, fourColMaxW - rightProf.box.width);
      const leftPlaced: PatternPiece = {
        ...leftProf.piece,
        origin: { x: 1 - leftProf.box.minX, y: leftY - leftProf.box.minY },
      };
      const rightPlaced: PatternPiece = {
        ...rightProf.piece,
        origin: { x: rightX - rightProf.box.minX, y: rightY - rightProf.box.minY },
      };

      const maxW = fourColMaxW;
      const maxH = tileH + (needsSixRows ? 5 : 4) * stepY - 1;
      const gridCols = Math.floor(maxW / VCELL);
      const gridRows = Math.floor(maxH / VCELL);
      const forbidden = new Uint8Array(gridRows * gridCols);
      const gapCells = 1; // ~4 мм зазора между линиями реза

      let baseTileMask = 0;
      const markPlacedInGrid = (
        placed: PatternPiece,
        rast: ReturnType<typeof rasterFine>,
      ) => {
        const box = rast.box;
        const col0 = Math.max(0, Math.floor((placed.origin.x + box.minX) / VCELL));
        const row0 = Math.max(0, Math.floor((placed.origin.y + box.minY) / VCELL));

        for (const pc of rast.probeCells) {
          const xMm = (col0 + pc.cx + 0.5) * VCELL;
          const yMm = (row0 + pc.cy + 0.5) * VCELL;
          const tc = Math.min(3, Math.max(0, Math.floor(xMm / stepX)));
          const tr = Math.max(0, Math.floor(yMm / stepY));
          const bit = tr * 4 + tc;
          if (bit < 31) baseTileMask |= 1 << bit;
        }

        for (const span of rast.rowSpans) {
          const by = row0 + span.ry;
          for (const c of span.cells) {
            const bx = col0 + c;
            for (let dy = -gapCells; dy <= gapCells; dy += 1) {
              for (let dx = -gapCells; dx <= gapCells; dx += 1) {
                const nx = bx + dx;
                const ny = by + dy;
                if (nx >= 0 && nx < gridCols && ny >= 0 && ny < gridRows) {
                  forbidden[ny * gridCols + nx] = 1;
                }
              }
            }
          }
        }
      };

      markPlacedInGrid(leftPlaced, leftFine);
      markPlacedInGrid(rightPlaced, rightFine);

      for (const slv of fineSleeves) {
        for (const nck of fineNecks) {
          for (const pairOrder of [
            [slv, nck],
            [nck, slv],
          ]) {
            const localForbidden = forbidden.slice();
            let tileMask = baseTileMask;
            const extras: PatternPiece[] = [];
            let maxX = Math.max(1 + leftProf.box.width, rightX + rightProf.box.width);
            let maxY = Math.max(leftY + leftProf.box.height, rightY + rightProf.box.height);
            let ok = true;

            for (const variant of [...pairOrder, ...extraSmallRasters]) {
              if (variant.cols > gridCols || variant.rows > gridRows) {
                ok = false;
                break;
              }
              const maxC = gridCols - variant.cols;
              const maxR = gridRows - variant.rows;
              let bestC = -1;
              let bestR = -1;
              let bestTiles = Infinity;
              let bestTie = Infinity;

              const startGy = Math.min(maxR, Math.floor(480 / VCELL));
              for (let gy = startGy; gy <= maxR; gy += 3) {
                for (let gx = 0; gx <= maxC; gx += 3) {
                  let hit = false;
                  for (let s = 0; s < variant.rowSpans.length; s += 1) {
                    const sp = variant.rowSpans[s];
                    const rb = (gy + sp.ry) * gridCols + gx;
                    if (localForbidden[rb + sp.minC] || localForbidden[rb + sp.maxC]) {
                      hit = true;
                      break;
                    }
                    for (let k = 0; k < sp.cells.length; k += 1) {
                      if (localForbidden[rb + sp.cells[k]]) {
                        hit = true;
                        break;
                      }
                    }
                    if (hit) break;
                  }
                  if (hit) continue;

                  let pMask = 0;
                  for (let i = 0; i < variant.probeCells.length; i += 1) {
                    const pc = variant.probeCells[i];
                    const xMm = (gx + pc.cx + 0.5) * VCELL;
                    const yMm = (gy + pc.cy + 0.5) * VCELL;
                    const tc = Math.min(3, Math.max(0, Math.floor(xMm / stepX)));
                    const tr = Math.max(0, Math.floor(yMm / stepY));
                    const bit = tr * 4 + tc;
                    if (bit < 31) pMask |= 1 << bit;
                  }
                  const totTiles = popcount32(tileMask | pMask);
                  const tie = gy * 2 + gx;
                  if (totTiles < bestTiles || (totTiles === bestTiles && tie < bestTie)) {
                    bestTiles = totTiles;
                    bestTie = tie;
                    bestC = gx;
                    bestR = gy;
                  }
                }
              }

              if (bestC < 0) {
                ok = false;
                break;
              }

              for (const sp of variant.rowSpans) {
                const by = bestR + sp.ry;
                for (const c of sp.cells) {
                  const bx = bestC + c;
                  for (let dy = -gapCells; dy <= gapCells; dy += 1) {
                    for (let dx = -gapCells; dx <= gapCells; dx += 1) {
                      const nx = bx + dx;
                      const ny = by + dy;
                      if (nx >= 0 && nx < gridCols && ny >= 0 && ny < gridRows) {
                        localForbidden[ny * gridCols + nx] = 1;
                      }
                    }
                  }
                }
              }
              for (const pc of variant.probeCells) {
                const xMm = (bestC + pc.cx + 0.5) * VCELL;
                const yMm = (bestR + pc.cy + 0.5) * VCELL;
                const tc = Math.min(3, Math.max(0, Math.floor(xMm / stepX)));
                const tr = Math.max(0, Math.floor(yMm / stepY));
                const bit = tr * 4 + tc;
                if (bit < 31) tileMask |= 1 << bit;
              }

              const wx = bestC * VCELL;
              const wy = bestR * VCELL;
              extras.push({
                ...variant.piece,
                origin: { x: wx - variant.box.minX, y: wy - variant.box.minY },
              });
              if (wx + variant.box.width > maxX) maxX = wx + variant.box.width;
              if (wy + variant.box.height > maxY) maxY = wy + variant.box.height;
            }

            if (ok) {
              const byId = new Map(
                [leftPlaced, rightPlaced, ...extras].map((p) => [p.id, p]),
              );
              results.push({
                placedPieces: pieces.map((orig) => byId.get(orig.id) ?? orig),
                widthMm: maxX,
                heightMm: maxY,
                estTiles: popcount32(tileMask),
              });
            }
          }
        }
      }
    }
  }

  return results;
}

function hasAnyPolygonOverlap(
  placedPieces: PatternPiece[],
  includeSeamAllowance: boolean,
): boolean {
  const polys: PathD[] = placedPieces.map((p) => {
    const contour = includeSeamAllowance ? p.cutContour : p.seamContour;
    return sampleContourVertices(contour, 1.5).map((pt) => ({
      x: p.origin.x + pt.x,
      y: p.origin.y + pt.y,
    }));
  });
  for (let i = 0; i < polys.length; i += 1) {
    for (let j = i + 1; j < polys.length; j += 1) {
      if (intersectD([polys[i]], [polys[j]], FillRule.NonZero, 3).length > 0) {
        return true;
      }
    }
  }
  return false;
}

function packPatternPiecesAutoNested(
  pieces: PatternPiece[],
  printOptions: PrintOptions,
  nestGapMm: number,
): PackedCanvas {
  const includeSA = printOptions.includeSeamAllowance;
  const maxPieceDimMm = Math.max(
    0,
    ...pieces.map((p) => {
      const b = getEffectiveLocalBox(p, includeSA);
      return Math.max(b.width, b.height);
    }),
  );
  const isCompactBundle = maxPieceDimMm > 0 && maxPieceDimMm <= 420;
  // На компактных детских лекалах (62 см) зазор 1 ячейка (~8 мм), на взрослых — >= 2 ячеек (~12-16 мм)
  const gapRadiusCells = isCompactBundle
    ? 1
    : Math.max(2, Math.ceil(nestGapMm / NEST_CELL_MM));

  const allowedRotationsForPiece = (piece: PatternPiece): RotationDeg[] => {
    if (piece.id === 'front') return [0, 90];
    if (piece.id === 'back') return isCompactBundle ? [0, 90, 180, 270] : [0, 180, 270];
    if (piece.id === 'sleeve') return [0, 90, 270];
    if (piece.id === 'neckband') return [0, 90];
    return [0, 90];
  };

  const variantCache = pieces.map((piece) => {
    const rots = allowedRotationsForPiece(piece);
    const map = new Map<RotationDeg, RasterPieceVariant>();
    for (const rot of rots) {
      const rotated = rotatePatternPiece(piece, rot);
      map.set(rot, rasterizePieceVariant(rotated, includeSA));
    }
    return { rots, map };
  });

  const rotationTuples: RotationDeg[][] = [];
  const buildTuples = (idx: number, current: RotationDeg[]) => {
    if (idx === pieces.length) {
      rotationTuples.push([...current]);
      return;
    }
    const rots =
      pieces.length <= 4
        ? variantCache[idx].rots
        : isCompactBundle && pieces.length <= 6
          ? variantCache[idx].rots.slice(0, 2)
          : idx < 4
            ? variantCache[idx].rots.slice(0, 2)
            : [0 as RotationDeg];
    for (const r of rots) {
      current.push(r);
      buildTuples(idx + 1, current);
      current.pop();
    }
  };
  buildTuples(0, []);

  const tileW = Math.max(100, printOptions.paperWidthMm - 2 * printOptions.marginMm);
  const tileH = Math.max(100, printOptions.paperHeightMm - 2 * printOptions.marginMm);
  const stepX = Math.max(60, tileW - Math.max(0, printOptions.overlapMm));
  const stepY = Math.max(60, tileH - Math.max(0, printOptions.overlapMm));

  const targetGridBoxes: Array<{ cols: number; rows: number }> = isCompactBundle
    ? [
        { cols: 2, rows: 1 },
        { cols: 1, rows: 2 },
        { cols: 2, rows: 2 },
        { cols: 3, rows: 1 },
        { cols: 1, rows: 3 },
        { cols: 3, rows: 2 },
        { cols: 2, rows: 3 },
        { cols: 3, rows: 3 },
        { cols: 4, rows: 3 },
        { cols: 4, rows: 4 },
      ]
    : [
        { cols: 4, rows: 4 },
        { cols: 5, rows: 4 },
        { cols: 4, rows: 5 },
        { cols: 3, rows: 6 },
        { cols: 4, rows: 6 },
        { cols: 5, rows: 5 },
        { cols: 5, rows: 6 },
      ];

  interface RawCandidate {
    placedPieces: PatternPiece[];
    widthMm: number;
    heightMm: number;
    occupiedTilesEst: number;
    area: number;
  }

  const allCandidates: RawCandidate[] = [];

  for (const boxSpec of targetGridBoxes) {
    const maxW = tileW + (boxSpec.cols - 1) * stepX - 1;
    const maxH = tileH + (boxSpec.rows - 1) * stepY - 1;
    const gridCols = Math.floor(maxW / NEST_CELL_MM);
    const gridRows = Math.floor(maxH / NEST_CELL_MM);

    for (const tuple of rotationTuples) {
      const variants = tuple.map((rot, idx) => variantCache[idx].map.get(rot)!);
      if (variants.some((v) => v.cols > gridCols || v.rows > gridRows)) {
        continue;
      }

      const byAreaDesc = [...variants].sort(
        (a, b) => b.box.width * b.box.height - a.box.width * a.box.height,
      );
      const orders: RasterPieceVariant[][] = [byAreaDesc];
      if (byAreaDesc.length >= 4) {
        orders.push([byAreaDesc[0], byAreaDesc[2], byAreaDesc[1], ...byAreaDesc.slice(3)]);
      }

      for (const ord of orders) {
        const res = packVariantsTileAware(
          ord,
          gridCols,
          gridRows,
          gapRadiusCells,
          boxSpec.cols,
          stepX,
          stepY,
        );
        if (!res) continue;

        allCandidates.push({
          placedPieces: pieces.map(
            (orig) => res.placedPieces.find((p) => p.id === orig.id) ?? orig,
          ),
          widthMm: res.widthMm,
          heightMm: res.heightMm,
          occupiedTilesEst: res.occupiedTilesEst,
          area: res.widthMm * res.heightMm,
        });
      }
    }
  }

  const generalFinalists = allCandidates
    .sort((a, b) => a.occupiedTilesEst - b.occupiedTilesEst || a.area - b.area)
    .slice(0, isCompactBundle ? 12 : 5);

  // Добавляем кандидатов специализированной 4-колоночной укладки «валетом» для взрослых комплектов
  const valetRaw = isCompactBundle ? [] : buildValetCandidates(pieces, printOptions, 4);
  const valetSorted = valetRaw
    .sort((a, b) => a.estTiles - b.estTiles || a.widthMm * a.heightMm - b.widthMm * b.heightMm)
    .slice(0, 8)
    .map((v) => ({
      ...v,
      occupiedTilesEst: v.estTiles,
      area: v.widthMm * v.heightMm,
    }));

  const finalists = [...valetSorted, ...generalFinalists];

  let bestCanvas: PackedCanvas | null = null;
  let bestScore = Infinity;

  for (const cand of finalists) {
    if (hasAnyPolygonOverlap(cand.placedPieces, includeSA)) {
      continue;
    }
    const candidateCanvas: PackedCanvas = {
      widthMm: cand.widthMm,
      heightMm: cand.heightMm,
      gapMm: nestGapMm,
      pieces: cand.placedPieces,
    };
    const grid = buildTileGrid(candidateCanvas, printOptions);
    const totalCellsPenalty = grid.allTiles.length * 0.015;
    const areaPenalty = cand.area * 1e-7;
    const score = grid.printableTiles.length + totalCellsPenalty + areaPenalty;

    if (score < bestScore) {
      bestScore = score;
      bestCanvas = candidateCanvas;
    }
  }

  return bestCanvas!;
}

/**
 * Размещает все детали лекал на общем 2D-холсте без наложений,
 * выбирая раскладку с минимальным количеством печатных листов A4.
 */
export function packPatternPieces(
  pieces: PatternPiece[],
  options: PackPiecesOptions = {},
): PackedCanvas {
  const gapMm = Math.max(20, options.gapMm ?? 24);
  const outerPaddingMm = Math.max(5, options.outerPaddingMm ?? 12);
  const printOptions = options.printOptions ?? PRINT_DEFAULT;
  const useAutoNest = options.autoNest ?? printOptions.autoNest ?? false;

  if (pieces.length === 0) {
    return {
      widthMm: 2 * outerPaddingMm,
      heightMm: 2 * outerPaddingMm,
      gapMm,
      pieces: [],
    };
  }

  if (useAutoNest) {
    const nestGapMm = Math.max(10, options.nestGapMm ?? 12);
    const nested = packPatternPiecesAutoNested(pieces, printOptions, nestGapMm);
    if (nested) return nested;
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
    const aspectPenalty =
      Math.abs(
        Math.log(
          Math.max(1, candidateCanvas.widthMm) / Math.max(1, candidateCanvas.heightMm * 1.3),
        ),
      ) * 0.25;
    const areaPenalty = candidateCanvas.widthMm * candidateCanvas.heightMm * 1e-7;
    const score = grid.printableTiles.length + aspectPenalty + areaPenalty;

    if (score < bestScore) {
      bestScore = score;
      bestCanvas = candidateCanvas;
    }
  }

  return bestCanvas!;
}
