import { PDFDocument, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { FIT_DEFAULT, MM_TO_PT, XXXL_DEFAULT } from '../../data/presets';
import type {
  BoundingBox,
  PackedCanvas,
  PatternMetrics,
  PatternPiece,
  Point,
  PrintOptions,
  TileGrid,
  TshirtFitOptions,
  TshirtMeasurements,
} from '../types';
import { loadBrandLogoPng, loadCyrillicFonts } from './fontLoader';
import {
  beginTileClipMm,
  drawContourMm,
  drawTextMm,
  drawTileFrameAndMarkers,
  drawVectorLineMm,
  drawVectorRectMm,
  endTileClipMm,
  PdfPageMapper,
  type RgbColorTuple,
} from './pdfHelpers';
import { boxesIntersect, buildTileGrid, getPieceWorldBoundingBox } from './tiler';

export interface ExportPdfInput {
  canvas: PackedCanvas;
  printOptions: PrintOptions;
  measurements?: TshirtMeasurements;
  fit?: TshirtFitOptions;
  metrics?: Partial<PatternMetrics>;
  title?: string;
  sizeLabel?: string;
  generatedDate?: string;
}

export interface ExportPdfResult {
  pdfBytes: Uint8Array;
  tileGrid: TileGrid;
  totalPages: number;
}

function drawArrowheadMm(
  page: PDFPage,
  mapper: PdfPageMapper,
  tip: Point,
  dirUnit: Point,
  sizeMm: number,
  color: RgbColorTuple,
): void {
  const perp = { x: -dirUnit.y, y: dirUnit.x };
  const wingLen = sizeMm;
  const wingHalfW = sizeMm * 0.45;
  const leftWing = {
    x: tip.x - dirUnit.x * wingLen + perp.x * wingHalfW,
    y: tip.y - dirUnit.y * wingLen + perp.y * wingHalfW,
  };
  const rightWing = {
    x: tip.x - dirUnit.x * wingLen - perp.x * wingHalfW,
    y: tip.y - dirUnit.y * wingLen - perp.y * wingHalfW,
  };
  drawVectorLineMm(page, mapper, tip, leftWing, { widthMm: 0.3, color });
  drawVectorLineMm(page, mapper, tip, rightWing, { widthMm: 0.3, color });
}

function drawPatternPieceOnTile(
  page: PDFPage,
  mapper: PdfPageMapper,
  piece: PatternPiece,
  worldToPage: (localPt: Point) => Point,
  includeSeamAllowance: boolean,
  fonts: { regular: PDFFont; bold: PDFFont },
): void {
  const cutColor: RgbColorTuple = { r: 0.07, g: 0.09, b: 0.13 };
  const seamColor: RgbColorTuple = { r: 0.2, g: 0.34, b: 0.58 };
  const markColor: RgbColorTuple = { r: 0.18, g: 0.22, b: 0.28 };

  // 1. Линия реза (0.5 мм сплошная) и линия стачивания (0.3 мм пунктир)
  if (includeSeamAllowance) {
    drawContourMm(page, mapper, piece.cutContour, worldToPage, {
      widthMm: 0.5,
      color: cutColor,
    });
    drawContourMm(page, mapper, piece.seamContour, worldToPage, {
      widthMm: 0.3,
      color: seamColor,
      dashMm: [2.2, 1.4],
    });
  } else {
    drawContourMm(page, mapper, piece.seamContour, worldToPage, {
      widthMm: 0.5,
      color: cutColor,
    });
  }

  // 2. Надсечки (короткие перпендикулярные риски длиной 5 мм)
  for (const notch of piece.notches) {
    const baseLocal = includeSeamAllowance && notch.cutPoint ? notch.cutPoint : notch.seamPoint;
    const endLocal = {
      x: baseLocal.x + notch.inwardNormal.x * notch.lengthMm,
      y: baseLocal.y + notch.inwardNormal.y * notch.lengthMm,
    };
    drawVectorLineMm(page, mapper, worldToPage(baseLocal), worldToPage(endLocal), {
      widthMm: 0.4,
      color: cutColor,
    });
  }

  // 2.5. Внутренние конструктивные линии (нагрудная вытачка, место накладного кармана, сгиб манжеты, разрез)
  if (piece.internalPaths && piece.internalPaths.length > 0) {
    const internalColor: RgbColorTuple = { r: 0.25, g: 0.22, b: 0.62 };
    for (const mk of piece.internalPaths) {
      drawContourMm(page, mapper, mk.contour, worldToPage, {
        widthMm: 0.28,
        color: internalColor,
        dashMm: mk.dashed ? [2.2, 1.5] : undefined,
      });
      if (mk.label && mk.labelPos) {
        const pt = worldToPage(mk.labelPos);
        drawTextMm(page, mapper, mk.label, pt.x - 10, pt.y, {
          font: fonts.bold,
          sizePt: 6.6,
          color: internalColor,
        });
      }
    }
  }

  // 2.6. Метки кнопок (кружки Ø9 мм с перекрестием на левом плече детских лекал)
  if (piece.snapMarkers && piece.snapMarkers.length > 0) {
    const snapColor: RgbColorTuple = { r: 0.78, g: 0.12, b: 0.36 };
    for (const sm of piece.snapMarkers) {
      const r = sm.diameterMm * 0.5;
      const k = r * 0.55228475;
      const cx = sm.center.x;
      const cy = sm.center.y;
      const circleContour = {
        closed: true,
        segments: [
          {
            kind: 'cubic' as const,
            p0: { x: cx + r, y: cy },
            c1: { x: cx + r, y: cy + k },
            c2: { x: cx + k, y: cy + r },
            p3: { x: cx, y: cy + r },
            edgeType: 'seam' as const,
          },
          {
            kind: 'cubic' as const,
            p0: { x: cx, y: cy + r },
            c1: { x: cx - k, y: cy + r },
            c2: { x: cx - r, y: cy + k },
            p3: { x: cx - r, y: cy },
            edgeType: 'seam' as const,
          },
          {
            kind: 'cubic' as const,
            p0: { x: cx - r, y: cy },
            c1: { x: cx - r, y: cy - k },
            c2: { x: cx - k, y: cy - r },
            p3: { x: cx, y: cy - r },
            edgeType: 'seam' as const,
          },
          {
            kind: 'cubic' as const,
            p0: { x: cx, y: cy - r },
            c1: { x: cx + k, y: cy - r },
            c2: { x: cx + r, y: cy - k },
            p3: { x: cx + r, y: cy },
            edgeType: 'seam' as const,
          },
        ],
      };
      drawContourMm(page, mapper, circleContour, worldToPage, {
        widthMm: 0.32,
        color: snapColor,
      });
      const crossArm = r + 1.4;
      drawVectorLineMm(
        page,
        mapper,
        worldToPage({ x: cx - crossArm, y: cy }),
        worldToPage({ x: cx + crossArm, y: cy }),
        { widthMm: 0.25, color: snapColor },
      );
      drawVectorLineMm(
        page,
        mapper,
        worldToPage({ x: cx, y: cy - crossArm }),
        worldToPage({ x: cx, y: cy + crossArm }),
        { widthMm: 0.25, color: snapColor },
      );
    }
  }

  // 3. Линия долевой нити (вертикальная стрелка с наконечниками на обоих концах + ДОЛЕВАЯ)
  const gStart = worldToPage(piece.grainline.start);
  const gEnd = worldToPage(piece.grainline.end);
  const gDx = gEnd.x - gStart.x;
  const gDy = gEnd.y - gStart.y;
  const gLen = Math.hypot(gDx, gDy);

  if (gLen > 4) {
    const dir = { x: gDx / gLen, y: gDy / gLen };
    drawVectorLineMm(page, mapper, gStart, gEnd, {
      widthMm: 0.3,
      color: markColor,
    });
    drawArrowheadMm(page, mapper, gEnd, dir, 3.0, markColor);
    drawArrowheadMm(page, mapper, gStart, { x: -dir.x, y: -dir.y }, 3.0, markColor);

    const mid = { x: (gStart.x + gEnd.x) / 2, y: (gStart.y + gEnd.y) / 2 };
    drawTextMm(page, mapper, piece.grainline.label || 'ДОЛЕВАЯ', mid.x + 2.2, mid.y, {
      font: fonts.bold,
      sizePt: 8,
      color: markColor,
    });
  }

  // 4. Маркировка сгиба (двойная стрелка к сгибу + СГИБ ТКАНИ (ПРИПУСК 0 ММ))
  if (piece.foldLine) {
    const fStart = worldToPage(piece.foldLine.start);
    const fEnd = worldToPage(piece.foldLine.end);
    const fDx = fEnd.x - fStart.x;
    const fDy = fEnd.y - fStart.y;
    const fLen = Math.hypot(fDx, fDy);

    if (fLen > 20) {
      const inward = piece.foldLine.inwardNormal;
      const toFold = { x: -inward.x, y: -inward.y };
      const offsetDist = 7;

      const pTopFold = {
        x: fStart.x + (fDx * 0.2),
        y: fStart.y + (fDy * 0.2),
      };
      const pBotFold = {
        x: fStart.x + (fDx * 0.8),
        y: fStart.y + (fDy * 0.8),
      };
      const pTopInner = {
        x: pTopFold.x + inward.x * offsetDist,
        y: pTopFold.y + inward.y * offsetDist,
      };
      const pBotInner = {
        x: pBotFold.x + inward.x * offsetDist,
        y: pBotFold.y + inward.y * offsetDist,
      };

      const foldColor: RgbColorTuple = { r: 0.14, g: 0.42, b: 0.26 };
      drawVectorLineMm(page, mapper, pTopInner, pBotInner, { widthMm: 0.25, color: foldColor });
      drawVectorLineMm(page, mapper, pTopInner, pTopFold, { widthMm: 0.3, color: foldColor });
      drawVectorLineMm(page, mapper, pBotInner, pBotFold, { widthMm: 0.3, color: foldColor });
      drawArrowheadMm(page, mapper, pTopFold, toFold, 2.5, foldColor);
      drawArrowheadMm(page, mapper, pBotFold, toFold, 2.5, foldColor);

      const midInner = {
        x: (pTopInner.x + pBotInner.x) / 2 + inward.x * 2,
        y: (pTopInner.y + pBotInner.y) / 2,
      };
      drawTextMm(page, mapper, piece.foldLine.label, midInner.x, midInner.y, {
        font: fonts.bold,
        sizePt: 7.5,
        color: foldColor,
      });
    }
  }

  // 5. Информационная бирка детали (компактный режим для узких деталей вроде бейки горловины, в т.ч. при повороте 90°)
  const isVerticalCompact =
    piece.boundingBox.width <= 65 && piece.boundingBox.height > piece.boundingBox.width;
  const isHorizontalCompact =
    piece.boundingBox.height <= 65 && piece.boundingBox.width >= piece.boundingBox.height;

  if (isVerticalCompact) {
    const cx = worldToPage({
      x: (piece.boundingBox.minX + piece.boundingBox.maxX) / 2 - 4,
      y: piece.boundingBox.minY + 14,
    });
    const shortTitle = piece.id === 'cuff' ? 'Манжета' : 'Бейка';
    const shortLines = [
      shortTitle,
      piece.label.size,
      `${Math.round(piece.boundingBox.height)}×${Math.round(piece.boundingBox.width)}`,
      'мм',
    ];
    shortLines.forEach((ln, idx) => {
      drawTextMm(page, mapper, ln, cx.x - 4, cx.y + idx * 4.2, {
        font: idx === 0 ? fonts.bold : fonts.regular,
        sizePt: idx === 0 ? 7.2 : 6.0,
        color: idx === 0 ? cutColor : markColor,
      });
    });
  } else if (isHorizontalCompact) {
    const labelAnchor = worldToPage(piece.label.position);
    drawTextMm(
      page,
      mapper,
      `${piece.label.title} — ${piece.label.size} (${piece.label.cutQuantity})`,
      labelAnchor.x,
      labelAnchor.y,
      {
        font: fonts.bold,
        sizePt: 8,
        color: cutColor,
      },
    );
    drawTextMm(
      page,
      mapper,
      `${piece.label.allowanceInfo} | ${piece.label.generatedDate}`,
      labelAnchor.x,
      labelAnchor.y + 4.5,
      {
        font: fonts.regular,
        sizePt: 6.8,
        color: markColor,
      },
    );
  } else {
    const minDim = Math.min(piece.boundingBox.width, piece.boundingBox.height);
    const pdfScale = minDim < 120 ? 0.62 : minDim < 280 ? 0.72 : 1.0;
    const clampedLocalX = Math.max(
      piece.boundingBox.minX + 10,
      Math.min(piece.label.position.x, piece.boundingBox.maxX - 75),
    );
    const clampedLocalY = Math.max(
      piece.boundingBox.minY + 18,
      Math.min(piece.label.position.y, piece.boundingBox.maxY - 22),
    );
    const labelAnchor = worldToPage({ x: clampedLocalX, y: clampedLocalY });
    drawTextMm(page, mapper, piece.label.title, labelAnchor.x, labelAnchor.y, {
      font: fonts.bold,
      sizePt: 11 * pdfScale,
      color: cutColor,
    });
    drawTextMm(
      page,
      mapper,
      `${piece.label.size} | ${piece.label.cutQuantity}`,
      labelAnchor.x,
      labelAnchor.y + 4.2 * pdfScale,
      {
        font: fonts.regular,
        sizePt: 7.6 * pdfScale,
        color: markColor,
      },
    );
    drawTextMm(
      page,
      mapper,
      piece.label.allowanceInfo,
      labelAnchor.x,
      labelAnchor.y + 8.0 * pdfScale,
      {
        font: fonts.regular,
        sizePt: 7.2 * pdfScale,
        color: markColor,
      },
    );
    drawTextMm(
      page,
      mapper,
      `Дата: ${piece.label.generatedDate}`,
      labelAnchor.x,
      labelAnchor.y + 11.8 * pdfScale,
      {
        font: fonts.regular,
        sizePt: 6.8 * pdfScale,
        color: { r: 0.4, g: 0.44, b: 0.5 },
      },
    );
  }
}

function drawTitlePage(
  page: PDFPage,
  mapper: PdfPageMapper,
  grid: TileGrid,
  input: Required<
    Pick<ExportPdfInput, 'canvas' | 'printOptions' | 'measurements' | 'fit' | 'title' | 'sizeLabel' | 'generatedDate'>
  > & {
    metrics?: Partial<PatternMetrics>;
  },
  fonts: { regular: PDFFont; bold: PDFFont },
  logoImage: PDFImage | null,
  totalPages: number,
): void {
  const dark: RgbColorTuple = { r: 0.08, g: 0.1, b: 0.14 };
  const muted: RgbColorTuple = { r: 0.36, g: 0.4, b: 0.46 };
  const warnColor: RgbColorTuple = { r: 0.72, g: 0.14, b: 0.14 };

  // Фирменный логотип Silhouette Studio в правом верхнем углу титульного листа
  if (logoImage) {
    const logoSizeMm = 17;
    const r = mapper.rectPt(195 - logoSizeMm, 7.5, logoSizeMm, logoSizeMm);
    page.drawImage(logoImage, {
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
    });
  }

  // Заголовок титульного листа
  drawTextMm(page, mapper, `${input.title} — Размер ${input.sizeLabel}`, 15, 16.5, {
    font: fonts.bold,
    sizePt: 13.5,
    color: dark,
  });
  const silLabel =
    input.fit.silhouetteMode === 'a_line'
      ? 'А-силуэт'
      : input.fit.silhouetteMode === 'fitted'
        ? 'Приталенный'
        : 'Прямой силуэт';
  drawTextMm(
    page,
    mapper,
    `Дата: ${input.generatedDate} | ${silLabel} | Листов лекал: ${grid.printableTiles.length} из ${grid.allTiles.length} (всего стр. PDF: ${totalPages})`,
    15,
    22,
    {
      font: fonts.regular,
      sizePt: 7.8,
      color: muted,
    },
  );

  // Предупреждение о масштабе печати (автоподбор кегля по ширине рамки 180 мм)
  drawVectorRectMm(page, mapper, 15, 25.5, 180, 7.5, {
    strokeWidthMm: 0.3,
    strokeColor: warnColor,
    fillColor: { r: 0.99, g: 0.95, b: 0.95 },
  });
  const warnText =
    'ВАЖНО: Печатать в масштабе 100% / Реальный размер. Проверьте линейкой квадрат 100×100 мм перед склейкой!';
  const warnMaxWidthPt = 173 * MM_TO_PT;
  const warnUnitWidthPt = fonts.bold.widthOfTextAtSize(warnText, 1);
  const warnSizePt = Math.min(7.3, warnMaxWidthPt / Math.max(1, warnUnitWidthPt));
  drawTextMm(page, mapper, warnText, 18.5, 30.2, {
    font: fonts.bold,
    sizePt: warnSizePt,
    color: warnColor,
  });

  // Контрольный калибровочный квадрат ровно 100 x 100 мм + вложенный 50 x 50 мм
  const sqX = 15;
  const sqY = 37;
  drawVectorRectMm(page, mapper, sqX, sqY, 100, 100, {
    strokeWidthMm: 0.5,
    strokeColor: dark,
  });
  drawVectorRectMm(page, mapper, sqX + 25, sqY + 25, 50, 50, {
    strokeWidthMm: 0.35,
    strokeColor: { r: 0.2, g: 0.35, b: 0.58 },
    dashMm: [2, 1.5],
  });

  // Деления сантиметровой линейки по верхней и левой граням квадрата 100x100 мм
  for (let mm = 10; mm < 100; mm += 10) {
    const tickLen = mm === 50 ? 3.5 : 2.0;
    drawVectorLineMm(
      page,
      mapper,
      { x: sqX + mm, y: sqY },
      { x: sqX + mm, y: sqY + tickLen },
      { widthMm: 0.2, color: dark },
    );
    drawVectorLineMm(
      page,
      mapper,
      { x: sqX, y: sqY + mm },
      { x: sqX + tickLen, y: sqY + mm },
      { widthMm: 0.2, color: dark },
    );
  }

  drawTextMm(page, mapper, 'КОНТРОЛЬНЫЙ КВАДРАТ', sqX + 22, sqY + 14, {
    font: fonts.bold,
    sizePt: 9,
    color: dark,
  });
  drawTextMm(page, mapper, '100.0 x 100.0 мм', sqX + 30, sqY + 19, {
    font: fonts.bold,
    sizePt: 9,
    color: dark,
  });
  drawTextMm(page, mapper, '50.0 x 50.0 мм', sqX + 33, sqY + 52, {
    font: fonts.bold,
    sizePt: 8.5,
    color: { r: 0.2, g: 0.35, b: 0.58 },
  });
  drawTextMm(page, mapper, 'Масштаб 1:1', sqX + 36, sqY + 57, {
    font: fonts.regular,
    sizePt: 7.5,
    color: muted,
  });

  // Сводная таблица использованных мерок, прибавок и расчетных длин швов (справа от квадрата)
  const tblX = 120;
  const tblY = 37;
  const tblW = 75;
  drawVectorRectMm(page, mapper, tblX, tblY, tblW, 100, {
    strokeWidthMm: 0.25,
    strokeColor: { r: 0.78, g: 0.81, b: 0.85 },
    fillColor: { r: 0.98, g: 0.99, b: 1.0 },
  });

  drawTextMm(page, mapper, 'Параметры и мерки (мм)', tblX + 3, tblY + 6, {
    font: fonts.bold,
    sizePt: 8.5,
    color: dark,
  });

  const m = input.measurements;
  const f = input.fit;
  const frontForSnaps = input.canvas.pieces.find((p) => p.id === 'front');
  const snapCount = frontForSnaps?.snapMarkers?.length ?? 2;
  const shoulderModeText =
    f.shoulderConstruction === 'left_shoulder_snaps'
      ? `Кнопки на левом плече, ${snapCount} шт. Ø9 мм`
      : f.shoulderConstruction === 'envelope'
        ? `Амер. пройма (2×${f.envelopeOverlapMm ?? 18} мм, ${(f.envelopeNeckFinish ?? 'binding') === 'binding' ? 'окантовка' : 'бейка'})`
        : 'Со сгибом';

  const tableRows: Array<[string, string]> = [
    ['Размер / пресет', input.sizeLabel],
    ['Режим плеча', shoulderModeText],
    ['Ог / От / Об', `${m.chest} / ${m.waist} / ${m.hip}`],
    ['Обхват шеи / плечи', `${m.neck} / ${m.shoulderWidth}`],
    ['Длина изд. / рук. / биц.', `${m.garmentLength} / ${m.sleeveLength} / ${m.bicep}`],
    ['Прибавки Ог / От / биц.', `+${f.chestEase} / +${f.bellyEase} / +${f.bicepEase}`],
    ['Баланс переда', `${f.frontHemDrop} мм`],
    [
      'Припуски шов / низ',
      input.printOptions.includeSeamAllowance
        ? `${f.seamAllowance} мм / низ ${f.hemAllowance} мм`
        : 'Выкл. (0 мм)',
    ],
    ['Поле листа A4 / нахлест', `${grid.marginMm} / ${grid.overlapMm} мм`],
  ];

  if (input.metrics?.armscyeTotalMm !== undefined) {
    tableRows.push(['Длина проймы (1 рукав)', `${input.metrics.armscyeTotalMm.toFixed(1)} мм`]);
  }
  if (input.metrics?.sleeveCapLengthMm !== undefined) {
    tableRows.push([
      'Окат рукава / посадка',
      `${input.metrics.sleeveCapLengthMm.toFixed(1)} мм (${(input.metrics.sleeveCapEaseActualPercent ?? 0).toFixed(2)}%)`,
    ]);
  }
  if (input.metrics?.neckbandLengthMm !== undefined) {
    tableRows.push(['Длина бейки горловины', `${input.metrics.neckbandLengthMm.toFixed(1)} мм`]);
  }

  let rowY = tblY + 12.2;
  for (const [key, val] of tableRows) {
    drawTextMm(page, mapper, key, tblX + 2.5, rowY, {
      font: fonts.regular,
      sizePt: 6.4,
      color: muted,
    });
    const maxValWidthPt = 40 * MM_TO_PT;
    const unitValW = fonts.bold.widthOfTextAtSize(val, 1);
    const valSizePt = Math.min(6.4, maxValWidthPt / Math.max(1, unitValW));
    const valW = fonts.bold.widthOfTextAtSize(val, valSizePt) / MM_TO_PT;
    drawTextMm(page, mapper, val, tblX + tblW - valW - 2.5, rowY, {
      font: fonts.bold,
      sizePt: valSizePt,
      color: dark,
    });
    rowY += 6.9;
  }

  // Мини-карта сборки в нижней части титульного листа
  const mapHeaderY = 145;
  drawTextMm(
    page,
    mapper,
    'Карта сборки листов A4 (серые заштрихованные ячейки пустые и пропущены при печати):',
    15,
    mapHeaderY,
    {
      font: fonts.bold,
      sizePt: 8.5,
      color: dark,
    },
  );

  const mapBoxX = 15;
  const mapBoxY = 149;
  const mapBoxW = 180;
  const mapBoxH = 132;

  drawVectorRectMm(page, mapper, mapBoxX, mapBoxY, mapBoxW, mapBoxH, {
    strokeWidthMm: 0.25,
    strokeColor: { r: 0.8, g: 0.83, b: 0.87 },
    fillColor: { r: 0.99, g: 0.99, b: 1.0 },
  });

  const gridTotalWidthMm =
    grid.cols > 0 ? (grid.cols - 1) * grid.stepXMm + grid.tileWidthMm : grid.tileWidthMm;
  const gridTotalHeightMm =
    grid.rows > 0 ? (grid.rows - 1) * grid.stepYMm + grid.tileHeightMm : grid.tileHeightMm;

  const padMm = 6;
  const scale = Math.min(
    (mapBoxW - 2 * padMm) / Math.max(1, gridTotalWidthMm),
    (mapBoxH - 2 * padMm) / Math.max(1, gridTotalHeightMm),
  );

  const drawnW = gridTotalWidthMm * scale;
  const drawnH = gridTotalHeightMm * scale;
  const originMapX = mapBoxX + (mapBoxW - drawnW) / 2;
  const originMapY = mapBoxY + (mapBoxH - drawnH) / 2;

  for (const tile of grid.allTiles) {
    const tx = originMapX + tile.xMm * scale;
    const ty = originMapY + tile.yMm * scale;
    const tw = tile.widthMm * scale;
    const th = tile.heightMm * scale;

    if (tile.isEmpty) {
      drawVectorRectMm(page, mapper, tx, ty, tw, th, {
        strokeWidthMm: 0.2,
        strokeColor: { r: 0.72, g: 0.75, b: 0.79 },
        fillColor: { r: 0.91, g: 0.92, b: 0.94 },
      });
      // Диагональная штриховка пустого листа
      drawVectorLineMm(
        page,
        mapper,
        { x: tx, y: ty },
        { x: tx + tw, y: ty + th },
        { widthMm: 0.15, color: { r: 0.76, g: 0.79, b: 0.82 } },
      );
      drawVectorLineMm(
        page,
        mapper,
        { x: tx + tw, y: ty },
        { x: tx, y: ty + th },
        { widthMm: 0.15, color: { r: 0.76, g: 0.79, b: 0.82 } },
      );
      if (tw >= 8 && th >= 6) {
        drawTextMm(page, mapper, tile.id, tx + 1.5, ty + 4, {
          font: fonts.regular,
          sizePt: 6,
          color: { r: 0.56, g: 0.59, b: 0.64 },
        });
      }
    } else {
      drawVectorRectMm(page, mapper, tx, ty, tw, th, {
        strokeWidthMm: 0.25,
        strokeColor: { r: 0.45, g: 0.53, b: 0.65 },
        fillColor: { r: 1, g: 1, b: 1 },
      });
      if (tw >= 8 && th >= 6) {
        drawTextMm(page, mapper, tile.id, tx + 1.5, ty + 4.2, {
          font: fonts.bold,
          sizePt: 6.5,
          color: { r: 0.2, g: 0.28, b: 0.42 },
        });
      }
      if (tw >= 14 && th >= 10 && tile.printPageNumber !== null) {
        drawTextMm(page, mapper, `стр.${tile.printPageNumber}`, tx + 1.5, ty + 7.4, {
          font: fonts.regular,
          sizePt: 5.5,
          color: muted,
        });
      }
    }
  }

  // Отрисовка контуров деталей поверх мини-карты
  for (const piece of input.canvas.pieces) {
    const contour = input.printOptions.includeSeamAllowance ? piece.cutContour : piece.seamContour;
    drawContourMm(
      page,
      mapper,
      contour,
      (pt) => ({
        x: originMapX + (piece.origin.x + pt.x) * scale,
        y: originMapY + (piece.origin.y + pt.y) * scale,
      }),
      {
        widthMm: 0.35,
        color: { r: 0.12, g: 0.24, b: 0.48 },
      },
    );
  }
}

/**
 * Экспортирует раскладку лекал в многостраничный векторный PDF формата A4 в масштабе 1:1
 * (Страница 1 — титульный лист и схема сборки; Страницы 2..N — непустые тайлы A4).
 */
export async function exportPatternPdf(input: ExportPdfInput): Promise<ExportPdfResult> {
  const measurements = input.measurements ?? XXXL_DEFAULT;
  const fit = input.fit ?? FIT_DEFAULT;
  const title = input.title ?? 'Базовая трикотажная футболка';
  const sizeLabel = input.sizeLabel ?? 'XXXL';
  const generatedDate = input.generatedDate ?? new Date().toISOString().slice(0, 10);

  const tileGrid = buildTileGrid(input.canvas, input.printOptions, {
    firstTilePageNumber: 2,
  });
  const totalPages = 1 + tileGrid.printableTiles.length;

  const [fontBytes, logoBytes] = await Promise.all([
    loadCyrillicFonts(),
    loadBrandLogoPng(),
  ]);
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  pdfDoc.setTitle(`${title} (${sizeLabel}) — A4 1:1`);
  pdfDoc.setCreator('Silhouette Studio Pattern Maker');

  const regularFont = await pdfDoc.embedFont(fontBytes.regular);
  const boldFont = await pdfDoc.embedFont(fontBytes.bold);
  const fonts = { regular: regularFont, bold: boldFont };
  let logoImage: PDFImage | null = null;
  if (logoBytes) {
    try {
      logoImage = await pdfDoc.embedPng(logoBytes);
    } catch {
      logoImage = null;
    }
  }

  const pageWidthPt = input.printOptions.paperWidthMm * MM_TO_PT;
  const pageHeightPt = input.printOptions.paperHeightMm * MM_TO_PT;
  const mapper = new PdfPageMapper(
    input.printOptions.paperWidthMm,
    input.printOptions.paperHeightMm,
  );

  // Страница 1: Титульный лист
  const titlePage = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
  drawTitlePage(
    titlePage,
    mapper,
    tileGrid,
    {
      canvas: input.canvas,
      printOptions: input.printOptions,
      measurements,
      fit,
      metrics: input.metrics,
      title,
      sizeLabel,
      generatedDate,
    },
    fonts,
    logoImage,
    totalPages,
  );

  // Страницы 2..N: Непустые тайлы A4 со строгим векторным клиппингом
  const pieceBoxes = input.canvas.pieces.map((piece) => ({
    piece,
    box: getPieceWorldBoundingBox(piece, input.printOptions.includeSeamAllowance),
  }));

  for (const tile of tileGrid.printableTiles) {
    const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    drawTileFrameAndMarkers(page, mapper, tile, tileGrid, fonts, totalPages);

    const tileBox: BoundingBox = {
      minX: tile.xMm,
      minY: tile.yMm,
      maxX: tile.xMm + tile.widthMm,
      maxY: tile.yMm + tile.heightMm,
      width: tile.widthMm,
      height: tile.heightMm,
    };

    // Строгий векторный клиппинг по границе печатной области тайла
    beginTileClipMm(
      page,
      mapper,
      tileGrid.marginMm,
      tileGrid.marginMm,
      tile.widthMm,
      tile.heightMm,
    );

    for (const { piece, box } of pieceBoxes) {
      if (!boxesIntersect(box, tileBox)) continue;

      const worldToPage = (localPt: Point): Point => ({
        x: tileGrid.marginMm + (piece.origin.x + localPt.x - tile.xMm),
        y: tileGrid.marginMm + (piece.origin.y + localPt.y - tile.yMm),
      });

      drawPatternPieceOnTile(
        page,
        mapper,
        piece,
        worldToPage,
        input.printOptions.includeSeamAllowance,
        fonts,
      );
    }

    endTileClipMm(page);
  }

  const pdfBytes = await pdfDoc.save();
  return {
    pdfBytes,
    tileGrid,
    totalPages,
  };
}
