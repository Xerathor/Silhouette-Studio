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

/**
 * Персональные настройки посадки к MY_SIZE_PRESET:
 * Пг = 5.0 см (+100 мм на обхват), баланс переда из (ДтпII=53 − ДтсII=44) -> 35 мм.
 */
export const MY_SIZE_FIT: TshirtFitOptions = {
  ...FIT_DEFAULT,
  chestEase: 100,
  bellyEase: 100,
  frontHemDrop: 35,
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
