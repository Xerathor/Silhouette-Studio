import { useEffect, useState } from 'react';
import type {
  FabricPresetId,
  PatternMetrics,
  PrintOptions,
  SilhouetteMode,
  TileGrid,
  TshirtFitOptions,
  TshirtMeasurements,
} from '../core/types';
import { clamp } from '../core/geometry/math';
import { FABRIC_PRESETS } from '../data/presets';
import { MetricsPanel } from './MetricsPanel';

export interface ViewportLayers {
  showA4Grid: boolean;
  showSeamAllowance: boolean;
  showBezierDebug: boolean;
  showAnnotations: boolean;
}

export interface SidebarProps {
  measurements: TshirtMeasurements;
  fit: TshirtFitOptions;
  printOptions: PrintOptions;
  layers: ViewportLayers;
  metrics: PatternMetrics;
  tileGrid: TileGrid;
  activePreset: 'xxxl' | 'my_size' | 'custom';
  isExportingPattern: boolean;
  isExportingCalibration: boolean;
  onChangeMeasurements: (next: TshirtMeasurements) => void;
  onChangeFit: (next: TshirtFitOptions) => void;
  onChangePrintOptions: (next: PrintOptions) => void;
  onChangeLayers: (next: ViewportLayers) => void;
  onSelectPreset: (preset: 'xxxl' | 'my_size') => void;
  onResetToDefault: () => void;
  onCopyShareLink: () => void;
  shareCopied: boolean;
  onDownloadPatternPdf: () => void;
  onDownloadCalibrationPdf: () => void;
}

interface NumericFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  showCmHint?: boolean;
  withSlider?: boolean;
  onChange: (val: number) => void;
}

function NumericField({
  label,
  value,
  min,
  max,
  step = 1,
  unit = 'мм',
  showCmHint = false,
  withSlider = false,
  onChange,
}: NumericFieldProps) {
  const [draft, setDraft] = useState<string>(String(value));
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setDraft(String(Number(value.toFixed(2))));
    }
  }, [value, isFocused]);

  const commit = (raw: string) => {
    const parsed = Number(raw.replace(',', '.'));
    if (!Number.isFinite(parsed)) {
      setDraft(String(Number(value.toFixed(2))));
      return;
    }
    const clamped = clamp(parsed, min, max);
    onChange(clamped);
    setDraft(String(Number(clamped.toFixed(2))));
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-slate-700">{label}</label>
        <div className="flex items-center gap-1.5">
          {showCmHint && (
            <span className="shrink-0 text-[11px] whitespace-nowrap text-slate-400">
              ({(value / 10).toFixed(1)} см)
            </span>
          )}
          <input
            type="number"
            value={draft}
            min={min}
            max={max}
            step={step}
            onFocus={() => setIsFocused(true)}
            onChange={(e) => {
              const nextStr = e.target.value;
              setDraft(nextStr);
              const parsed = Number(nextStr);
              if (nextStr.trim() !== '' && Number.isFinite(parsed) && parsed >= min && parsed <= max) {
                onChange(parsed);
              }
            }}
            onBlur={(e) => {
              setIsFocused(false);
              commit(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commit((e.target as HTMLInputElement).value);
                (e.target as HTMLInputElement).blur();
              }
            }}
            className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
          />
          <span className="w-6 text-[11px] text-slate-500">{unit}</span>
        </div>
      </div>
      {withSlider && (
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-1.5 w-full cursor-pointer accent-slate-900"
        />
      )}
    </div>
  );
}

interface CollapsibleSectionProps {
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

function CollapsibleSection({
  title,
  subtitle,
  defaultOpen = false,
  children,
}: CollapsibleSectionProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between px-3 py-2.5 text-left hover:bg-slate-50"
      >
        <div>
          <div className="text-xs font-semibold text-slate-800">{title}</div>
          {subtitle && <div className="text-[11px] text-slate-500">{subtitle}</div>}
        </div>
        <span className="font-mono text-xs text-slate-400">{open ? '−' : '+'}</span>
      </button>
      {open && <div className="space-y-3 border-t border-slate-100 p-3">{children}</div>}
    </div>
  );
}

