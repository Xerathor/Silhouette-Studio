import {
  appendBezierCurve,
  clip,
  closePath,
  endPath,
  fill,
  fillAndStroke,
  LineCapStyle,
  LineJoinStyle,
  lineTo,
  moveTo,
  type PDFFont,
  type PDFOperator,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  restoreDashPattern,
  rgb,
  setDashPattern,
  setFillingRgbColor,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  stroke,
} from 'pdf-lib';
import { MM_TO_PT } from '../../data/presets';
import type { A4Tile, Contour, Point, TileGrid } from '../types';

export interface RgbColorTuple {
  r: number;
  g: number;
  b: number;
}

const KAPPA = 0.5522847498307936;

/**
 * Адаптер координат страницы: переводит миллиметры страницы (ось Y вниз, (0,0) в верхнем левом углу листа)
 * в пункты PDF (ось Y вверх, (0,0) в нижнем левом углу листа).
 */
export class PdfPageMapper {
  readonly paperWidthMm: number;
  readonly paperHeightMm: number;

  constructor(paperWidthMm: number, paperHeightMm: number) {
    this.paperWidthMm = paperWidthMm;
    this.paperHeightMm = paperHeightMm;
  }

  xPt(pageXMm: number): number {
    return pageXMm * MM_TO_PT;
  }

  yPt(pageYMm: number): number {
    return (this.paperHeightMm - pageYMm) * MM_TO_PT;
  }

  lenPt(mm: number): number {
    return mm * MM_TO_PT;
  }

  rectPt(topLeftXMm: number, topLeftYMm: number, widthMm: number, heightMm: number) {
    return {
      x: this.xPt(topLeftXMm),
      y: this.yPt(topLeftYMm + heightMm),
      width: this.lenPt(widthMm),
      height: this.lenPt(heightMm),
    };
  }
}

export function drawVectorLineMm(
  page: PDFPage,
  mapper: PdfPageMapper,
  p0: Point,
  p1: Point,
  options: {
    widthMm: number;
    color: RgbColorTuple;
    dashMm?: number[];
  },
): void {
  const ops: PDFOperator[] = [
    pushGraphicsState(),
    setStrokingRgbColor(options.color.r, options.color.g, options.color.b),
    setLineWidth(mapper.lenPt(options.widthMm)),
    setLineCap(LineCapStyle.Round),
    setLineJoin(LineJoinStyle.Round),
  ];

  if (options.dashMm && options.dashMm.length > 0) {
    ops.push(
      setDashPattern(
        options.dashMm.map((d) => mapper.lenPt(d)),
        0,
      ),
    );
  } else {
    ops.push(restoreDashPattern());
  }

  ops.push(
    moveTo(mapper.xPt(p0.x), mapper.yPt(p0.y)),
    lineTo(mapper.xPt(p1.x), mapper.yPt(p1.y)),
    stroke(),
    popGraphicsState(),
  );

  page.pushOperators(...ops);
}

export function drawVectorRectMm(
  page: PDFPage,
  mapper: PdfPageMapper,
  topLeftXMm: number,
  topLeftYMm: number,
  widthMm: number,
  heightMm: number,
  options: {
    strokeWidthMm?: number;
    strokeColor?: RgbColorTuple;
    fillColor?: RgbColorTuple;
    dashMm?: number[];
  },
): void {
  const r = mapper.rectPt(topLeftXMm, topLeftYMm, widthMm, heightMm);
  const ops: PDFOperator[] = [pushGraphicsState()];

  if (options.strokeColor) {
    ops.push(
      setStrokingRgbColor(options.strokeColor.r, options.strokeColor.g, options.strokeColor.b),
      setLineWidth(mapper.lenPt(options.strokeWidthMm ?? 0.3)),
    );
  }
  if (options.fillColor) {
    ops.push(setFillingRgbColor(options.fillColor.r, options.fillColor.g, options.fillColor.b));
  }
  if (options.dashMm && options.dashMm.length > 0) {
    ops.push(
      setDashPattern(
        options.dashMm.map((d) => mapper.lenPt(d)),
        0,
      ),
    );
  } else {
    ops.push(restoreDashPattern());
  }

  ops.push(rectangle(r.x, r.y, r.width, r.height));

  if (options.fillColor && options.strokeColor) {
    ops.push(fillAndStroke());
  } else if (options.fillColor) {
    ops.push(fill());
  } else {
    ops.push(stroke());
  }

  ops.push(popGraphicsState());
  page.pushOperators(...ops);
}

