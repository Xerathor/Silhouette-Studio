import { type PathD, rectClipD } from 'clipper2-ts';
import { sampleContourVertices } from '../geometry/bezier';
import type {
  A4Tile,
  BoundingBox,
  PackedCanvas,
  PatternPiece,
  PrintOptions,
  TileGrid,
} from '../types';

const OVERLAP_EPS_MM = 1e-6;

/**
 * Конвертирует 0-базовый индекс строки в буквенный код сетки:
 * 0 -> 'A', 1 -> 'B', ..., 25 -> 'Z', 26 -> 'AA'.
 */
export function rowIndexToLetters(rowIndex: number): string {
  let index = Math.max(0, Math.floor(rowIndex));
  let letters = '';
  do {
    letters = String.fromCharCode(65 + (index % 26)) + letters;
    index = Math.floor(index / 26) - 1;
  } while (index >= 0);
  return letters;
}

/**
 * Возвращает объединенный мировой bounding box детали с учетом или без учета припусков.
 */
export function getPieceWorldBoundingBox(
  piece: PatternPiece,
  includeSeamAllowance: boolean,
): BoundingBox {
  const seamBox = piece.boundingBox;
  const cutBox = includeSeamAllowance ? piece.cutBoundingBox : seamBox;

  const minX = piece.origin.x + Math.min(seamBox.minX, cutBox.minX);
  const minY = piece.origin.y + Math.min(seamBox.minY, cutBox.minY);
  const maxX = piece.origin.x + Math.max(seamBox.maxX, cutBox.maxX);
  const maxY = piece.origin.y + Math.max(seamBox.maxY, cutBox.maxY);

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export function boxesIntersect(a: BoundingBox, b: BoundingBox, eps = OVERLAP_EPS_MM): boolean {
  return (
    a.maxX > b.minX + eps &&
    a.minX < b.maxX - eps &&
    a.maxY > b.minY + eps &&
    a.minY < b.maxY - eps
  );
}

export interface BuildTileGridOptions {
  /** Номер страницы PDF для первого непустого тайла (2 при наличии титульного листа, 1 без него). */
  firstTilePageNumber?: number;
}

/**
 * Разбивает 2D-холст лекал на сетку печатных областей A4 и фильтрует пустые листы.
 */
export function buildTileGrid(
  canvas: Pick<PackedCanvas, 'widthMm' | 'heightMm' | 'pieces'>,
  printOptions: PrintOptions,
  options: BuildTileGridOptions = {},
): TileGrid {
  const firstTilePageNumber = options.firstTilePageNumber ?? 2;
  const tileWidthMm = printOptions.paperWidthMm - 2 * printOptions.marginMm;
  const tileHeightMm = printOptions.paperHeightMm - 2 * printOptions.marginMm;

  if (tileWidthMm <= 20 || tileHeightMm <= 20) {
    throw new Error(
      `Некорректный размер печатной области (${tileWidthMm}x${tileHeightMm} мм). Проверьте поля принтера.`,
    );
  }

  const maxAllowedOverlap = Math.min(tileWidthMm, tileHeightMm) * 0.4;
  const overlapMm = Math.max(0, Math.min(printOptions.overlapMm, maxAllowedOverlap));
  const stepXMm = tileWidthMm - overlapMm;
  const stepYMm = tileHeightMm - overlapMm;

  const pieceGeometries = canvas.pieces.map((piece) => {
    const box = getPieceWorldBoundingBox(piece, printOptions.includeSeamAllowance);
    const activeContour = printOptions.includeSeamAllowance
      ? piece.cutContour
      : piece.seamContour;
    const poly: PathD = sampleContourVertices(activeContour, 1.0).map((pt) => ({
      x: piece.origin.x + pt.x,
      y: piece.origin.y + pt.y,
    }));
    return { box, poly };
  });

  let maxExtentX = Math.max(0, canvas.widthMm);
  let maxExtentY = Math.max(0, canvas.heightMm);
  for (const { box } of pieceGeometries) {
    if (box.maxX > maxExtentX) maxExtentX = box.maxX;
    if (box.maxY > maxExtentY) maxExtentY = box.maxY;
  }

  const cols =
    maxExtentX <= tileWidthMm
      ? 1
      : 1 + Math.ceil((maxExtentX - tileWidthMm - OVERLAP_EPS_MM) / stepXMm);
  const rows =
    maxExtentY <= tileHeightMm
      ? 1
      : 1 + Math.ceil((maxExtentY - tileHeightMm - OVERLAP_EPS_MM) / stepYMm);

  const makeId = (r: number, c: number) => `${rowIndexToLetters(r)}${c + 1}`;

  const allTiles: A4Tile[] = [];
  const printableTiles: A4Tile[] = [];
  let nextPageNumber = firstTilePageNumber;

  for (let r = 0; r < rows; r += 1) {
    const rowLabel = rowIndexToLetters(r);
    const yMm = r * stepYMm;

    for (let c = 0; c < cols; c += 1) {
      const colLabel = String(c + 1);
      const xMm = c * stepXMm;
      const tileBox: BoundingBox = {
        minX: xMm,
        minY: yMm,
        maxX: xMm + tileWidthMm,
        maxY: yMm + tileHeightMm,
        width: tileWidthMm,
        height: tileHeightMm,
      };

      const hasContent = pieceGeometries.some(({ box, poly }) => {
        if (!boxesIntersect(box, tileBox)) return false;
        if (poly.length < 3) return true;
        const clipped = rectClipD(
          {
            left: tileBox.minX + OVERLAP_EPS_MM,
            top: tileBox.minY + OVERLAP_EPS_MM,
            right: tileBox.maxX - OVERLAP_EPS_MM,
            bottom: tileBox.maxY - OVERLAP_EPS_MM,
          },
          poly,
          3,
        );
        return clipped.length > 0;
      });
      const isEmpty = !hasContent;
      const printPageNumber = isEmpty ? null : nextPageNumber++;

      const tile: A4Tile = {
        id: makeId(r, c),
        row: r,
        col: c,
        rowLabel,
        colLabel,
        xMm,
        yMm,
        widthMm: tileWidthMm,
        heightMm: tileHeightMm,
        isEmpty,
        printPageNumber,
        neighbors: {
          top: r > 0 ? makeId(r - 1, c) : undefined,
          right: c < cols - 1 ? makeId(r, c + 1) : undefined,
          bottom: r < rows - 1 ? makeId(r + 1, c) : undefined,
          left: c > 0 ? makeId(r, c - 1) : undefined,
        },
      };

      allTiles.push(tile);
      if (!isEmpty) {
        printableTiles.push(tile);
      }
    }
  }

  return {
    rows,
    cols,
    tileWidthMm,
    tileHeightMm,
    stepXMm,
    stepYMm,
    paperWidthMm: printOptions.paperWidthMm,
    paperHeightMm: printOptions.paperHeightMm,
    marginMm: printOptions.marginMm,
    overlapMm,
    allTiles,
    printableTiles,
  };
}
