import type {
  FabricPresetId,
  PrintOptions,
  TshirtFitOptions,
  TshirtMeasurements,
} from '../core/types';

/**
 * Канонический дефолтный пресет XXXL из Раздела 3 TZ_Pattern_MVP.md.
 * При FIT_DEFAULT (chestEase = 100 мм) полуобхват готового изделия по груди = 680 мм (68.0 см).
 */
export const XXXL_DEFAULT: TshirtMeasurements = {
  chest: 1260,
  waist: 1200,
  hip: 1240,
  neck: 440,
  shoulderWidth: 510,
  shoulderSlope: 45,
  garmentLength: 780,
  bicep: 430,
  sleeveLength: 260,
};

/**
 * Персональный пресет пользователя (рассчитан из классических мерок портного ЦОТШЛ):
 * СгIII=66 (Ог 1320), Ст=61 (От 1220), Сб=75 (Об 1500), Сш=20 (Ош 400),
 * Шп=16 + ДтсII=44 + Впк=46 -> Ширина плеч 471, Скос плеча 45,
 * Ди=80 (800), Оп=48 (480), Др=30 (300), Впрз=27 (Глубина проймы 270 мм).
 */
export const MY_SIZE_PRESET: TshirtMeasurements = {
  chest: 1320,
  waist: 1220,
  hip: 1500,
  neck: 400,
  shoulderWidth: 471,
  shoulderSlope: 45,
  garmentLength: 800,
  bicep: 480,
  sleeveLength: 300,
  armscyeDepth: 270,
};

export interface FabricPresetDefinition {
  id: Exclude<FabricPresetId, 'custom'>;
  name: string;
  description: string;
  chestEase: number;
  bellyEase: number;
  bicepEase: number;
  neckbandStretchFactor: number;
  sleeveCapEasePercent: number;
}

export const FABRIC_PRESETS: FabricPresetDefinition[] = [
  {
    id: 'kulirka_lycra',
    name: 'Кулирка с лайкрой (92/8)',
    description: 'Эластичный трикотаж, рибана с лайкрой (К=0.82)',
    chestEase: 80,
    bellyEase: 80,
    bicepEase: 50,
    neckbandStretchFactor: 0.82,
    sleeveCapEasePercent: 1.5,
  },
  {
    id: 'kulirka_cotton',
    name: 'Кулирка 100% ХБ',
    description: 'Базовый хлопковый трикотаж, плотная рибана (К=0.85)',
    chestEase: 100,
    bellyEase: 100,
    bicepEase: 60,
    neckbandStretchFactor: 0.85,
    sleeveCapEasePercent: 1.5,
  },
  {
    id: 'footer_2thread',
    name: 'Футер 2-нитка (петля)',
    description: 'Плотное полотно для лонгслива/плотной футболки, кашкорсе (К=0.78)',
    chestEase: 120,
    bellyEase: 120,
    bicepEase: 75,
    neckbandStretchFactor: 0.78,
    sleeveCapEasePercent: 1.8,
  },
  {
    id: 'interlock',
    name: 'Интерлок / мягкое джерси',
    description: 'Мягкое двуластичное полотно, умеренная свобода (К=0.84)',
    chestEase: 90,
    bellyEase: 90,
    bicepEase: 55,
    neckbandStretchFactor: 0.84,
    sleeveCapEasePercent: 1.2,
  },
];

export const FIT_DEFAULT: TshirtFitOptions = {
  chestEase: 100,
  bellyEase: 100,
  bicepEase: 60,
  frontHemDrop: 15,
  neckWidthExtra: 15,
  frontNeckDepth: 95,
  backNeckDepth: 25,
  neckbandFinishedWidth: 20,
  neckbandStretchFactor: 0.82,
  sleeveCapEasePercent: 1.5,
  seamAllowance: 10,
  hemAllowance: 25,
  silhouetteMode: 'straight',
  shoulderShiftForward: 0,
  fabricPreset: 'custom',
};

/**
 * Персональные настройки посадки к MY_SIZE_PRESET:
 * - А-силуэт (71 см п/о по груди -> 80 см п/о по бедрам), Пг = 5.0 см (+100 мм), баланс переда 35 мм;
 * - Вырез горловины откалиброван по двум контрольным замерам готовой футболки:
 *   1) готовая глубина выреза спереди = ровно 6.0 см (75 мм по шву - 15 мм готовая бейка);
 *   2) периметр шва горловины = ~575 мм (в сложенном вдвое виде при вытягивании в линию ~28.8-29.0 см).
 */
export const MY_SIZE_FIT: TshirtFitOptions = {
  ...FIT_DEFAULT,
  chestEase: 100,
  bellyEase: 100,
  frontHemDrop: 35,
  neckWidthExtra: 57.5,
  frontNeckDepth: 75,
  backNeckDepth: 30,
  neckbandFinishedWidth: 15,
  neckbandStretchFactor: 0.85,
  silhouetteMode: 'a_line',
  shoulderShiftForward: 0,
};

export const PRINT_DEFAULT: PrintOptions = {
  paperWidthMm: 210,
  paperHeightMm: 297,
  marginMm: 10,
  overlapMm: 0,
  includeSeamAllowance: true,
  showA4Grid: true,
};

/**
 * Точная константа перевода миллиметров в пункты PDF (PostScript points):
 * 1 дюйм = 25.4 мм = 72 pt.
 */
export const MM_TO_PT = 72 / 25.4;
export const PT_TO_MM = 25.4 / 72;