export function drawVectorCircleMm(
  page: PDFPage,
  mapper: PdfPageMapper,
  centerXMm: number,
  centerYMm: number,
  radiusMm: number,
  options: {
    widthMm: number;
    color: RgbColorTuple;
  },
): void {
  const cx = centerXMm;
  const cy = centerYMm;
  const r = radiusMm;
  const k = r * KAPPA;

  page.pushOperators(
    pushGraphicsState(),
    setStrokingRgbColor(options.color.r, options.color.g, options.color.b),
    setLineWidth(mapper.lenPt(options.widthMm)),
    restoreDashPattern(),
    moveTo(mapper.xPt(cx + r), mapper.yPt(cy)),
    appendBezierCurve(
      mapper.xPt(cx + r),
      mapper.yPt(cy + k),
      mapper.xPt(cx + k),
      mapper.yPt(cy + r),
      mapper.xPt(cx),
      mapper.yPt(cy + r),
    ),
    appendBezierCurve(
      mapper.xPt(cx - k),
      mapper.yPt(cy + r),
      mapper.xPt(cx - r),
      mapper.yPt(cy + k),
      mapper.xPt(cx - r),
      mapper.yPt(cy),
    ),
    appendBezierCurve(
      mapper.xPt(cx - r),
      mapper.yPt(cy - k),
      mapper.xPt(cx - k),
      mapper.yPt(cy - r),
      mapper.xPt(cx),
      mapper.yPt(cy - r),
    ),
    appendBezierCurve(
      mapper.xPt(cx + k),
      mapper.yPt(cy - r),
      mapper.xPt(cx + r),
      mapper.yPt(cy - k),
      mapper.xPt(cx + r),
      mapper.yPt(cy),
    ),
    closePath(),
    stroke(),
    popGraphicsState(),
  );
}

export function drawContourMm(
  page: PDFPage,
  mapper: PdfPageMapper,
  contour: Contour,
  transformPoint: (pt: Point) => Point,
  options: {
    widthMm: number;
    color: RgbColorTuple;
    dashMm?: number[];
  },
): void {
  if (contour.segments.length === 0) return;

  const ops: PDFOperator[] = [
    pushGraphicsState(),
    setStrokingRgbColor(options.color.r, options.color.g, options.color.b),
    setLineWidth(mapper.lenPt(options.widthMm)),
    setLineCap(LineCapStyle.Round),
    setLineJoin(LineJoinStyle.Round),
  ];

  if (options.dashMm && options.dashMm.length > 0) {
    ops.push(
      setDashPattern(
        options.dashMm.map((d) => mapper.lenPt(d)),
        0,
      ),
    );
  } else {
    ops.push(restoreDashPattern());
  }

  const firstStart = transformPoint(contour.segments[0].p0);
  ops.push(moveTo(mapper.xPt(firstStart.x), mapper.yPt(firstStart.y)));

  let currentEnd = firstStart;
  for (const seg of contour.segments) {
    const segStart = transformPoint(seg.p0);
    if (Math.hypot(segStart.x - currentEnd.x, segStart.y - currentEnd.y) > 0.05) {
      ops.push(moveTo(mapper.xPt(segStart.x), mapper.yPt(segStart.y)));
    }

    if (seg.kind === 'line') {
      const p1 = transformPoint(seg.p1);
      ops.push(lineTo(mapper.xPt(p1.x), mapper.yPt(p1.y)));
      currentEnd = p1;
    } else {
      const c1 = transformPoint(seg.c1);
      const c2 = transformPoint(seg.c2);
      const p3 = transformPoint(seg.p3);
      ops.push(
        appendBezierCurve(
          mapper.xPt(c1.x),
          mapper.yPt(c1.y),
          mapper.xPt(c2.x),
          mapper.yPt(c2.y),
          mapper.xPt(p3.x),
          mapper.yPt(p3.y),
        ),
      );
      currentEnd = p3;
    }
  }

  if (contour.closed) {
    ops.push(closePath());
  }

  ops.push(stroke(), popGraphicsState());
  page.pushOperators(...ops);
}

