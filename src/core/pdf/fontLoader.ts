export interface CyrillicFontBytes {
  regular: Uint8Array;
  bold: Uint8Array;
}

let cachedFonts: CyrillicFontBytes | null = null;
let cachedLogoPng: Uint8Array | null | undefined;

async function readLocalPublicAsset(subPathSegments: string[]): Promise<Uint8Array> {
  const isNode =
    typeof process !== 'undefined' &&
    typeof process.versions !== 'undefined' &&
    typeof process.versions.node === 'string';

  if (isNode) {
    const fsModuleName = 'node:fs/promises';
    const pathModuleName = 'node:path';
    const fs = (await import(/* @vite-ignore */ fsModuleName)) as typeof import('node:fs/promises');
    const path = (await import(/* @vite-ignore */ pathModuleName)) as typeof import('node:path');
    const fullPath = path.resolve(process.cwd(), 'public', ...subPathSegments);
    const buffer = await fs.readFile(fullPath);
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }

  const baseUrl =
    typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const response = await fetch(`${normalizedBase}${subPathSegments.join('/')}`);
  if (!response.ok) {
    throw new Error(`Не удалось загрузить ресурс ${subPathSegments.join('/')}: HTTP ${response.status}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  return new Uint8Array(arrayBuffer);
}

/**
 * Загружает локальные кириллические TTF-шрифты из public/fonts/
 * (работает как в Node/Vitest, так и в браузере без обращения к внешним CDN).
 */
export async function loadCyrillicFonts(): Promise<CyrillicFontBytes> {
  if (cachedFonts) {
    return cachedFonts;
  }
  const [regular, bold] = await Promise.all([
    readLocalPublicAsset(['fonts', 'DejaVuSans.ttf']),
    readLocalPublicAsset(['fonts', 'DejaVuSans-Bold.ttf']),
  ]);
  cachedFonts = { regular, bold };
  return cachedFonts;
}

/**
 * Загружает фирменный логотип public/logo-ss.png для титульного листа PDF (если файл доступен).
 */
export async function loadBrandLogoPng(): Promise<Uint8Array | null> {
  if (cachedLogoPng !== undefined) {
    return cachedLogoPng;
  }
  try {
    cachedLogoPng = await readLocalPublicAsset(['logo-ss.png']);
  } catch {
    cachedLogoPng = null;
  }
  return cachedLogoPng;
}
