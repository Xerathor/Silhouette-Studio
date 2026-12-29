import type { PatternMetrics, TileGrid } from '../core/types';

export interface MetricsPanelProps {
  metrics: PatternMetrics;
  tileGrid: TileGrid;
  targetEasePercent: number;
  isNeckTight?: boolean;
  headCircumferenceMm?: number;
}

export function MetricsPanel({
  metrics,
  tileGrid,
  targetEasePercent,
  isNeckTight: isNeckTightProp,
  headCircumferenceMm,
}: MetricsPanelProps) {
  const ease = metrics.sleeveCapEaseActualPercent;
  const isEaseInNorm =
    ease >= 0.0 &&
    ease <= 4.0 &&
    Math.abs(ease - targetEasePercent) <= 0.6;

  const shoulderDiff = Math.abs(metrics.shoulderBackMm - metrics.shoulderFrontMm);
  const sideDiff = Math.abs(metrics.sideBackMm - metrics.sideFrontMm);
  const seamsMatched = shoulderDiff <= 0.5 && sideDiff <= 0.5;

  const skippedSheets = tileGrid.allTiles.length - tileGrid.printableTiles.length;
  const totalPdfPages = tileGrid.printableTiles.length + 1;
  const chestHalfCm = metrics.chestGarmentWidthMm / 20;
  const hemHalfCm = metrics.hemGarmentWidthMm / 20;
  const hasFlare = Math.abs(chestHalfCm - hemHalfCm) >= 0.2;
  const isNeckTight = isNeckTightProp ?? metrics.totalNeckMm < 520;

  return (
    <section className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-xs">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold tracking-wide text-slate-700 uppercase">
          Контроль сопряжения
        </h2>
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
            isEaseInNorm && seamsMatched
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isEaseInNorm && seamsMatched ? 'bg-emerald-500' : 'bg-rose-500'
            }`}
          />
          {isEaseInNorm && seamsMatched ? 'Швы в норме' : 'Проверьте посадку'}
        </span>
      </div>

      <div className="space-y-1.5 text-slate-700">
        {/* Пройма */}
        <div className="flex items-baseline justify-between gap-2 rounded bg-white px-2.5 py-1.5 shadow-2xs">
          <span className="text-slate-500">Пройма (сп. + пол.):</span>
          <span className="font-mono font-semibold text-slate-900">
            {metrics.armscyeBackMm.toFixed(1)} + {metrics.armscyeFrontMm.toFixed(1)} ={' '}
            {metrics.armscyeTotalMm.toFixed(1)} мм
          </span>
        </div>

        {/* Окат и посадка */}
        <div className="flex items-center justify-between gap-2 rounded bg-white px-2.5 py-1.5 shadow-2xs">
          <div>
            <div className="text-slate-500">Окат рукава / посадка:</div>
            <div className="text-[11px] text-slate-400">
              Высота оката H = {metrics.sleeveCapHeightMm.toFixed(1)} мм
            </div>
          </div>
          <div className="text-right">
            <div className="font-mono font-semibold text-slate-900">
              {metrics.sleeveCapLengthMm.toFixed(1)} мм
            </div>
            <span
              className={`inline-block rounded px-1.5 py-0.5 font-mono text-[11px] font-bold ${
                isEaseInNorm
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-rose-100 text-rose-800'
              }`}
            >
              {ease >= 0 ? '+' : ''}
              {ease.toFixed(2)}% (норма 0–4%)
            </span>
          </div>
        </div>

        {/* Полуобхват готового изделия и бейка */}
        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded bg-white px-2.5 py-1.5 shadow-2xs">
            <div className="text-[11px] text-slate-500">
              {hasFlare ? 'П/о грудь → низ' : 'П/о изделия (под проймой)'}
            </div>
            <div className="font-mono font-semibold text-slate-900">
              {hasFlare ? (
                <>
                  {chestHalfCm.toFixed(1)} → {hemHalfCm.toFixed(1)} см
                </>
              ) : (
                <>
                  {chestHalfCm.toFixed(1)} см{' '}
                  <span className="text-[11px] font-normal text-slate-500">
                    ({(metrics.chestGarmentWidthMm / 2).toFixed(0)} мм)
                  </span>
                </>
              )}
            </div>
          </div>
          <div
            className={`rounded px-2.5 py-1.5 shadow-2xs ${
              isNeckTight
                ? 'border border-amber-300 bg-amber-50'
                : 'bg-white'
            }`}
          >
            <div className="text-[11px] text-slate-500">
              {metrics.envelopeOpenNeckMm !== undefined
                ? 'Раскрытие горловины (проход)'
                : 'Шов горловины → бейка'}
            </div>
            <div className="font-mono font-semibold text-slate-900">
              {metrics.envelopeOpenNeckMm !== undefined ? (
                <>
                  {metrics.envelopeOpenNeckMm.toFixed(0)} мм{' '}
                  <span className="text-[10.5px] font-normal text-slate-500">
                    (бейки {metrics.neckbandLengthMm.toFixed(0)}/
                    {(metrics.neckbandBackLengthMm ?? 0).toFixed(0)})
                  </span>
                </>
              ) : (
                <>
                  {metrics.totalNeckMm.toFixed(0)} →{' '}
                  {metrics.neckbandLengthMm.toFixed(0)} мм{' '}
                  <span className="text-[10.5px] font-normal text-slate-500">
                    ({(metrics.totalNeckMm / 20).toFixed(1)} см вдвое)
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {metrics.envelopeOpenNeckMm !== undefined && (
          <div
            className={`rounded border px-2.5 py-1.5 text-[11px] font-medium ${
              metrics.envelopeOpenNeckMm >= (headCircumferenceMm ?? 400) + 20
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            {metrics.envelopeOpenNeckMm >= (headCircumferenceMm ?? 400) + 20
              ? `✓ Свободно проходит голова ${((headCircumferenceMm ?? 400) / 10).toFixed(0)} см (${metrics.envelopeOpenNeckMm.toFixed(0)} мм ≥ ${(headCircumferenceMm ?? 400) + 20} мм), кнопки не нужны`
              : `Раскрытие ${metrics.envelopeOpenNeckMm.toFixed(0)} мм близко к обхвату головы (${((headCircumferenceMm ?? 400) / 10).toFixed(0)} см)`}
          </div>
        )}

        {/* Количество листов A4 */}
        <div className="flex items-center justify-between rounded border border-blue-100 bg-blue-50/70 px-2.5 py-1.5">
          <div>
            <div className="font-medium text-blue-950">Листов A4 к печати:</div>
            <div className="text-[11px] text-blue-700">
              Сетка {tileGrid.rows}×{tileGrid.cols} ({tileGrid.allTiles.length} ячеек
              {skippedSheets > 0 ? `, пропущено пустых: ${skippedSheets}` : ''})
            </div>
          </div>
          <div className="text-right font-mono">
            <span className="text-sm font-bold text-blue-950">
              {tileGrid.printableTiles.length}
            </span>
            <span className="text-[11px] text-blue-800"> + 1 тит. ({totalPdfPages} стр.)</span>
          </div>
        </div>
      </div>

      {metrics.warnings.length > 0 && (
        <div className="mt-2 space-y-1 rounded border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900">
          {metrics.warnings.map((warn, idx) => (
            <div key={idx} className="leading-snug">
              • {warn}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
