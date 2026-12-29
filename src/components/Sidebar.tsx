import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type {
  EnvelopeNeckFinish,
  FabricPresetId,
  HighlightZone,
  MeasurementInputMode,
  NecklineShape,
  PatternMetrics,
  PrintOptions,
  ShoulderConstruction,
  SilhouetteMode,
  SleeveStyle,
  TileGrid,
  TshirtFitOptions,
  TshirtMeasurements,
} from '../core/types';
import { countActiveCurveOverrides } from '../core/geometry/curveOverrides';
import { clamp } from '../core/geometry/math';
import { solveNeckForTargetFoldedCm } from '../core/patterns/tshirt/neckSolver';
import {
  measurementsMmToTsotshlCm,
  type TsotshlMeasurementsCm,
  tsotshlCmToMeasurementsMm,
} from '../core/patterns/tshirt/tsotshl';
import { FABRIC_PRESETS } from '../data/presets';
import type { SavedPatternProfile } from '../data/profiles';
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
  activePreset: 'xxxl' | 'my_size' | 'baby_62' | 'custom';
  isExportingPattern: boolean;
  isExportingCalibration: boolean;
  onChangeMeasurements: (next: TshirtMeasurements) => void;
  onChangeFit: (next: TshirtFitOptions) => void;
  onChangePrintOptions: (next: PrintOptions) => void;
  onChangeLayers: (next: ViewportLayers) => void;
  onSelectPreset: (preset: 'xxxl' | 'my_size' | 'baby_62') => void;
  onResetToDefault: () => void;
  onCopyShareLink: () => void;
  shareCopied: boolean;
  profiles: SavedPatternProfile[];
  onSaveProfile: (name: string) => void;
  onLoadProfile: (profile: SavedPatternProfile) => void;
  onDeleteProfile: (id: string) => void;
  onExportProfilesJson: () => void;
  onImportProfilesJson: (rawJson: string) => void;
  onHighlightZone?: (zone: HighlightZone) => void;
  onResetAllCurves?: () => void;
  onDownloadPatternPdf: () => void;
  onDownloadCalibrationPdf: () => void;
}

const HighlightZoneContext = createContext<((zone: HighlightZone) => void) | undefined>(
  undefined,
);

