import type {
  PatternMetrics,
  TshirtFitOptions,
  TshirtMeasurements,
  TshirtPatternBundle,
} from '../../types';
import { FIT_DEFAULT, XXXL_DEFAULT } from '../../../data/presets';
import { draftBack } from './draftBack';
import { draftCuff } from './draftCuff';
import { draftFront } from './draftFront';
import { draftNeckband } from './draftNeckband';
import { draftPocket } from './draftPocket';
import { draftSleeve } from './draftSleeve';
import { draftEnvelopeNeckPieces } from './envelopeNeck';
import { computeBodySharedParams } from './shared';

export interface GenerateTshirtOptions {
  sizeLabel?: string;
  generatedDate?: string;
}

/**
 * Генерирует полный параметрический комплект из 4 деталей базовой трикотажной футболки
 * (Спинка, Полочка, Втачной рукав, Бейка горловины) и сводные инженерные метрики сопряжения.
 */
export function generateTshirt(
  measurements: TshirtMeasurements = XXXL_DEFAULT,
  fit: TshirtFitOptions = FIT_DEFAULT,
  options: GenerateTshirtOptions = {},
): TshirtPatternBundle {
  const sizeLabel = options.sizeLabel ?? 'XXXL';
  const generatedDate = options.generatedDate ?? new Date().toISOString().slice(0, 10);

  const shared = computeBodySharedParams(measurements, fit);

  const backResult = draftBack(measurements, fit, shared, {
    sizeLabel,
    generatedDate,
  });

  const frontResult = draftFront(measurements, fit, shared, {
    sizeLabel,
    generatedDate,
  });

  const frontNotchArcDistMm = frontResult.piece.notches[0]?.arcDistanceMm ?? 80;
  const backNotch1ArcDistMm = backResult.piece.notches[0]?.arcDistanceMm ?? 80;
  const backNotch2ArcDistMm = backResult.piece.notches[1]?.arcDistanceMm ?? 90;

  const sleeveResult = draftSleeve(
    measurements,
    fit,
    {
      armscyeBackMm: backResult.armscyeLengthMm,
      armscyeFrontMm: frontResult.armscyeLengthMm,
      frontNotchArcDistMm,
      backNotch1ArcDistMm,
      backNotch2ArcDistMm,
    },
    {
      sizeLabel,
      generatedDate,
    },
  );

  const isEnvelopeNeck = fit.shoulderConstruction === 'envelope';
  const envelopeNeckResult = isEnvelopeNeck
    ? draftEnvelopeNeckPieces(
        {
          neckBackHalfMm: backResult.neckLengthMm,
          neckFrontHalfMm: frontResult.neckLengthMm,
        },
        fit,
        {
          sizeLabel,
          generatedDate,
        },
      )
    : null;

  const neckbandResult = draftNeckband(
    {
      neckBackHalfMm: backResult.neckLengthMm,
      neckFrontHalfMm: frontResult.neckLengthMm,
    },
    fit,
    {
      sizeLabel,
      generatedDate,
    },
  );

  const effectiveTotalNeckMm = envelopeNeckResult
    ? envelopeNeckResult.openNeckPassMm
    : neckbandResult.totalNeckMm;

  const warnings = [...shared.warnings];
  if (
    sleeveResult.capEaseActualPercent < -0.1 ||
    sleeveResult.capEaseActualPercent > 4.0
  ) {
    warnings.push(
      `Фактическая посадка оката (${sleeveResult.capEaseActualPercent.toFixed(2)}%) вышла за рекомендуемый диапазон 0%..4%: рукав не может сесть в пройму такой длины. Проверьте сочетание мерок — обычно помогает увеличить ширину плеч или прибавку к бицепсу, либо уменьшить ручную глубину проймы.`,
    );
  }

  // Адаптивный контроль проходимости головы (при выключенной застёжке на левом плече):
  // - в режиме «Американская пройма» раскрытие = L_front_full + L_back_full;
  // - если задан контрольный Обхват головы (Огол) или детский размер (< 750 мм), сравниваем с Огол × 0.90;
  // - для взрослых размеров без явного Огол сохраняем классический порог max(520 мм, Ош + 80 мм).
  if (fit.shoulderConstruction !== 'left_shoulder_snaps') {
    const explicitOrChildHeadMm =
      measurements.headCircumference !== undefined &&
      measurements.headCircumference > 0
        ? measurements.headCircumference
        : measurements.chest < 750
          ? Math.round(measurements.neck * 1.82)
          : undefined;

    if (explicitOrChildHeadMm !== undefined) {
      const minHeadPassMm = explicitOrChildHeadMm * 0.9;
      if (effectiveTotalNeckMm < minHeadPassMm) {
        warnings.push(
          `Горловина (${effectiveTotalNeckMm.toFixed(0)} мм) может быть узкой для головы (${(explicitOrChildHeadMm / 10).toFixed(0)} см) — включите застёжку на левом плече.`,
        );
      }
    } else if (!isEnvelopeNeck) {
      const minComfortNeckSeamMm = Math.max(520, measurements.neck + 80);
      if (effectiveTotalNeckMm < minComfortNeckSeamMm) {
        warnings.push(
          `Периметр шва горловины (${effectiveTotalNeckMm.toFixed(0)} мм) меньше комфортного минимума ${minComfortNeckSeamMm.toFixed(0)} мм (520 мм / Ош + 80 мм): вырез строится «под горло» и может быть слишком тесным для надевания через голову без застёжки. Увеличьте «Расширение горловины» или «Углубление переда».`,
        );
      }
    }
  }

  const metrics: PatternMetrics = {
    halfBodyWidthMm: shared.halfBodyWidthMm,
    fullGarmentWidthMm: shared.fullGarmentWidthMm,
    chestGarmentWidthMm: shared.chestGarmentWidthMm,
    hemGarmentWidthMm: shared.hemGarmentWidthMm,
    silhouetteMode: shared.silhouetteMode,
    shoulderShiftForwardMm: shared.shoulderShiftForwardMm,
    armscyeDepthMm: shared.armscyeDepthMm,
    shoulderBackMm: backResult.shoulderLengthMm,
    shoulderFrontMm: frontResult.shoulderLengthMm,
    sideBackMm: backResult.sideLengthMm,
    sideFrontMm: frontResult.sideLengthMm,
    armscyeBackMm: backResult.armscyeLengthMm,
    armscyeFrontMm: frontResult.armscyeLengthMm,
    armscyeTotalMm: backResult.armscyeLengthMm + frontResult.armscyeLengthMm,
    sleeveCapHeightMm: sleeveResult.capHeightMm,
    sleeveCapLengthMm: sleeveResult.capLengthMm,
    sleeveCapTargetMm: sleeveResult.capTargetMm,
    sleeveCapEaseActualPercent: sleeveResult.capEaseActualPercent,
    neckBackMm: backResult.neckLengthMm,
    neckFrontMm: frontResult.neckLengthMm,
    totalNeckMm: effectiveTotalNeckMm,
    neckbandLengthMm: envelopeNeckResult
      ? envelopeNeckResult.frontCutLengthMm
      : neckbandResult.neckbandLengthMm,
    neckbandBackLengthMm: envelopeNeckResult?.backCutLengthMm,
    envelopeOpenNeckMm: envelopeNeckResult?.openNeckPassMm,
    warnings,
  };

  const pieces = envelopeNeckResult
    ? [
        backResult.piece,
        frontResult.piece,
        sleeveResult.piece,
        envelopeNeckResult.frontPiece,
        envelopeNeckResult.backPiece,
      ]
    : [
        backResult.piece,
        frontResult.piece,
        sleeveResult.piece,
        neckbandResult.piece,
      ];

  // Опциональная деталь 5: Трикотажная манжета длинного рукава (Этап 8.3)
  if (fit.sleeveStyle === 'long_cuff') {
    const cuffResult = draftCuff(measurements, fit, {
      sizeLabel,
      generatedDate,
    });
    pieces.push(cuffResult.piece);
  }

  // Опциональная деталь 6: Накладной нагрудный карман + разметка на Полочке (Этап 8.3)
  if (fit.chestPocket) {
    const pocketResult = draftPocket(
      measurements,
      fit,
      shared.armscyeDepthMm,
      {
        sizeLabel,
        generatedDate,
      },
    );
    frontResult.piece.internalPaths = [
      ...(frontResult.piece.internalPaths ?? []),
      pocketResult.frontPlacementMarking,
    ];
    pieces.push(pocketResult.piece);
  }

  return {
    pieces,
    metrics,
    measurements,
    fit,
  };
}
