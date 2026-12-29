export interface Point {
  x: number;
  y: number;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export type EdgeType = 'seam' | 'hem' | 'fold' | 'placket' | 'binding';

export interface LineSegment {
  kind: 'line';
  p0: Point;
  p1: Point;
  edgeType: EdgeType;
  label?: string;
}

export interface CubicBezierSegment {
  kind: 'cubic';
  p0: Point;
  c1: Point;
  c2: Point;
  p3: Point;
  edgeType: EdgeType;
  label?: string;
}

export type Segment = LineSegment | CubicBezierSegment;

export interface Contour {
  segments: Segment[];
  closed: boolean;
}

export interface Notch {
  id: string;
  seamPoint: Point;
  cutPoint?: Point;
  inwardNormal: Point;
  lengthMm: number;
  arcDistanceMm?: number;
  label?: string;
}

export interface Grainline {
  start: Point;
  end: Point;
  label: string;
}

export interface FoldLine {
  start: Point;
  end: Point;
  inwardNormal: Point;
  label: string;
}

export interface PieceLabel {
  position: Point;
  title: string;
  size: string;
  cutQuantity: string;
  allowanceInfo: string;
  generatedDate: string;
}

export type PatternPieceId =
  | 'back'
  | 'front'
  | 'sleeve'
  | 'neckband'
  | 'neckband-back'
  | 'cuff'
  | 'pocket'
  | string;

export type RotationDeg = 0 | 90 | 180 | 270;

export type NecklineShape = 'crew' | 'v_neck' | 'boat';

export type SleeveStyle = 'short' | 'three_quarter' | 'long_cuff';

export type ShoulderConstruction = 'fold' | 'left_shoulder_snaps' | 'envelope';

export type EnvelopeNeckFinish = 'binding' | 'neckband';

export interface SnapMarker {
  id: string;
  center: Point;
  diameterMm: number;
  distanceFromNeckMm: number;
  distanceFromShoulderLineMm: number;
  label?: string;
}

export interface InternalMarking {
  id: string;
  contour: Contour;
  label?: string;
  labelPos?: Point;
  dashed?: boolean;
  /** Малый шрифт для локальных пометок узлов (мм, по умолчанию ~7.0, для детских плеч ~5.0) */
  fontSizeMm?: number;
  /** Поворачивать подпись вдоль первого сегмента контура разметки (например, вдоль оси СЕРЕДИНА ДЕТАЛИ) */
  alignWithContour?: boolean;
}

export type HighlightZone =
  | 'chest'
  | 'waist'
  | 'hip'
  | 'neck'
  | 'shoulder'
  | 'armscye'
  | 'backWidth'
  | 'frontWidth'
  | 'length'
  | 'frontDrop'
  | 'bicep'
  | 'sleeveLength'
  | 'seamAllowance'
  | 'hemAllowance'
  | null;

export interface PatternPiece {
  id: PatternPieceId;
  name: string;
  origin: Point;
  rotationDeg?: RotationDeg;
  seamContour: Contour;
  cutContour: Contour;
  notches: Notch[];
  grainline: Grainline;
  foldLine?: FoldLine;
  internalPaths?: InternalMarking[];
  snapMarkers?: SnapMarker[];
  label: PieceLabel;
  boundingBox: BoundingBox;
  cutBoundingBox: BoundingBox;
}

export interface TshirtMeasurements {
  chest: number;          // Обхват груди (Ог)
  waist: number;          // Обхват талии / живота в самом широком месте (От)
  hip: number;            // Обхват бедер (Об)
  neck: number;           // Обхват шеи (Ош)
  shoulderWidth: number;  // Ширина плеч (от крайней точки левого до правого плеча)
  shoulderSlope: number;  // Скос плеча по вертикали
  garmentLength: number;  // Длина изделия от ВТП до низа
  bicep: number;          // Обхват плеча (бицепса) в самой широкой части
  sleeveLength: number;   // Длина короткого рукава от крайней точки плеча
  armscyeDepth?: number;  // Опциональная ручная глубина проймы (Впрз)
  backHalfWidth?: number; // Опциональная мерка ЦОТШЛ: Шс (1/2 ширины спины, мм)
  chestHalfWidth?: number;// Опциональная мерка ЦОТШЛ: ШгII (1/2 ширины груди, мм)
  wrist?: number;         // Опциональная мерка: Оз (обхват запястья для длинного рукава с манжетой, мм)
  headCircumference?: number; // Опциональный контрольный обхват головы (Огол, мм — для проверки горловины у детей)
}

export type MeasurementInputMode = 'standard_mm' | 'tsotshl_cm';

export type SilhouetteMode = 'straight' | 'a_line' | 'fitted';

export type FabricPresetId =
  | 'kulirka_lycra'
  | 'kulirka_cotton'
  | 'footer_2thread'
  | 'interlock'
  | 'baby_cotton'
  | 'custom';

export interface SegmentHandleOverride {
  /** Смещение первого рычага (c1 - p0) в локальных мм детали */
  c1Vec?: Point;
  /** Смещение второго рычага (c2 - p3) в локальных мм детали */
  c2Vec?: Point;
}

export type CurveOverrides = Record<string, SegmentHandleOverride>;

export interface TshirtFitOptions {
  chestEase: number;             // Прибавка к обхвату груди (на весь обхват)
  bellyEase: number;             // Минимальная прибавка к талии/бедрам
  bicepEase: number;             // Прибавка к обхвату бицепса
  frontHemDrop: number;          // Баланс переда (удлинение по центру переда для XXXL)
  neckWidthExtra: number;        // Расширение горловины от базовой
  frontNeckDepth: number;        // Глубина выреза горловины переда от ВТП
  backNeckDepth: number;         // Глубина выреза горловины спинки от ВТП
  neckbandFinishedWidth: number; // Ширина бейки горловины в готовом виде
  neckbandStretchFactor: number; // Коэффициент растяжения рибаны (например, 0.82)
  sleeveCapEasePercent: number;  // Целевая посадка оката рукава в % (1%..3%)
  seamAllowance: number;         // Основной припуск на шов (например, 10 мм)
  hemAllowance: number;          // Припуск на подгибку низа изделия и рукава (например, 25 мм)
  silhouetteMode?: SilhouetteMode; // Силуэт стана: прямой / А-силуэт к бедрам / приталенный
  shoulderShiftForward?: number;   // Смещение плечевого шва вперед на сутулость (-15..+25 мм)
  fabricPreset?: FabricPresetId;   // Выбранный пресет трикотажного полотна
  curveOverrides?: CurveOverrides; // Ручные правки рычагов Безье («Живые рычаги», Этап 8.1)
  necklineShape?: NecklineShape;   // Форма горловины: круглая / V-образная / лодочка (Этап 8.3)
  sleeveStyle?: SleeveStyle;       // Длина рукава: короткий / 3/4 / длинный с манжетом (Этап 8.3)
  cuffFinishedHeight?: number;     // Высота манжеты длинного рукава в готовом виде (мм, по умолч. 55)
  chestPocket?: boolean;           // Накладной нагрудный карман + разметка на полочке
  sideSlitHeightMm?: number;       // Высота боковых разрезов внизу (0 = без разрезов)
  bustDartDepthMm?: number;        // Раствор нагрудной вытачки из бокового шва под неэластичные ткани (мм)
  shoulderConstruction?: ShoulderConstruction; // Конструкция плеча: со сгибом ('fold'), кнопки ('left_shoulder_snaps') или американская пройма ('envelope')
  envelopeOverlapMm?: number;                  // Нахлёст по пройме в каждую сторону для американской проймы (мм, по умолч. 18, зона перекрытия 36 мм)
  envelopeNeckFinish?: EnvelopeNeckFinish;     // Обработка горловины американской проймы: 'binding' (окантовка, припуск 0 мм) или 'neckband' (бейка, припуск шва)
  envelopeBindingWidthMm?: number;             // Ширина полосы окантовки в крое (мм, по умолч. 32, диапазон 26..40)
}

export interface PrintOptions {
  paperWidthMm: number;          // 210 для A4
  paperHeightMm: number;         // 297 для A4
  marginMm: number;              // Непечатное поле принтера (по умолчанию 10 мм)
  overlapMm: number;             // Полоса нахлеста для склейки (по умолчанию 0 или 10 мм)
  includeSeamAllowance: boolean;
  showA4Grid: boolean;
  autoNest?: boolean;            // Плотная полигональная раскладка Auto-Nesting с поворотом деталей
}

export interface PatternMetrics {
  halfBodyWidthMm: number;
  fullGarmentWidthMm: number;
  chestGarmentWidthMm: number;
  hemGarmentWidthMm: number;
  silhouetteMode: SilhouetteMode;
  shoulderShiftForwardMm: number;
  armscyeDepthMm: number;
  shoulderBackMm: number;
  shoulderFrontMm: number;
  sideBackMm: number;
  sideFrontMm: number;
  armscyeBackMm: number;
  armscyeFrontMm: number;
  armscyeTotalMm: number;
  sleeveCapHeightMm: number;
  sleeveCapLengthMm: number;
  sleeveCapTargetMm: number;
  sleeveCapEaseActualPercent: number;
  neckBackMm: number;
  neckFrontMm: number;
  totalNeckMm: number;
  neckbandLengthMm: number;
  neckbandBackLengthMm?: number;
  /** Свободное раскрытие горловины в режиме «Американская пройма» (L_front_full + L_back_full, мм) */
  envelopeOpenNeckMm?: number;
  warnings: string[];
}

export interface TshirtPatternBundle {
  pieces: PatternPiece[];
  metrics: PatternMetrics;
  measurements: TshirtMeasurements;
  fit: TshirtFitOptions;
}

export interface PackedCanvas {
  widthMm: number;
  heightMm: number;
  gapMm: number;
  pieces: PatternPiece[];
}

export interface TileNeighbors {
  top?: string;
  right?: string;
  bottom?: string;
  left?: string;
}

export interface A4Tile {
  id: string;
  row: number;
  col: number;
  rowLabel: string;
  colLabel: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  isEmpty: boolean;
  printPageNumber: number | null;
  neighbors: TileNeighbors;
}

export interface TileGrid {
  rows: number;
  cols: number;
  tileWidthMm: number;
  tileHeightMm: number;
  stepXMm: number;
  stepYMm: number;
  paperWidthMm: number;
  paperHeightMm: number;
  marginMm: number;
  overlapMm: number;
  allTiles: A4Tile[];
  printableTiles: A4Tile[];
}