function inferZoneFromLabel(label: string): HighlightZone {
  if (label.includes('Шс')) return 'backWidth';
  if (label.includes('ШгII')) return 'frontWidth';
  if (label.includes('груди') || label.includes('СгIII')) return 'chest';
  if (label.includes('талии') || label.includes('животу') || label.includes('Ст ')) return 'waist';
  if (label.includes('бедер') || label.includes('Сб ')) return 'hip';
  if (
    label.includes('шеи') ||
    label.includes('Сш') ||
    label.includes('горловины') ||
    label.includes('Углубление переда') ||
    label.includes('бейки') ||
    label.includes('рибаны')
  ) {
    return 'neck';
  }
  if (
    label.includes('плеч') ||
    label.includes('Шп') ||
    label.includes('Впк')
  ) {
    return 'shoulder';
  }
  if (label.includes('бицепс') || label.includes('Оп ')) return 'bicep';
  if (label.includes('рукава') || label.includes('Др ')) return 'sleeveLength';
  if (label.includes('проймы') || label.includes('Впрз') || label.includes('оката')) {
    return 'armscye';
  }
  if (label.includes('Баланс переда') || label.includes('ДтпII')) return 'frontDrop';
  if (label.includes('Длина изделия') || label.includes('Ди ') || label.includes('ДтсII')) {
    return 'length';
  }
  if (label.includes('подгибку')) return 'hemAllowance';
  if (label.includes('стачивание')) return 'seamAllowance';
  return null;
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
  const onHighlightZone = useContext(HighlightZoneContext);
  const zone = inferZoneFromLabel(label);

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
    <div
      className="space-y-1 rounded px-1 py-0.5 transition hover:bg-amber-50/60"
      onMouseEnter={() => zone && onHighlightZone?.(zone)}
      onMouseLeave={() => {
        if (!isFocused) onHighlightZone?.(null);
      }}
    >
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
            onFocus={() => {
              setIsFocused(true);
              if (zone) onHighlightZone?.(zone);
            }}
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
              onHighlightZone?.(null);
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
  profiles,
  onSaveProfile,
  onLoadProfile,
  onDeleteProfile,
  onExportProfilesJson,
  onImportProfilesJson,
  onHighlightZone,
  onResetAllCurves,
  onDownloadPatternPdf,
  onDownloadCalibrationPdf,
}: SidebarProps) {
  // По умолчанию всегда включен стандартный режим ввода мерок в мм
  const [inputMode, setInputMode] = useState<MeasurementInputMode>('standard_mm');
  const [tsotshlCm, setTsotshlCm] = useState<TsotshlMeasurementsCm>(() =>
    measurementsMmToTsotshlCm(measurements, fit),
  );
  const [exactShoulderArc, setExactShoulderArc] = useState(true);
  const [recommendedDropMm, setRecommendedDropMm] = useState<number>(fit.frontHemDrop);

  // Профили клиентов
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [profileNameDraft, setProfileNameDraft] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Синхронизируем ЦОТШЛ-поля при внешнем переключении пресета или загрузке профиля
  useEffect(() => {
    setTsotshlCm((prev) =>
      measurementsMmToTsotshlCm(measurements, fit, { dts2: prev.dts2 }),
    );
  }, [measurements, fit.frontHemDrop]);

  const handleSwitchInputMode = (nextMode: MeasurementInputMode) => {
    if (nextMode === 'tsotshl_cm') {
      const converted = measurementsMmToTsotshlCm(measurements, fit, {
        dts2: tsotshlCm.dts2,
      });
      setTsotshlCm(converted);
      const check = tsotshlCmToMeasurementsMm(converted);
      setExactShoulderArc(check.exactShoulderArc);
      setRecommendedDropMm(check.recommendedFrontHemDropMm);
    }
    setInputMode(nextMode);
  };

  const updateTsotshlField = <K extends keyof TsotshlMeasurementsCm>(
    key: K,
    val: TsotshlMeasurementsCm[K],
  ) => {
    const nextCm: TsotshlMeasurementsCm = { ...tsotshlCm, [key]: val };
    setTsotshlCm(nextCm);
    const converted = tsotshlCmToMeasurementsMm(nextCm);
    setExactShoulderArc(converted.exactShoulderArc);
    setRecommendedDropMm(converted.recommendedFrontHemDropMm);
    onChangeMeasurements(converted.measurements);
  };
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
    const isBabyFabric = found.id === 'baby_cotton';
    onChangeFit({
      ...fit,
      fabricPreset: found.id,
      chestEase: found.chestEase,
      bellyEase: found.bellyEase,
      bicepEase: found.bicepEase,
      neckbandStretchFactor: found.neckbandStretchFactor,
      sleeveCapEasePercent: found.sleeveCapEasePercent,
      ...(isBabyFabric
        ? {
            seamAllowance: 7,
            hemAllowance: 15,
            neckbandFinishedWidth: 12,
          }
        : {}),
    });
  };

  const currentSilhouette: SilhouetteMode = fit.silhouetteMode ?? 'straight';
  const currentNeckShape: NecklineShape = fit.necklineShape ?? 'crew';
  const currentSleeveStyle: SleeveStyle = fit.sleeveStyle ?? 'short';
  const currentShoulderMode: ShoulderConstruction =
    fit.shoulderConstruction ?? 'fold';
  const currentEnvelopeFinish: EnvelopeNeckFinish =
    fit.envelopeNeckFinish ?? 'binding';
  const currentEnvelopeOverlapMm = fit.envelopeOverlapMm ?? 18;
  const currentEnvelopeBindingWidthMm = fit.envelopeBindingWidthMm ?? 32;
  const isBabyScale =
    activePreset === 'baby_62' || measurements.chest < 650;
  const hasManualArmscye = measurements.armscyeDepth !== undefined;
  const baseUrl = import.meta.env.BASE_URL || '/';
  const currentFoldedSeamCm = Number((metrics.totalNeckMm / 20).toFixed(1));
  const [targetNeckCmInput, setTargetNeckCmInput] = useState<string>(
    String(currentFoldedSeamCm),
  );

  const minShoulderMargin = measurements.shoulderWidth >= 320 ? 35 : 22;
  const seamHalfWidthEstMm = Math.min(
    measurements.shoulderWidth / 2 - minShoulderMargin,
    measurements.neck / 6 + fit.neckWidthExtra,
  );
  const finishedNeckWidthCm = Math.max(
    0,
    (2 * (seamHalfWidthEstMm - fit.neckbandFinishedWidth)) / 10,
  );
  const finishedFrontDepthCm = Math.max(
    0,
    (fit.frontNeckDepth - fit.neckbandFinishedWidth) / 10,
  );
  const frontDropFromBackCm = Math.max(
    0,
    (fit.frontNeckDepth - fit.backNeckDepth) / 10,
  );
  const effectiveHeadMm =
    measurements.headCircumference !== undefined &&
    measurements.headCircumference > 0
      ? measurements.headCircumference
      : measurements.chest < 750
        ? Math.round(measurements.neck * 1.82)
        : undefined;
  const minComfortNeckMm =
    effectiveHeadMm !== undefined
      ? effectiveHeadMm * 0.9
      : Math.max(520, measurements.neck + 80);
  const isNeckTooTight =
    currentShoulderMode !== 'left_shoulder_snaps' &&
    metrics.totalNeckMm < minComfortNeckMm;

  useEffect(() => {
    setTargetNeckCmInput(String(currentFoldedSeamCm));
  }, [currentFoldedSeamCm]);

  const handleApplyTargetNeckCm = () => {
    const parsed = Number(targetNeckCmInput.replace(',', '.'));
    if (!Number.isFinite(parsed)) return;
    const solved = solveNeckForTargetFoldedCm(measurements, fit, parsed);
    onChangeFit({
      ...fit,
      neckWidthExtra: solved.neckWidthExtra,
      frontNeckDepth: solved.frontNeckDepth,
      backNeckDepth: solved.backNeckDepth,
    });
  };

  return (
    <HighlightZoneContext.Provider value={onHighlightZone}>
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
            v1.5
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

          {/* Быстрый выбор базового пресета (взрослые + детский рост 62 см) */}
          <div className="space-y-1.5 pt-0.5">
            <div className="grid grid-cols-2 gap-1.5">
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
            <button
              type="button"
              onClick={() => onSelectPreset('baby_62')}
              className={`flex w-full cursor-pointer items-center justify-center gap-1.5 rounded border px-2 py-1.5 text-[11.5px] font-semibold transition ${
                activePreset === 'baby_62'
                  ? 'border-rose-700 bg-rose-600 text-white shadow-2xs'
                  : 'border-rose-200 bg-rose-50/70 text-rose-900 hover:bg-rose-100'
              }`}
            >
              <span>👶 Ребёнок 62 см (1–3 мес.) • кнопки на плече</span>
            </button>
          </div>
          {/* Справка портного, профили JSON и шеринг ссылкой */}
          <div className="grid grid-cols-3 gap-1.5">
            <a
              href={`${baseUrl}help-manual/index.html`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-[11px] font-semibold text-amber-900 transition hover:bg-amber-100"
            >
              <span>📖 Справка</span>
            </a>
            <button
              type="button"
              onClick={() => setProfilesOpen((prev) => !prev)}
              className={`cursor-pointer rounded-md border px-2 py-1.5 text-[11px] font-semibold transition ${
                profilesOpen
                  ? 'border-blue-600 bg-blue-50 text-blue-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              📁 Профили ({profiles.length})
            </button>
            <button
              type="button"
              onClick={onCopyShareLink}
              title="Скопировать ссылку с текущими мерками и настройками"
              className="cursor-pointer rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50"
            >
              {shareCopied ? '✓ Ссылка!' : '🔗 Ссылка'}
            </button>
          </div>

          {/* Выдвижная панель управления карточками профилей и экспортом/импортом JSON */}
          {profilesOpen && (
            <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs">
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={profileNameDraft}
                  onChange={(e) => setProfileNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && profileNameDraft.trim()) {
                      onSaveProfile(profileNameDraft);
                      setProfileNameDraft('');
                    }
                  }}
                  placeholder="Имя (напр. Жена — кулирка)"
                  className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    onSaveProfile(profileNameDraft || 'Мой профиль');
                    setProfileNameDraft('');
                  }}
                  className="shrink-0 cursor-pointer rounded bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                >
                  Сохранить
                </button>
              </div>

              {profiles.length > 0 ? (
                <div className="max-h-32 space-y-1 overflow-y-auto">
                  {profiles.map((prof) => (
                    <div
                      key={prof.id}
                      className="flex items-center justify-between gap-1 rounded border border-slate-200 bg-white px-2 py-1"
                    >
                      <button
                        type="button"
                        onClick={() => onLoadProfile(prof)}
                        className="min-w-0 flex-1 cursor-pointer truncate text-left font-medium text-slate-800 hover:text-blue-700"
                        title={`Загрузить профиль «${prof.name}» (${prof.updatedAt})`}
                      >
                        {prof.name}
                      </button>
                      <span className="shrink-0 font-mono text-[10px] text-slate-400">
                        {Math.round(prof.measurements.chest / 10)}/
                        {Math.round(prof.measurements.hip / 10)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteProfile(prof.id)}
                        title="Удалить профиль"
                        className="ml-1 cursor-pointer px-1 font-bold text-slate-400 hover:text-rose-600"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-slate-500">
                  Сохранённых карточек пока нет — введите имя выше или загрузите `.json`.
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5 border-t border-slate-200 pt-1.5">
                <button
                  type="button"
                  onClick={onExportProfilesJson}
                  className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  ⬇ Скачать .json
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  ⬆ Загрузить .json
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === 'string') {
                        onImportProfilesJson(reader.result);
                      }
                    };
                    reader.readAsText(file);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Прокручиваемая область метрик и настроек */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
        <MetricsPanel
          metrics={metrics}
          tileGrid={tileGrid}
          targetEasePercent={fit.sleeveCapEasePercent}
          isNeckTight={isNeckTooTight}
          headCircumferenceMm={effectiveHeadMm}
        />

        {isBabyScale && (
          <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50/60 p-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-rose-950">
              <span>Детский крой (рост 62 см)</span>
              <span className="font-mono text-[11px] text-rose-700">
                рукав {measurements.sleeveLength} мм
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onChangeMeasurements({ ...measurements, sleeveLength: 85 });
                  if (fit.sleeveStyle && fit.sleeveStyle !== 'short') {
                    updateFit('sleeveStyle', 'short');
                  }
                }}
                className={`cursor-pointer rounded px-2 py-1.5 text-xs font-semibold transition ${
                  measurements.sleeveLength < 150
                    ? 'bg-rose-600 text-white shadow-2xs'
                    : 'border border-rose-200 bg-white text-rose-900 hover:bg-rose-100'
                }`}
              >
                Короткий (85 мм)
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeMeasurements({ ...measurements, sleeveLength: 205 });
                  if (fit.sleeveStyle && fit.sleeveStyle !== 'short') {
                    updateFit('sleeveStyle', 'short');
                  }
                }}
                className={`cursor-pointer rounded px-2 py-1.5 text-xs font-semibold transition ${
                  measurements.sleeveLength >= 150
                    ? 'bg-rose-600 text-white shadow-2xs'
                    : 'border border-rose-200 bg-white text-rose-900 hover:bg-rose-100'
                }`}
              >
                Длинный (205 мм)
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1 border-t border-rose-200/70 pt-1.5">
              {(
                [
                  ['left_shoulder_snaps', 'Кнопки'],
                  ['envelope', 'Амер. пройма'],
                  ['fold', 'Со сгибом'],
                ] as const
              ).map(([mode, title]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => updateFit('shoulderConstruction', mode)}
                  className={`cursor-pointer rounded px-1.5 py-1 text-[11px] font-semibold transition ${
                    currentShoulderMode === mode
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'border border-rose-200 bg-white text-rose-900 hover:bg-rose-100'
                  }`}
                >
                  {title}
                </button>
              ))}
            </div>
          </div>
        )}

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

        {/* Блок моделирования горловины (форма + 3 ползунка + контроль периметра шва и готовой глубины) */}
        <CollapsibleSection
          title="Моделирование горловины"
          subtitle={`Шов ${metrics.totalNeckMm.toFixed(0)} мм (${currentFoldedSeamCm.toFixed(1)} см вдвое) • спереди ${finishedFrontDepthCm.toFixed(1)} см`}
          defaultOpen={true}
        >
          <div>
            <div className="mb-1 text-[11px] font-semibold text-slate-700">
              Форма выреза горловины
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['crew', 'Круглая'],
                  ['v_neck', 'V-вырез'],
                  ['boat', 'Лодочка'],
                ] as const
              ).map(([shape, title]) => (
                <button
                  key={shape}
                  type="button"
                  onClick={() => updateFit('necklineShape', shape)}
                  className={`cursor-pointer rounded px-2 py-1.5 text-xs font-medium transition ${
                    currentNeckShape === shape
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {title}
                </button>
              ))}
            </div>
          </div>

          <div
            className={`rounded-md border p-2 text-[11px] ${
              isNeckTooTight
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
            }`}
          >
            <div className="flex items-center justify-between font-semibold">
              <span>Периметр шва горловины:</span>
              <span className="font-mono">
                {metrics.totalNeckMm.toFixed(0)} мм ({currentFoldedSeamCm.toFixed(1)} см вдвое)
              </span>
            </div>
            <div className="mt-0.5 flex items-center justify-between text-[10.5px] opacity-90">
              <span>Готовое окно (бейка {fit.neckbandFinishedWidth} мм):</span>
              <span className="font-mono font-medium">
                шир. {finishedNeckWidthCm.toFixed(1)} см
              </span>
            </div>
            <div className="mt-0.5 flex items-center justify-between text-[10.5px] opacity-90">
              <span>Глубина переда (готовая):</span>
              <span className="font-mono font-medium">
                от ВТП {finishedFrontDepthCm.toFixed(1)} см (от спинки {frontDropFromBackCm.toFixed(1)} см)
              </span>
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-semibold text-slate-700">
              Конструкция плеча
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['fold', 'Со сгибом'],
                  ['left_shoulder_snaps', 'Кнопки'],
                  ['envelope', 'Амер. пройма'],
                ] as const
              ).map(([mode, title]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => updateFit('shoulderConstruction', mode)}
                  className={`cursor-pointer rounded px-1.5 py-1.5 text-[11px] font-semibold transition ${
                    currentShoulderMode === mode
                      ? mode === 'envelope'
                        ? 'bg-violet-600 text-white shadow-2xs'
                        : mode === 'left_shoulder_snaps'
                          ? 'bg-rose-600 text-white shadow-2xs'
                          : 'bg-slate-900 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {title}
                </button>
              ))}
            </div>
          </div>

          {currentShoulderMode === 'envelope' && (
            <div className="space-y-2 rounded-md border border-violet-200 bg-violet-50/60 p-2.5">
              <NumericField
                label={`Нахлёст проймы (зона ${2 * currentEnvelopeOverlapMm} мм)`}
                value={currentEnvelopeOverlapMm}
                min={12}
                max={25}
                step={1}
                withSlider
                onChange={(v) => updateFit('envelopeOverlapMm', v)}
              />

              <div>
                <div className="mb-1 text-[11px] font-semibold text-violet-950">
                  Обработка срезов горловины
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    onClick={() => updateFit('envelopeNeckFinish', 'binding')}
                    className={`cursor-pointer rounded px-2 py-1 text-[11px] font-semibold transition ${
                      currentEnvelopeFinish === 'binding'
                        ? 'bg-violet-700 text-white shadow-2xs'
                        : 'border border-violet-200 bg-white text-violet-950 hover:bg-violet-100'
                    }`}
                  >
                    Окантовка (0 мм)
                  </button>
                  <button
                    type="button"
                    onClick={() => updateFit('envelopeNeckFinish', 'neckband')}
                    className={`cursor-pointer rounded px-2 py-1 text-[11px] font-semibold transition ${
                      currentEnvelopeFinish === 'neckband'
                        ? 'bg-violet-700 text-white shadow-2xs'
                        : 'border border-violet-200 bg-white text-violet-950 hover:bg-violet-100'
                    }`}
                  >
                    Бейка ({fit.seamAllowance} мм)
                  </button>
                </div>
              </div>

              {currentEnvelopeFinish === 'binding' && (
                <NumericField
                  label="Ширина полосы окантовки"
                  value={currentEnvelopeBindingWidthMm}
                  min={26}
                  max={40}
                  step={1}
                  withSlider
                  onChange={(v) => updateFit('envelopeBindingWidthMm', v)}
                />
              )}
            </div>
          )}

          <NumericField
            label="Расширение горловины"
            value={fit.neckWidthExtra}
            min={0}
            max={85}
            step={0.5}
            withSlider
            onChange={(v) => updateFit('neckWidthExtra', v)}
          />
          <NumericField
            label={`Углубление переда (гот. ${finishedFrontDepthCm.toFixed(1)} см)`}
            value={fit.frontNeckDepth}
            min={25}
            max={200}
            step={1}
            withSlider
            onChange={(v) => updateFit('frontNeckDepth', v)}
          />
          <NumericField
            label="Ширина бейки (готовая)"
            value={fit.neckbandFinishedWidth}
            min={8}
            max={40}
            step={1}
            withSlider
            onChange={(v) => updateFit('neckbandFinishedWidth', v)}
          />

          <div className="flex items-center gap-1.5 rounded border border-blue-200 bg-blue-50/70 px-2 py-1.5">
            <span className="text-[11px] font-medium text-blue-950">
              Подгон шва вдвое:
            </span>
            <input
              type="number"
              step="0.5"
              min="12"
              max="40"
              value={targetNeckCmInput}
              onChange={(e) => setTargetNeckCmInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleApplyTargetNeckCm();
              }}
              className="w-16 rounded border border-blue-300 bg-white px-1.5 py-0.5 text-right font-mono text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
            />
            <span className="text-[11px] text-blue-900">см</span>
            <button
              type="button"
              onClick={handleApplyTargetNeckCm}
              className="ml-auto cursor-pointer rounded bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white transition hover:bg-blue-700"
            >
              Подогнать
            </button>
          </div>
        </CollapsibleSection>

        {/* Блок моделирования узлов фасона (Этап 8.3: рукав 3/4 и манжета + Оз, карман, разрезы, вытачка) */}
        <CollapsibleSection
          title="Рукав и детали фасона"
          subtitle={`${
            currentSleeveStyle === 'long_cuff'
              ? 'Длинный с манжетой'
              : currentSleeveStyle === 'three_quarter'
                ? 'Рукав 3/4'
                : 'Короткий рукав'
          }${fit.chestPocket ? ' • карман' : ''}${
            (fit.sideSlitHeightMm ?? 0) >= 10 ? ` • разрез ${fit.sideSlitHeightMm} мм` : ''
          }${
            (fit.bustDartDepthMm ?? 0) >= 4 ? ` • вытачка ${fit.bustDartDepthMm} мм` : ''
          }`}
          defaultOpen={false}
        >
          <div>
            <div className="mb-1 text-[11px] font-semibold text-slate-700">
              Длина и оформление рукава
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['short', 'Короткий'],
                  ['three_quarter', 'Рукав 3/4'],
                  ['long_cuff', 'С манжетой'],
                ] as const
              ).map(([st, title]) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => updateFit('sleeveStyle', st)}
                  className={`cursor-pointer rounded px-2 py-1.5 text-xs font-medium transition ${
                    currentSleeveStyle === st
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {title}
                </button>
              ))}
            </div>
          </div>

          {currentSleeveStyle !== 'short' && (
            <div className="space-y-2 rounded border border-slate-200 bg-slate-50 p-2">
              {inputMode === 'tsotshl_cm' ? (
                <NumericField
                  label="Оз (обхват запястья)"
                  value={tsotshlCm.oz ?? Number(((measurements.wrist ?? 190) / 10).toFixed(1))}
                  min={13}
                  max={32}
                  step={0.5}
                  unit="см"
                  onChange={(v) => updateTsotshlField('oz', v)}
                />
              ) : (
                <NumericField
                  label="Обхват запястья (Оз)"
                  value={measurements.wrist ?? 190}
                  min={130}
                  max={320}
                  step={2}
                  showCmHint
                  onChange={(v) => updateMeasurement('wrist', v)}
                />
              )}
              {currentSleeveStyle === 'long_cuff' && (
                <NumericField
                  label="Высота манжеты (готовая)"
                  value={fit.cuffFinishedHeight ?? 55}
                  min={25}
                  max={110}
                  step={5}
                  withSlider
                  onChange={(v) => updateFit('cuffFinishedHeight', v)}
                />
              )}
            </div>
          )}

          <label className="flex cursor-pointer items-center justify-between rounded border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-800">
            <span>Накладной нагрудный карман</span>
            <input
              type="checkbox"
              checked={Boolean(fit.chestPocket)}
              onChange={(e) => updateFit('chestPocket', e.target.checked)}
            />
          </label>

          <NumericField
            label="Боковые разрезы внизу"
            value={fit.sideSlitHeightMm ?? 0}
            min={0}
            max={140}
            step={5}
            withSlider
            onChange={(v) => updateFit('sideSlitHeightMm', v)}
          />

          <NumericField
            label="Нагрудная вытачка (из бока)"
            value={fit.bustDartDepthMm ?? 0}
            min={0}
            max={55}
            step={2}
            withSlider
            onChange={(v) => updateFit('bustDartDepthMm', v)}
          />
          {(fit.bustDartDepthMm ?? 0) >= 4 && (
            <div className="text-[10.5px] text-slate-500">
              Низ полочки автоматически удлинён на раствор вытачки ({fit.bustDartDepthMm} мм) для точного совпадения бокового шва со спинкой после стачивания.
            </div>
          )}
        </CollapsibleSection>

        {/* 1. Секция: Мерки (с переключателем Стандартный мм <-> Школа 90-х см) */}
        <CollapsibleSection
          title={isBabyScale ? 'Мерки малыша (рост 62 см)' : 'Мерки фигуры'}
          subtitle={
            inputMode === 'standard_mm'
              ? 'Стандартный САПР-режим (полные обхваты в мм)'
              : 'Классическая школа 90-х ЦОТШЛ (полуобхваты в см)'
          }
          defaultOpen={true}
        >
          {/* Переключатель режима ввода мерок */}
          <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => handleSwitchInputMode('standard_mm')}
              className={`cursor-pointer rounded px-2 py-1.5 text-[11.5px] font-semibold transition ${
                inputMode === 'standard_mm'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Стандартный (мм)
            </button>
            <button
              type="button"
              onClick={() => handleSwitchInputMode('tsotshl_cm')}
              className={`cursor-pointer rounded px-2 py-1.5 text-[11.5px] font-semibold transition ${
                inputMode === 'tsotshl_cm'
                  ? 'bg-amber-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Школа 90-х (см)
            </button>
          </div>

          {inputMode === 'standard_mm' ? (
            <>
              <NumericField
                label="Обхват груди (Ог)"
                value={measurements.chest}
                min={350}
                max={1700}
                step={5}
                showCmHint
                onChange={(v) => updateMeasurement('chest', v)}
              />
              <NumericField
                label="Обхват талии / живота (От)"
                value={measurements.waist}
                min={350}
                max={1750}
                step={5}
                showCmHint
                onChange={(v) => updateMeasurement('waist', v)}
              />
              <NumericField
                label="Обхват бедер (Об)"
                value={measurements.hip}
                min={350}
                max={1750}
                step={5}
                showCmHint
                onChange={(v) => updateMeasurement('hip', v)}
              />
              <NumericField
                label="Обхват шеи (Ош)"
                value={measurements.neck}
                min={180}
                max={600}
                step={2}
                showCmHint
                onChange={(v) => updateMeasurement('neck', v)}
              />
              {(isBabyScale || measurements.headCircumference !== undefined) && (
                <NumericField
                  label="Обхват головы (Огол, контр.)"
                  value={
                    measurements.headCircumference ??
                    Math.round(measurements.neck * 1.82)
                  }
                  min={300}
                  max={640}
                  step={5}
                  showCmHint
                  onChange={(v) => updateMeasurement('headCircumference', v)}
                />
              )}
              <NumericField
                label="Ширина плеч"
                value={measurements.shoulderWidth}
                min={160}
                max={680}
                step={2}
                showCmHint
                onChange={(v) => updateMeasurement('shoulderWidth', v)}
              />
              <NumericField
                label="Скос плеча"
                value={measurements.shoulderSlope}
                min={5}
                max={85}
                step={1}
                onChange={(v) => updateMeasurement('shoulderSlope', v)}
              />
              <NumericField
                label="Длина изделия от ВТП"
                value={measurements.garmentLength}
                min={220}
                max={1050}
                step={5}
                showCmHint
                onChange={(v) => updateMeasurement('garmentLength', v)}
              />
              <NumericField
                label="Обхват бицепса"
                value={measurements.bicep}
                min={110}
                max={600}
                step={2}
                showCmHint
                onChange={(v) => updateMeasurement('bicep', v)}
              />
              <NumericField
                label="Длина рукава (базовая)"
                value={measurements.sleeveLength}
                min={60}
                max={720}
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
                      min={80}
                      max={340}
                      step={2}
                      onChange={(v) => updateMeasurement('armscyeDepth', v)}
                    />
                  </div>
                ) : (
                  <div className="mt-1 text-[11px] text-slate-500">
                    Авто по бицепсу: {metrics.armscyeDepthMm.toFixed(1)} мм
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <NumericField
                label="СгIII (п/о груди 3-й)"
                value={tsotshlCm.sg3}
                min={17.5}
                max={85}
                step={0.5}
                unit="см"
                onChange={(v) => updateTsotshlField('sg3', v)}
              />
              <NumericField
                label="Ст (п/о талии / живота)"
                value={tsotshlCm.st}
                min={17.5}
                max={87.5}
                step={0.5}
                unit="см"
                onChange={(v) => updateTsotshlField('st', v)}
              />
              <NumericField
                label="Сб (п/о бедер)"
                value={tsotshlCm.sb}
                min={17.5}
                max={87.5}
                step={0.5}
                unit="см"
                onChange={(v) => updateTsotshlField('sb', v)}
              />
              <NumericField
                label="Сш (п/о шеи)"
                value={tsotshlCm.ssh}
                min={9}
                max={30}
                step={0.5}
                unit="см"
                onChange={(v) => updateTsotshlField('ssh', v)}
              />
              <NumericField
                label="Шп (ширина ската плеча)"
                value={tsotshlCm.shp}
                min={3.5}
                max={22}
                step={0.5}
                unit="см"
                onChange={(v) => updateTsotshlField('shp', v)}
              />
              <NumericField
                label="ДтсII (длина спинки до тал.)"
                value={tsotshlCm.dts2}
                min={14}
                max={55}
                step={0.5}
                unit="см"
                onChange={(v) => updateTsotshlField('dts2', v)}
              />
              <NumericField
                label="Впк (высота плеча косая)"
                value={tsotshlCm.vpk}
                min={14}
                max={58}
                step={0.5}
                unit="см"
                onChange={(v) => updateTsotshlField('vpk', v)}
              />

              <div
                className={`rounded border px-2.5 py-1.5 text-[11px] ${
                  exactShoulderArc
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                {exactShoulderArc
                  ? `✓ Засечка дуг Шп и Впк: плечи ${measurements.shoulderWidth} мм, скос ${measurements.shoulderSlope} мм`
                  : `ℹ Дуги Шп и Впк не пересекаются — взят средний скос ${measurements.shoulderSlope} мм`}
              </div>

              <NumericField
                label="ДтпII (длина переда до тал.)"
                value={tsotshlCm.dtp2}
                min={14}
                max={68}
                step={0.5}
                unit="см"
                onChange={(v) => updateTsotshlField('dtp2', v)}
              />
              {Math.abs(recommendedDropMm - fit.frontHemDrop) >= 2 && (
                <button
                  type="button"
                  onClick={() => updateFit('frontHemDrop', recommendedDropMm)}
                  className="w-full cursor-pointer rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                >
                  Применить баланс переда из Дтп−Дтс ({recommendedDropMm} мм)
                </button>
              )}

              <NumericField
                label="Оп (обхват верха руки)"
                value={tsotshlCm.op}
                min={11}
                max={60}
                step={0.5}
                unit="см"
                onChange={(v) => updateTsotshlField('op', v)}
              />
              <NumericField
                label="Ди (длина изделия от ВТП)"
                value={tsotshlCm.di}
                min={22}
                max={105}
                step={0.5}
                unit="см"
                onChange={(v) => updateTsotshlField('di', v)}
              />
              <NumericField
                label="Др (длина рукава)"
                value={tsotshlCm.dr}
                min={6}
                max={72}
                step={0.5}
                unit="см"
                onChange={(v) => updateTsotshlField('dr', v)}
              />

              {/* Впрз (высота проймы сзади) */}
              <div className="rounded border border-slate-200 bg-slate-50 p-2">
                <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-slate-700">
                  <span>Задать Впрз вручную</span>
                  <input
                    type="checkbox"
                    checked={tsotshlCm.vprz !== undefined}
                    onChange={(e) =>
                      updateTsotshlField(
                        'vprz',
                        e.target.checked
                          ? Math.round((metrics.armscyeDepthMm / 10) * 10) / 10
                          : undefined,
                      )
                    }
                  />
                </label>
                {tsotshlCm.vprz !== undefined && (
                  <div className="mt-2">
                    <NumericField
                      label="Впрз (глубина проймы)"
                      value={tsotshlCm.vprz}
                      min={8}
                      max={34}
                      step={0.2}
                      unit="см"
                      onChange={(v) => updateTsotshlField('vprz', v)}
                    />
                  </div>
                )}
              </div>

              {/* Опциональный учет Шс и ШгII в кривизне проймы */}
              <div className="rounded border border-amber-200 bg-amber-50/50 p-2">
                <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-slate-800">
                  <span>Учитывать Шс и ШгII в пройме</span>
                  <input
                    type="checkbox"
                    checked={tsotshlCm.shs !== undefined || tsotshlCm.shg2 !== undefined}
                    onChange={(e) => {
                      if (e.target.checked) {
                        const defaultShs = Math.round((tsotshlCm.sg3 * 0.33 + 1.5) * 2) / 2;
                        const defaultShg = Math.round((defaultShs - 1.2) * 2) / 2;
                        const next: TsotshlMeasurementsCm = {
                          ...tsotshlCm,
                          shs: defaultShs,
                          shg2: defaultShg,
                        };
                        setTsotshlCm(next);
                        onChangeMeasurements(tsotshlCmToMeasurementsMm(next).measurements);
                      } else {
                        const next: TsotshlMeasurementsCm = {
                          ...tsotshlCm,
                          shs: undefined,
                          shg2: undefined,
                        };
                        setTsotshlCm(next);
                        onChangeMeasurements(tsotshlCmToMeasurementsMm(next).measurements);
                      }
                    }}
                  />
                </label>
                {(tsotshlCm.shs !== undefined || tsotshlCm.shg2 !== undefined) && (
                  <div className="mt-2 space-y-2">
                    <NumericField
                      label="Шс (1/2 ширины спины)"
                      value={tsotshlCm.shs ?? 22}
                      min={15}
                      max={34}
                      step={0.5}
                      unit="см"
                      onChange={(v) => updateTsotshlField('shs', v)}
                    />
                    <NumericField
                      label="ШгII (1/2 ширины груди)"
                      value={tsotshlCm.shg2 ?? 20.5}
                      min={14}
                      max={33}
                      step={0.5}
                      unit="см"
                      onChange={(v) => updateTsotshlField('shg2', v)}
                    />
                  </div>
                )}
              </div>
            </>
          )}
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
            label="Глубина горловины спинки"
            value={fit.backNeckDepth}
            min={8}
            max={65}
            step={0.5}
            withSlider
            onChange={(v) => updateFit('backNeckDepth', v)}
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
            min={5}
            max={15}
            step={1}
            withSlider
            onChange={(v) => updateFit('seamAllowance', v)}
          />
          <NumericField
            label="Припуск на подгибку низа"
            value={fit.hemAllowance}
            min={10}
            max={35}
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
            <label className="flex cursor-pointer items-center gap-2 font-medium text-emerald-900">
              <input
                type="checkbox"
                checked={Boolean(printOptions.autoNest)}
                onChange={(e) =>
                  onChangePrintOptions({
                    ...printOptions,
                    autoNest: e.target.checked,
                  })
                }
              />
              <span>Экономия бумаги A4 (Auto-Nesting)</span>
            </label>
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
              <span>Живые рычаги кривых Безье</span>
            </label>
            {countActiveCurveOverrides(fit.curveOverrides) > 0 && onResetAllCurves && (
              <button
                type="button"
                onClick={onResetAllCurves}
                className="w-full cursor-pointer rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 transition hover:bg-amber-100"
              >
                ↺ Сбросить правки кривых ({countActiveCurveOverrides(fit.curveOverrides)})
              </button>
            )}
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
    </HighlightZoneContext.Provider>
  );
}
