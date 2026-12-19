import { useEffect, useMemo, useState } from 'react';
import { PatternViewport } from './components/PatternViewport';
import { Sidebar, type ViewportLayers } from './components/Sidebar';
import { packPatternPieces } from './core/layout/packer';
import { generateTshirt } from './core/patterns/tshirt/generateTshirt';
import { buildTileGrid } from './core/pdf/tiler';
import type {
  PrintOptions,
  TshirtFitOptions,
  TshirtMeasurements,
} from './core/types';
import {
  FIT_DEFAULT,
  MY_SIZE_PRESET,
  PRINT_DEFAULT,
  XXXL_DEFAULT,
} from './data/presets';

const STORAGE_KEY = 'silhouette-studio-mvp-state-v1';

interface PersistedAppState {
  measurements: TshirtMeasurements;
  fit: TshirtFitOptions;
  printOptions: PrintOptions;
  activePreset: 'xxxl' | 'my_size' | 'custom';
}

function loadPersistedState(): PersistedAppState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedAppState>;
    if (
      parsed &&
      parsed.measurements &&
      typeof parsed.measurements.chest === 'number' &&
      parsed.fit &&
      typeof parsed.fit.chestEase === 'number' &&
      parsed.printOptions &&
      typeof parsed.printOptions.marginMm === 'number'
    ) {
      return {
        measurements: { ...MY_SIZE_PRESET, ...parsed.measurements },
        fit: { ...FIT_DEFAULT, ...parsed.fit },
        printOptions: { ...PRINT_DEFAULT, ...parsed.printOptions },
        activePreset: parsed.activePreset ?? 'custom',
      };
    }
  } catch {
    // Игнорируем некорректный кэш
  }
  return null;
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
  const initialSaved = useMemo(() => loadPersistedState(), []);

  const [measurements, setMeasurements] = useState<TshirtMeasurements>(
    () => initialSaved?.measurements ?? { ...MY_SIZE_PRESET },
  );
  const [fit, setFit] = useState<TshirtFitOptions>(
    () => initialSaved?.fit ?? { ...FIT_DEFAULT },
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
    setMeasurements(
      preset === 'my_size' ? { ...MY_SIZE_PRESET } : { ...XXXL_DEFAULT },
    );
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
          canvas={canvas}
          tileGrid={tileGrid}
          layers={layers}
          onToggleLayer={handleToggleLayer}
        />
      </main>
    </div>
  );
}
