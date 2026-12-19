import type { PrintOptions, TshirtFitOptions, TshirtMeasurements } from '../core/types';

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
 * Персональный пресет пользователя (введенные реальные мерки фигуры):
 * Ог 1350, От 1230, Об 1500, Ош 390, Плечи 510, Скос 44, Длина 780, Бицепс 500, Рукав 260, Пройма 292 мм.
 */
export const MY_SIZE_PRESET: TshirtMeasurements = {
  chest: 1350,
  waist: 1230,
  hip: 1500,
  neck: 390,
  shoulderWidth: 510,
  shoulderSlope: 44,
  garmentLength: 780,
  bicep: 500,
  sleeveLength: 260,
  armscyeDepth: 292,
};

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