export function drawTextMm(
  page: PDFPage,
  mapper: PdfPageMapper,
  text: string,
  pageXMm: number,
  baselineYMm: number,
  options: {
    font: PDFFont;
    sizePt: number;
    color?: RgbColorTuple;
  },
): void {
  const c = options.color ?? { r: 0.12, g: 0.14, b: 0.18 };
  page.drawText(text, {
    x: mapper.xPt(pageXMm),
    y: mapper.yPt(baselineYMm),
    size: options.sizePt,
    font: options.font,
    color: rgb(c.r, c.g, c.b),
  });
}

export function beginTileClipMm(
  page: PDFPage,
  mapper: PdfPageMapper,
  topLeftXMm: number,
  topLeftYMm: number,
  widthMm: number,
  heightMm: number,
): void {
  const r = mapper.rectPt(topLeftXMm, topLeftYMm, widthMm, heightMm);
  page.pushOperators(
    pushGraphicsState(),
    rectangle(r.x, r.y, r.width, r.height),
    clip(),
    endPath(),
  );
}

export function endTileClipMm(page: PDFPage): void {
  page.pushOperators(popGraphicsState());
}

/**
 * Рисует стандартное оформление тайла A4:
 * пунктирную рамку печатной области, 4 угловых креста-мишени совмещения,
 * подсказки стыковки на 4 сторонах и крупную метку листа в левом верхнем углу.
 */
