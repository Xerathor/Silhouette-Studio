import { useEffect, useMemo, useState } from 'react';
import { type GhostSnapshot, PatternViewport } from './components/PatternViewport';
import { Sidebar, type ViewportLayers } from './components/Sidebar';
import { packPatternPieces } from './core/layout/packer';
import { generateTshirt } from './core/patterns/tshirt/generateTshirt';
import { buildTileGrid } from './core/pdf/tiler';
import type {
  HighlightZone,
  PrintOptions,
  TshirtFitOptions,
  TshirtMeasurements,
} from './core/types';
import {
  FIT_DEFAULT,
  MY_SIZE_FIT,
  MY_SIZE_PRESET,
  PRINT_DEFAULT,
  XXXL_DEFAULT,
} from './data/presets';
import {
  decodeStateFromUrlSearch,
  encodeStateToUrlHash,
  parsePersistedState,
  STORAGE_KEY,
  type PersistedAppState,
} from './data/persistence';
import {
  mergeImportedProfiles,
  parseProfilesListJson,
  PROFILES_STORAGE_KEY,
  type SavedPatternProfile,
  serializeProfilesForExport,
  upsertProfile,
} from './data/profiles';

function loadInitialState(): PersistedAppState | null {
  try {
    if (typeof window === 'undefined') return null;
    const fromUrl = decodeStateFromUrlSearch(window.location.search);
    if (fromUrl) return fromUrl;
    if (!window.localStorage) return null;
    return parsePersistedState(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

function triggerPdfDownload(pdfBytes: Uint8Array, fileName: string): void {
  const safeCopy = new Uint8Array(pdfBytes.byteLength);
  safeCopy.set(pdfBytes);
  const blob = new Blob([safeCopy.buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function App() {
  const initialSaved = useMemo(() => loadInitialState(), []);

  const [measurements, setMeasurements] = useState<TshirtMeasurements>(
    () => initialSaved?.measurements ?? { ...MY_SIZE_PRESET },
  );
  const [fit, setFit] = useState<TshirtFitOptions>(
    () => initialSaved?.fit ?? { ...MY_SIZE_FIT },
  );
  const [printOptions, setPrintOptions] = useState<PrintOptions>(
    () => initialSaved?.printOptions ?? { ...PRINT_DEFAULT },
  );
  const [layers, setLayers] = useState<ViewportLayers>(() => ({
    showA4Grid: initialSaved?.printOptions.showA4Grid ?? PRINT_DEFAULT.showA4Grid,
    showSeamAllowance:
      initialSaved?.printOptions.includeSeamAllowance ??
      PRINT_DEFAULT.includeSeamAllowance,
    showBezierDebug: false,
    showAnnotations: true,
  }));
  const [activePreset, setActivePreset] = useState<'xxxl' | 'my_size' | 'custom'>(
    () => initialSaved?.activePreset ?? 'my_size',
  );

  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const payload: PersistedAppState = {
          measurements,
          fit,
          printOptions,
          activePreset,
        };
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      }
    } catch {
      // Игнорируем ограничения записи localStorage
    }
  }, [measurements, fit, printOptions, activePreset]);
  const [isExportingPattern, setIsExportingPattern] = useState(false);
  const [isExportingCalibration, setIsExportingCalibration] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const [highlightedZone, setHighlightedZone] = useState<HighlightZone>(null);
  const [ghostSnapshot, setGhostSnapshot] = useState<GhostSnapshot | null>(null);
  const [profiles, setProfiles] = useState<SavedPatternProfile[]>(() => {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return [];
      return parseProfilesListJson(window.localStorage.getItem(PROFILES_STORAGE_KEY));
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
      }
    } catch {
      // ignore storage quota errors
    }
  }, [profiles]);

  const handleSaveProfile = (name: string) => {
    setProfiles((prev) =>
      upsertProfile(prev, name, { measurements, fit, printOptions }),
    );
  };

  const handleLoadProfile = (profile: SavedPatternProfile) => {
    setMeasurements({ ...profile.measurements });
    setFit({ ...profile.fit });
    setPrintOptions({ ...profile.printOptions });
    setLayers((prev) => ({
      ...prev,
      showA4Grid: profile.printOptions.showA4Grid,
      showSeamAllowance: profile.printOptions.includeSeamAllowance,
    }));
    setActivePreset('custom');
  };

  const handleDeleteProfile = (id: string) => {
    setProfiles((prev) => prev.filter((p) => p.id !== id));
  };

  const handleExportProfilesJson = () => {
    const jsonText = serializeProfilesForExport(profiles, {
      name: activePreset === 'my_size' ? 'Мой размер' : 'Текущая выкройка',
      state: { measurements, fit, printOptions },
    });
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `silhouette-studio-profiles-${generatedDate}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleImportProfilesJson = (rawJson: string) => {
    const imported = parseProfilesListJson(rawJson);
    if (imported.length === 0) {
      setExportError('Не удалось распознать профили в выбранном JSON-файле');
      return;
    }
    setExportError(null);
    setProfiles((prev) => mergeImportedProfiles(prev, imported));
    handleLoadProfile(imported[0]);
  };

  const handleCopyShareLink = async () => {
    try {
      const token = encodeStateToUrlHash({
        measurements,
        fit,
        printOptions,
        activePreset,
      });
      const url = `${window.location.origin}${window.location.pathname}?p=${token}`;
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    } catch {
      setExportError('Не удалось скопировать ссылку в буфер обмена');
    }
  };

  const generatedDate = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const sizeLabel = activePreset === 'my_size' ? 'XXXL (MY_SIZE)' : 'XXXL';

  const { bundle, canvas, tileGrid } = useMemo(() => {
    const generated = generateTshirt(measurements, fit, {
      sizeLabel,
      generatedDate,
    });
    const packed = packPatternPieces(generated.pieces, {
      gapMm: 24,
      printOptions,
    });
    const grid = buildTileGrid(packed, printOptions);
    return {
      bundle: generated,
      canvas: packed,
      tileGrid: grid,
    };
  }, [measurements, fit, printOptions, sizeLabel, generatedDate]);

  const handleToggleLayer = (key: keyof ViewportLayers) => {
    setLayers((prev) => {
      const nextVal = !prev[key];
      const nextLayers = { ...prev, [key]: nextVal };
      if (key === 'showA4Grid') {
        setPrintOptions((po) => ({ ...po, showA4Grid: nextVal }));
      } else if (key === 'showSeamAllowance') {
        setPrintOptions((po) => ({ ...po, includeSeamAllowance: nextVal }));
      }
      return nextLayers;
    });
  };

  const handleSelectPreset = (preset: 'xxxl' | 'my_size') => {
    if (preset === 'my_size') {
      setMeasurements({ ...MY_SIZE_PRESET });
      setFit((prev) => ({
        ...prev,
        chestEase: MY_SIZE_FIT.chestEase,
        bellyEase: MY_SIZE_FIT.bellyEase,
        frontHemDrop: MY_SIZE_FIT.frontHemDrop,
        neckWidthExtra: MY_SIZE_FIT.neckWidthExtra,
        frontNeckDepth: MY_SIZE_FIT.frontNeckDepth,
        backNeckDepth: MY_SIZE_FIT.backNeckDepth,
        neckbandFinishedWidth: MY_SIZE_FIT.neckbandFinishedWidth,
        neckbandStretchFactor: MY_SIZE_FIT.neckbandStretchFactor,
        silhouetteMode: MY_SIZE_FIT.silhouetteMode,
      }));
    } else {
      setMeasurements({ ...XXXL_DEFAULT });
      setFit((prev) => ({
        ...prev,
        chestEase: FIT_DEFAULT.chestEase,
        bellyEase: FIT_DEFAULT.bellyEase,
        frontHemDrop: FIT_DEFAULT.frontHemDrop,
        neckWidthExtra: FIT_DEFAULT.neckWidthExtra,
        frontNeckDepth: FIT_DEFAULT.frontNeckDepth,
        backNeckDepth: FIT_DEFAULT.backNeckDepth,
        neckbandFinishedWidth: FIT_DEFAULT.neckbandFinishedWidth,
        neckbandStretchFactor: FIT_DEFAULT.neckbandStretchFactor,
        silhouetteMode: FIT_DEFAULT.silhouetteMode,
      }));
    }
    setActivePreset(preset);
  };

  const handleResetToDefault = () => {
    setMeasurements({ ...XXXL_DEFAULT });
    setFit({ ...FIT_DEFAULT });
    setPrintOptions({ ...PRINT_DEFAULT });
    setLayers({
      showA4Grid: PRINT_DEFAULT.showA4Grid,
      showSeamAllowance: PRINT_DEFAULT.includeSeamAllowance,
      showBezierDebug: false,
      showAnnotations: true,
    });
    setActivePreset('xxxl');
    setExportError(null);
  };

  const handleDownloadPatternPdf = async () => {
    try {
      setExportError(null);
      setIsExportingPattern(true);
      const { exportPatternPdf } = await import('./core/pdf/exportPdf');
      const { pdfBytes } = await exportPatternPdf({
        canvas,
        printOptions,
        measurements,
        fit,
        metrics: bundle.metrics,
        title: 'Базовая трикотажная футболка',
        sizeLabel,
        generatedDate,
      });
      triggerPdfDownload(
        pdfBytes,
        `tshirt-${activePreset === 'my_size' ? 'my-size' : 'xxxl'}-A4-1to1.pdf`,
      );
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Ошибка при экспорте PDF лекал',
      );
    } finally {
      setIsExportingPattern(false);
    }
  };

  const handleDownloadCalibrationPdf = async () => {
    try {
      setExportError(null);
      setIsExportingCalibration(true);
      const { exportCalibrationPdf } = await import('./core/pdf/exportCalibration');
      const { pdfBytes } = await exportCalibrationPdf(printOptions);
      triggerPdfDownload(pdfBytes, 'calibration-test-300x300mm-A4.pdf');
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'Ошибка при генерации тестового квадрата 30×30 см',
      );
    } finally {
      setIsExportingCalibration(false);
    }
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-100 text-slate-900">
      <Sidebar
        measurements={measurements}
        fit={fit}
        printOptions={printOptions}
        layers={layers}
        metrics={bundle.metrics}
        tileGrid={tileGrid}
        activePreset={activePreset}
        isExportingPattern={isExportingPattern}
        isExportingCalibration={isExportingCalibration}
        onChangeMeasurements={(next) => {
          setMeasurements(next);
          setActivePreset('custom');
        }}
        onChangeFit={setFit}
        onChangePrintOptions={setPrintOptions}
        onChangeLayers={setLayers}
        onSelectPreset={handleSelectPreset}
        onResetToDefault={handleResetToDefault}
        onCopyShareLink={handleCopyShareLink}
        shareCopied={shareCopied}
        profiles={profiles}
        onSaveProfile={handleSaveProfile}
        onLoadProfile={handleLoadProfile}
        onDeleteProfile={handleDeleteProfile}
        onExportProfilesJson={handleExportProfilesJson}
        onImportProfilesJson={handleImportProfilesJson}
        onHighlightZone={setHighlightedZone}
        onDownloadPatternPdf={handleDownloadPatternPdf}
        onDownloadCalibrationPdf={handleDownloadCalibrationPdf}
      />

      <main className="relative flex flex-1 flex-col overflow-hidden">
        {exportError && (
          <div className="absolute top-3 left-3 z-20 rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800 shadow-sm">
            {exportError}
          </div>
        )}
        <PatternViewport
          bundle={bundle}
          canvas={canvas}
          tileGrid={tileGrid}
          layers={layers}
          autoNestEnabled={Boolean(printOptions.autoNest)}
          highlightedZone={highlightedZone}
          ghostSnapshot={ghostSnapshot}
          onToggleLayer={handleToggleLayer}
          onToggleAutoNest={() =>
            setPrintOptions((prev) => ({ ...prev, autoNest: !prev.autoNest }))
          }
          onCaptureGhost={() =>
            setGhostSnapshot({
              bundle,
              printableSheets: tileGrid.printableTiles.length,
              capturedAt: new Date().toLocaleTimeString('ru-RU', {
                hour: '2-digit',
                minute: '2-digit',
              }),
            })
          }
          onClearGhost={() => setGhostSnapshot(null)}
        />
      </main>
    </div>
  );
}
