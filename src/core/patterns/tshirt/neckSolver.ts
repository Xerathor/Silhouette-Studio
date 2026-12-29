import type { CubicBezierSegment, Point, TshirtFitOptions, TshirtMeasurements } from '../../types';
import { cubicLength } from '../../geometry/bezier';
import { applySegmentOverride } from '../../geometry/curveOverrides';
import { addPoints, clamp, scalePoint } from '../../geometry/math';
import {
  buildEnvelopeShoulderExtension,
  computeBaseBackArmscye,
  computeBaseFrontArmscye,
} from './envelopeNeck';
import { computeBodySharedParams } from './shared';

export interface SolvedNeckParams {
  neckWidthExtra: number;
  frontNeckDepth: number;
  backNeckDepth: number;
  achievedFoldedSeamCm: number;
  achievedFoldedNeckbandCm: number;
  achievedTotalNeckSeamMm: number;
}

/**
 * Быстро вычисляет полную длину линии втачивания горловины (шов стана) и длину кроя бейки
 * без запуска тяжелого Clipper2-оффсета всех 4 деталей (~0.1 мс на итерацию).
 */
export function evaluateNeckLengthsFast(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
): { totalNeckMm: number; neckbandLengthMm: number; neckHalfWidthMm: number } {
  const shared = computeBodySharedParams(measurements, fit);

  if (fit.shoulderConstruction === 'envelope') {
    const backHps = shared.backHps;
    const frontHps = shared.frontHps;
    const rawBackDepth = clamp(fit.backNeckDepth, 8, shared.armscyeDepthMm * 0.45);
    const cbNeckY = Math.max(4, backHps.y + rawBackDepth);
    const rawFrontDepth = clamp(
      fit.frontNeckDepth,
      Math.max(20, rawBackDepth + 12),
      shared.armscyeDepthMm * 0.85,
    );
    const cfNeckY = clamp(
      frontHps.y + rawFrontDepth,
      frontHps.y + 24,
      shared.armscyeDepthMm * 0.92,
    );
    const backArm = computeBaseBackArmscye(measurements, fit, shared);
    const frontArm = computeBaseFrontArmscye(measurements, fit, shared);
    const backEnv = buildEnvelopeShoulderExtension({
      pieceKind: 'back',
      centerNeckY: cbNeckY,
      ownHps: shared.backHps,
      ownSp: shared.backSp,
      ownBaseArmscye: backArm,
      mateHps: shared.frontHps,
      mateSp: shared.frontSp,
      mateBaseArmscye: frontArm,
      fit,
    });
    const frontEnv = buildEnvelopeShoulderExtension({
      pieceKind: 'front',
      centerNeckY: cfNeckY,
      ownHps: shared.frontHps,
      ownSp: shared.frontSp,
      ownBaseArmscye: frontArm,
      mateHps: shared.backHps,
      mateSp: shared.backSp,
      mateBaseArmscye: backArm,
      fit,
    });
    const totalNeckMm =
      2 *
      (cubicLength(backEnv.envelopeNeckSegment) +
        cubicLength(frontEnv.envelopeNeckSegment));
    const stretchFactor = clamp(fit.neckbandStretchFactor, 0.65, 0.98);
    return {
      totalNeckMm,
      neckbandLengthMm: 2 * cubicLength(frontEnv.envelopeNeckSegment) * stretchFactor + 20,
      neckHalfWidthMm: shared.neckHalfWidthMm,
    };
  }

  // 1. Горловина спинки (идентично draftBack.ts, включая режим «лодочка»)
  const isBoat = fit.necklineShape === 'boat';
  const isVNeck = fit.necklineShape === 'v_neck';
  const backHps = shared.backHps;
  const rawBackNeckDepth = clamp(
    isBoat ? Math.min(fit.backNeckDepth, 22) : fit.backNeckDepth,
    8,
    shared.armscyeDepthMm * 0.45,
  );
  const cbNeckY = Math.max(4, backHps.y + rawBackNeckDepth);
  const effectiveBackDrop = Math.max(8, cbNeckY - backHps.y);
  const backNeck: CubicBezierSegment = applySegmentOverride(
    {
      kind: 'cubic',
      p0: { x: 0, y: cbNeckY },
      c1: { x: backHps.x * (isBoat ? 0.68 : 0.55), y: cbNeckY },
      c2: addPoints(
        backHps,
        scalePoint(
          shared.shoulderDownPerp,
          Math.min(effectiveBackDrop * 0.68, backHps.x * 0.38),
        ),
      ),
      p3: { ...backHps },
      edgeType: 'seam',
      label: 'back-neck',
    },
    fit.curveOverrides,
  );

  // 2. Горловина полочки (идентично draftFront.ts, включая V-вырез и лодочку)
  const frontHps: Point = shared.frontHps;
  const targetFrontDepth = isBoat
    ? Math.min(fit.frontNeckDepth, 58)
    : fit.frontNeckDepth;
  const rawFrontNeckDepth = clamp(
    targetFrontDepth,
    Math.max(20, rawBackNeckDepth + 12),
    shared.armscyeDepthMm * 0.85,
  );
  const cfNeckY = clamp(
    frontHps.y + rawFrontNeckDepth,
    frontHps.y + 24,
    shared.armscyeDepthMm * 0.92,
  );
  const effectiveFrontDrop = Math.max(20, cfNeckY - frontHps.y);
  const frontC1: Point = isVNeck
    ? {
        x: frontHps.x * 0.35,
        y: cfNeckY - effectiveFrontDrop * 0.32,
      }
    : {
        x: frontHps.x * (isBoat ? 0.68 : 0.55),
        y: cfNeckY,
      };
  const frontHandle2Len = isVNeck
    ? Math.min(effectiveFrontDrop * 0.28, frontHps.x * 0.25)
    : Math.min(effectiveFrontDrop * 0.56, frontHps.x * 0.62);
  const frontNeck: CubicBezierSegment = applySegmentOverride(
    {
      kind: 'cubic',
      p0: { x: 0, y: cfNeckY },
      c1: frontC1,
      c2: addPoints(
        frontHps,
        scalePoint(shared.shoulderDownPerp, frontHandle2Len),
      ),
      p3: { ...frontHps },
      edgeType: 'seam',
      label: 'front-neck',
    },
    fit.curveOverrides,
  );

  const totalNeckMm = 2 * (cubicLength(backNeck) + cubicLength(frontNeck));
  const stretchFactor = clamp(fit.neckbandStretchFactor, 0.65, 0.98);
  const openExtra = fit.shoulderConstruction === 'left_shoulder_snaps' ? 20 : 0;
  const neckbandLengthMm =
    (totalNeckMm + openExtra) * stretchFactor + (isVNeck ? 20 : 0);

  return {
    totalNeckMm,
    neckbandLengthMm,
    neckHalfWidthMm: shared.neckHalfWidthMm,
  };
}