export function Sidebar({
  measurements,
  fit,
  printOptions,
  layers,
  metrics,
  tileGrid,
  activePreset,
  isExportingPattern,
  isExportingCalibration,
  onChangeMeasurements,
  onChangeFit,
  onChangePrintOptions,
  onChangeLayers,
  onSelectPreset,
  onResetToDefault,
  onCopyShareLink,
  shareCopied,
  onDownloadPatternPdf,
  onDownloadCalibrationPdf,
}: SidebarProps) {
  const updateMeasurement = <K extends keyof TshirtMeasurements>(
    key: K,
    val: TshirtMeasurements[K],
  ) => {
    onChangeMeasurements({ ...measurements, [key]: val });
  };

  const updateFit = <K extends keyof TshirtFitOptions>(
    key: K,
    val: TshirtFitOptions[K],
  ) => {
    const resetsFabric =
      key === 'chestEase' ||
      key === 'bellyEase' ||
      key === 'bicepEase' ||
      key === 'neckbandStretchFactor' ||
      key === 'sleeveCapEasePercent';
    onChangeFit({
      ...fit,
      [key]: val,
      ...(resetsFabric ? { fabricPreset: 'custom' } : {}),
    });
  };

  const handleSelectFabricPreset = (presetId: FabricPresetId) => {
    if (presetId === 'custom') {
      onChangeFit({ ...fit, fabricPreset: 'custom' });
      return;
    }
    const found = FABRIC_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    onChangeFit({
      ...fit,
      fabricPreset: found.id,
      chestEase: found.chestEase,
      bellyEase: found.bellyEase,
      bicepEase: found.bicepEase,
      neckbandStretchFactor: found.neckbandStretchFactor,
      sleeveCapEasePercent: found.sleeveCapEasePercent,
    });
  };

  const currentSilhouette: SilhouetteMode = fit.silhouetteMode ?? 'straight';
  const hasManualArmscye = measurements.armscyeDepth !== undefined;
  const baseUrl = import.meta.env.BASE_URL || '/';

  return (
    <aside className="flex h-full w-[372px] shrink-0 flex-col border-r border-slate-200 bg-white">
      {/* Шапка с фирменным логотипом и главными кнопками действий */}
      <div className="border-b border-slate-200 p-3.5">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <img
              src={`${baseUrl}logo-ss.png`}
              alt="Silhouette Studio"
              className="h-9 w-9 shrink-0 rounded-lg border border-slate-200 bg-amber-50/40 object-contain p-0.5 shadow-2xs"
            />
            <div>
              <h1 className="text-sm font-bold tracking-tight text-slate-900">
                Silhouette Studio
              </h1>
              <p className="text-[11px] text-slate-500">
                Параметрические лекала • A4 1:1
              </p>
            </div>
          </div>
          <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-white">
            v1.1
          </span>
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={onDownloadPatternPdf}
            disabled={isExportingPattern}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-md bg-blue-600 px-3 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:cursor-wait disabled:opacity-60"
          >
            {isExportingPattern
              ? 'Генерация векторного PDF...'
              : `Скачать PDF (A4) — ${tileGrid.printableTiles.length + 1} стр.`}
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onDownloadCalibrationPdf}
              disabled={isExportingCalibration}
              className="cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 transition hover:bg-slate-100 disabled:opacity-50"
            >
              {isExportingCalibration ? 'Генерация...' : 'Тест печати 30×30 см'}
            </button>
            <button
              type="button"
              onClick={onResetToDefault}
              className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Сбросить к XXXL
            </button>
          </div>

          {/* Быстрый выбор базового пресета */}
          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => onSelectPreset('xxxl')}
              className={`cursor-pointer rounded px-2 py-1 text-[11px] font-medium transition ${
                activePreset === 'xxxl'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              XXXL ТЗ (68 см п/о)
            </button>
            <button
              type="button"
              onClick={() => onSelectPreset('my_size')}
              className={`cursor-pointer rounded px-2 py-1 text-[11px] font-medium transition ${
                activePreset === 'my_size'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              Мой размер (132/122/150)
            </button>
          </div>
          {/* Справка портного и шеринг ссылкой */}
          <div className="grid grid-cols-[1fr_auto] gap-1.5">
            <a
              href={`${baseUrl}help-manual/index.html`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-[11.5px] font-semibold text-amber-900 transition hover:bg-amber-100"
            >
              <span>📖 Справка (мерки 90-х)</span>
            </a>
            <button
              type="button"
              onClick={onCopyShareLink}
              title="Скопировать ссылку с текущими мерками и настройками"
              className="cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 transition hover:bg-slate-50"
            >
              {shareCopied ? '✓ Ссылка!' : '🔗 Ссылка'}
            </button>
          </div>
        </div>
      </div>

      {/* Прокручиваемая область метрик и настроек */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
        <MetricsPanel
          metrics={metrics}
          tileGrid={tileGrid}
          targetEasePercent={fit.sleeveCapEasePercent}
        />

        {/* Быстрый выбор силуэта и трикотажного полотна */}
        <div className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">Силуэт стана</span>
              <span className="text-[11px] text-slate-400">
                {currentSilhouette === 'a_line'
                  ? 'По груди → к бёдрам'
                  : currentSilhouette === 'fitted'
                    ? 'Плавная талия'
                    : 'Единая ширина'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['straight', 'Прямой'],
                  ['a_line', 'А-силуэт'],
                  ['fitted', 'Притал.'],
                ] as const
              ).map(([mode, title]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => updateFit('silhouetteMode', mode)}
                  className={`cursor-pointer rounded px-2 py-1.5 text-xs font-medium transition ${
                    currentSilhouette === mode
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {title}
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-slate-100 pt-2">
            <label className="mb-1 block text-xs font-semibold text-slate-800">
              Пресет ткани (автоподбор прибавок и рибаны)
            </label>
            <select
              value={fit.fabricPreset ?? 'custom'}
              onChange={(e) =>
                handleSelectFabricPreset(e.target.value as FabricPresetId)
              }
              className="w-full rounded border border-slate-300 bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:bg-white focus:outline-none"
            >
              <option value="custom">— Ручные настройки прибавок —</option>
              {FABRIC_PRESETS.map((fp) => (
                <option key={fp.id} value={fp.id}>
                  {fp.name} (+{fp.chestEase / 10} см, К={fp.neckbandStretchFactor})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 1. Секция: Мерки (XXXL) */}
        <CollapsibleSection
          title="Мерки фигуры (XXXL)"
          subtitle="Все линейные размеры в миллиметрах"
          defaultOpen={true}
        >
          <NumericField
            label="Обхват груди (Ог)"
            value={measurements.chest}
            min={840}
            max={1700}
            step={5}
            showCmHint
            onChange={(v) => updateMeasurement('chest', v)}
          />
          <NumericField
            label="Обхват талии / живота (От)"
            value={measurements.waist}
            min={700}
            max={1750}
            step={5}
            showCmHint
            onChange={(v) => updateMeasurement('waist', v)}
          />
          <NumericField
            label="Обхват бедер (Об)"
            value={measurements.hip}
            min={840}
            max={1750}
            step={5}
            showCmHint
            onChange={(v) => updateMeasurement('hip', v)}
          />
          <NumericField
            label="Обхват шеи (Ош)"
            value={measurements.neck}
            min={320}
            max={600}
            step={2}
            showCmHint
            onChange={(v) => updateMeasurement('neck', v)}
          />
          <NumericField
            label="Ширина плеч"
            value={measurements.shoulderWidth}
            min={360}
            max={680}
            step={2}
            showCmHint
            onChange={(v) => updateMeasurement('shoulderWidth', v)}
          />
          <NumericField
            label="Скос плеча"
            value={measurements.shoulderSlope}
            min={15}
            max={85}
            step={1}
            onChange={(v) => updateMeasurement('shoulderSlope', v)}
          />
          <NumericField
            label="Длина изделия от ВТП"
            value={measurements.garmentLength}
            min={500}
            max={1050}
            step={5}
            showCmHint
            onChange={(v) => updateMeasurement('garmentLength', v)}
          />
          <NumericField
            label="Обхват бицепса"
            value={measurements.bicep}
            min={260}
            max={600}
            step={2}
            showCmHint
            onChange={(v) => updateMeasurement('bicep', v)}
          />
          <NumericField
            label="Длина короткого рукава"
            value={measurements.sleeveLength}
            min={150}
            max={450}
            step={5}
            showCmHint
            onChange={(v) => updateMeasurement('sleeveLength', v)}
          />

          <div className="rounded border border-slate-200 bg-slate-50 p-2">
            <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-slate-700">
              <span>Ручная глубина проймы</span>
              <input
                type="checkbox"
                checked={hasManualArmscye}
                onChange={(e) =>
                  updateMeasurement(
                    'armscyeDepth',
                    e.target.checked ? Math.round(metrics.armscyeDepthMm) : undefined,
                  )
                }
              />
            </label>
            {hasManualArmscye ? (
              <div className="mt-2">
                <NumericField
                  label="Глубина проймы"
                  value={measurements.armscyeDepth ?? 270}
                  min={180}
                  max={340}
                  step={2}
                  onChange={(v) => updateMeasurement('armscyeDepth', v)}
                />
              </div>
            ) : (
              <div className="mt-1 text-[11px] text-slate-500">
                Авто по бицепсу: {metrics.armscyeDepthMm.toFixed(1)} мм (безопасный clamp 220..290)
              </div>
            )}
          </div>
        </CollapsibleSection>

        {/* 2. Секция: Посадка и фасон */}
        <CollapsibleSection
          title="Посадка и фасон"
          subtitle="Прибавки, горловина, баланс переда и бейка"
          defaultOpen={false}
        >
          <NumericField
            label="Прибавка к груди"
            value={fit.chestEase}
            min={20}
            max={240}
            step={5}
            withSlider
            onChange={(v) => updateFit('chestEase', v)}
          />
          <NumericField
            label="Прибавка к животу/бедрам"
            value={fit.bellyEase}
            min={20}
            max={240}
            step={5}
            withSlider
            onChange={(v) => updateFit('bellyEase', v)}
          />
          <NumericField
            label="Прибавка к бицепсу"
            value={fit.bicepEase}
            min={20}
            max={140}
            step={2}
            withSlider
            onChange={(v) => updateFit('bicepEase', v)}
          />
          <NumericField
            label="Баланс переда (удлинение)"
            value={fit.frontHemDrop}
            min={0}
            max={45}
            step={1}
            withSlider
            onChange={(v) => updateFit('frontHemDrop', v)}
          />
          <NumericField
            label="Баланс плеча (на сутулость)"
            value={fit.shoulderShiftForward ?? 0}
            min={-15}
            max={25}
            step={1}
            withSlider
            onChange={(v) => updateFit('shoulderShiftForward', v)}
          />
          <NumericField
            label="Расширение горловины"
            value={fit.neckWidthExtra}
            min={0}
            max={45}
            step={1}
            withSlider
            onChange={(v) => updateFit('neckWidthExtra', v)}
          />
          <NumericField
            label="Глубина горловины переда"
            value={fit.frontNeckDepth}
            min={55}
            max={160}
            step={2}
            withSlider
            onChange={(v) => updateFit('frontNeckDepth', v)}
          />
          <NumericField
            label="Глубина горловины спинки"
            value={fit.backNeckDepth}
            min={12}
            max={55}
            step={1}
            withSlider
            onChange={(v) => updateFit('backNeckDepth', v)}
          />
          <NumericField
            label="Ширина бейки (готовый вид)"
            value={fit.neckbandFinishedWidth}
            min={12}
            max={40}
            step={1}
            withSlider
            onChange={(v) => updateFit('neckbandFinishedWidth', v)}
          />
          <NumericField
            label="Коэф. растяжения рибаны"
            value={fit.neckbandStretchFactor}
            min={0.72}
            max={0.95}
            step={0.01}
            unit="×"
            withSlider
            onChange={(v) => updateFit('neckbandStretchFactor', v)}
          />
          <NumericField
            label="Целевая посадка оката"
            value={fit.sleeveCapEasePercent}
            min={0}
            max={3.5}
            step={0.1}
            unit="%"
            withSlider
            onChange={(v) => updateFit('sleeveCapEasePercent', v)}
          />
        </CollapsibleSection>

        {/* 3. Секция: Припуски и печать A4 */}
        <CollapsibleSection
          title="Припуски и печать A4"
          subtitle="Швы, подгибка, поля принтера и слои"
          defaultOpen={false}
        >
          <NumericField
            label="Припуск на стачивание"
            value={fit.seamAllowance}
            min={0}
            max={20}
            step={1}
            withSlider
            onChange={(v) => updateFit('seamAllowance', v)}
          />
          <NumericField
            label="Припуск на подгибку низа"
            value={fit.hemAllowance}
            min={0}
            max={45}
            step={1}
            withSlider
            onChange={(v) => updateFit('hemAllowance', v)}
          />
          <NumericField
            label="Непечатное поле A4"
            value={printOptions.marginMm}
            min={5}
            max={25}
            step={1}
            withSlider
            onChange={(v) =>
              onChangePrintOptions({ ...printOptions, marginMm: v })
            }
          />
          <NumericField
            label="Нахлест склейки листов"
            value={printOptions.overlapMm}
            min={0}
            max={20}
            step={1}
            withSlider
            onChange={(v) =>
              onChangePrintOptions({ ...printOptions, overlapMm: v })
            }
          />

          <div className="space-y-1.5 border-t border-slate-100 pt-2 text-xs text-slate-700">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={layers.showA4Grid}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onChangeLayers({ ...layers, showA4Grid: checked });
                  onChangePrintOptions({ ...printOptions, showA4Grid: checked });
                }}
              />
              <span>Сетка листов A4</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={layers.showSeamAllowance}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onChangeLayers({ ...layers, showSeamAllowance: checked });
                  onChangePrintOptions({
                    ...printOptions,
                    includeSeamAllowance: checked,
                  });
                }}
              />
              <span>Включить припуски на швы</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={layers.showBezierDebug}
                onChange={(e) =>
                  onChangeLayers({ ...layers, showBezierDebug: e.target.checked })
                }
              />
              <span>Отладка контрольных точек Безье</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={layers.showAnnotations}
                onChange={(e) =>
                  onChangeLayers({ ...layers, showAnnotations: e.target.checked })
                }
              />
              <span>Размеры, долевая и надсечки</span>
            </label>
          </div>
        </CollapsibleSection>
      </div>
    </aside>
  );
}