export function drawTileFrameAndMarkers(
  page: PDFPage,
  mapper: PdfPageMapper,
  tile: A4Tile,
  grid: TileGrid,
  fonts: { regular: PDFFont; bold: PDFFont },
  totalPdfPages: number,
): void {
  const leftMm = grid.marginMm;
  const topMm = grid.marginMm;
  const rightMm = leftMm + tile.widthMm;
  const bottomMm = topMm + tile.heightMm;

  // 1. Тонкая пунктирная рамка печатной области ровно по W_tile x H_tile
  drawVectorRectMm(page, mapper, leftMm, topMm, tile.widthMm, tile.heightMm, {
    strokeWidthMm: 0.25,
    strokeColor: { r: 0.45, g: 0.5, b: 0.56 },
    dashMm: [2, 2],
  });

  // Если задан overlapMm > 0, показываем внутреннюю линию стыка для склейки внахлест
  if (grid.overlapMm > 0) {
    if (tile.neighbors.right) {
      const seamX = rightMm - grid.overlapMm;
      drawVectorLineMm(
        page,
        mapper,
        { x: seamX, y: topMm },
        { x: seamX, y: bottomMm },
        { widthMm: 0.2, color: { r: 0.2, g: 0.55, b: 0.85 }, dashMm: [3, 1.5] },
      );
    }
    if (tile.neighbors.bottom) {
      const seamY = bottomMm - grid.overlapMm;
      drawVectorLineMm(
        page,
        mapper,
        { x: leftMm, y: seamY },
        { x: rightMm, y: seamY },
        { widthMm: 0.2, color: { r: 0.2, g: 0.55, b: 0.85 }, dashMm: [3, 1.5] },
      );
    }
  }

  // 2. 4 угловых креста совмещения (кружок + перекрестие в каждом из 4 углов рамки)
  const targetColor: RgbColorTuple = { r: 0.25, g: 0.3, b: 0.36 };
  const corners: Point[] = [
    { x: leftMm, y: topMm },
    { x: rightMm, y: topMm },
    { x: leftMm, y: bottomMm },
    { x: rightMm, y: bottomMm },
  ];

  for (const corner of corners) {
    drawVectorCircleMm(page, mapper, corner.x, corner.y, 3.0, {
      widthMm: 0.25,
      color: targetColor,
    });
    drawVectorLineMm(
      page,
      mapper,
      { x: corner.x - 4.5, y: corner.y },
      { x: corner.x + 4.5, y: corner.y },
      { widthMm: 0.25, color: targetColor },
    );
    drawVectorLineMm(
      page,
      mapper,
      { x: corner.x, y: corner.y - 4.5 },
      { x: corner.x, y: corner.y + 4.5 },
      { widthMm: 0.25, color: targetColor },
    );
  }

  // 3. Крупная светло-серая метка листа в левом верхнем углу внутри рамки
  drawTextMm(page, mapper, tile.id, leftMm + 5, topMm + 11, {
    font: fonts.bold,
    sizePt: 22,
    color: { r: 0.72, g: 0.75, b: 0.79 },
  });

  if (tile.printPageNumber !== null) {
    drawTextMm(
      page,
      mapper,
      `стр. ${tile.printPageNumber} из ${totalPdfPages}`,
      leftMm + 5,
      topMm + 16,
      {
        font: fonts.regular,
        sizePt: 8,
        color: { r: 0.52, g: 0.56, b: 0.62 },
      },
    );
  }

  // 4. Маленькие текстовые подсказки стыковки на 4 сторонах рамки
  // (показываем только для реально печатаемых соседних листов, чтобы не ссылаться на пропущенные пустые ячейки)
  const printableIds = new Set(grid.printableTiles.map((t) => t.id));
  const hintColor: RgbColorTuple = { r: 0.42, g: 0.46, b: 0.52 };
  const hintSizePt = 7.5;

  if (tile.neighbors.top && printableIds.has(tile.neighbors.top)) {
    const label = `^ Стык с ${tile.neighbors.top}`;
    drawTextMm(page, mapper, label, leftMm + tile.widthMm / 2 - 12, topMm + 3.5, {
      font: fonts.regular,
      sizePt: hintSizePt,
      color: hintColor,
    });
  }
  if (tile.neighbors.bottom && printableIds.has(tile.neighbors.bottom)) {
    const label = `v Стык с ${tile.neighbors.bottom}`;
    drawTextMm(page, mapper, label, leftMm + tile.widthMm / 2 - 12, bottomMm - 1.5, {
      font: fonts.regular,
      sizePt: hintSizePt,
      color: hintColor,
    });
  }
  if (tile.neighbors.left && printableIds.has(tile.neighbors.left)) {
    const label = `<- Стык с ${tile.neighbors.left}`;
    drawTextMm(page, mapper, label, leftMm + 2, topMm + tile.heightMm * 0.25, {
      font: fonts.regular,
      sizePt: hintSizePt,
      color: hintColor,
    });
  }
  if (tile.neighbors.right && printableIds.has(tile.neighbors.right)) {
    const label = `Стык с ${tile.neighbors.right} ->`;
    const textWidthMm = fonts.regular.widthOfTextAtSize(label, hintSizePt) / MM_TO_PT;
    drawTextMm(
      page,
      mapper,
      label,
      rightMm - textWidthMm - 2,
      topMm + tile.heightMm * 0.25,
      {
        font: fonts.regular,
        sizePt: hintSizePt,
        color: hintColor,
      },
    );
  }
}