/**
 * Подбирает параметры выреза горловины под целевой периметр шва втачивания `targetSeamMm`
 * (например, 575 мм = 28.8 см в сложенном вдвое и вытянутом в прямую линию виде).
 * Сначала регулирует ширину горловины (сохраняя заданную портным глубину переда, например 6 см готового выреза),
 * и только если запаса плеча не хватает — мягко корректирует глубину выреза.
 */
export function solveNeckForTargetSeamMm(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
  targetSeamMm: number,
): SolvedNeckParams {
  const isChildScale = measurements.shoulderWidth < 300;
  const safeTargetMm = clamp(targetSeamMm, isChildScale ? 220 : 400, 820);
  const baseNeckHalf = measurements.neck / 6;
  const minRemShoulderX = isChildScale ? 24 : 85;
  const maxSafeExtra = clamp(
    measurements.shoulderWidth / 2 - baseNeckHalf - minRemShoulderX,
    isChildScale ? 8 : 25,
    85,
  );

  // Шаг 1: пробуем достичь целевого периметра шва только за счет расширения горловины,
  // сохраняя текущую глубину переда (например, 75 мм = 6.0 см готового выреза + 15 мм бейки)
  const atMinWidth = evaluateNeckLengthsFast(measurements, {
    ...fit,
    neckWidthExtra: 0,
  });
  const atMaxWidth = evaluateNeckLengthsFast(measurements, {
    ...fit,
    neckWidthExtra: maxSafeExtra,
  });

  if (safeTargetMm >= atMinWidth.totalNeckMm && safeTargetMm <= atMaxWidth.totalNeckMm) {
    let lo = 0;
    let hi = maxSafeExtra;
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) * 0.5;
      const { totalNeckMm } = evaluateNeckLengthsFast(measurements, {
        ...fit,
        neckWidthExtra: mid,
      });
      if (totalNeckMm < safeTargetMm) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const bestExtra = Math.round(((lo + hi) * 0.5) * 2) / 2;
    const finalFit: TshirtFitOptions = { ...fit, neckWidthExtra: bestExtra };
    const res = evaluateNeckLengthsFast(measurements, finalFit);
    return {
      neckWidthExtra: bestExtra,
      frontNeckDepth: fit.frontNeckDepth,
      backNeckDepth: fit.backNeckDepth,
      achievedFoldedSeamCm: res.totalNeckMm / 20,
      achievedFoldedNeckbandCm: res.neckbandLengthMm / 20,
      achievedTotalNeckSeamMm: res.totalNeckMm,
    };
  }

  // Шаг 2: если одной ширины недостаточно (очень широкий или очень узкий запрос),
  // фиксируем крайнее безопасное расширение и подбираем глубину переда/спинки
  const pinnedExtra = safeTargetMm > atMaxWidth.totalNeckMm ? maxSafeExtra : 0;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) * 0.5;
    const trialFit: TshirtFitOptions = {
      ...fit,
      neckWidthExtra: pinnedExtra,
      backNeckDepth: 16 + mid * 30,
      frontNeckDepth: 50 + mid * 135,
    };
    const { totalNeckMm } = evaluateNeckLengthsFast(measurements, trialFit);
    if (totalNeckMm < safeTargetMm) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const bestS = (lo + hi) * 0.5;
  const solvedFront = Math.round((50 + bestS * 135) * 2) / 2;
  const solvedBack = Math.round((16 + bestS * 30) * 2) / 2;
  const finalFit: TshirtFitOptions = {
    ...fit,
    neckWidthExtra: Math.round(pinnedExtra * 2) / 2,
    frontNeckDepth: solvedFront,
    backNeckDepth: solvedBack,
  };
  const res = evaluateNeckLengthsFast(measurements, finalFit);

  return {
    neckWidthExtra: finalFit.neckWidthExtra,
    frontNeckDepth: finalFit.frontNeckDepth,
    backNeckDepth: finalFit.backNeckDepth,
    achievedFoldedSeamCm: res.totalNeckMm / 20,
    achievedFoldedNeckbandCm: res.neckbandLengthMm / 20,
    achievedTotalNeckSeamMm: res.totalNeckMm,
  };
}

/**
 * Удобная обертка для замера рулеткой сложенного вдвое воротника футболки (в см),
 * вытянутого в прямую линию (1/2 периметра шва горловины, например 28.8..29.0 см -> 576..580 мм).
 */
export function solveNeckForTargetFoldedCm(
  measurements: TshirtMeasurements,
  fit: TshirtFitOptions,
  targetFoldedSeamCm: number,
): SolvedNeckParams {
  return solveNeckForTargetSeamMm(measurements, fit, targetFoldedSeamCm * 20);
}
