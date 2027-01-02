import AsyncStorage from '@react-native-async-storage/async-storage';

/** Görünüm ve renk ayarlarının cihazda saklandığı AsyncStorage anahtarı. */
export const APPEARANCE_STORAGE_KEY = 'tarla-dikim-sim:appearance:v1';

/** Tuval üzerindeki katmanların görünürlük anahtarları. */
export interface VisibilitySettings {
  /** Dikim sıra çizgileri. */
  rowLines: boolean;
  /** Ağaç sembolleri. */
  treeSymbols: boolean;
  /** Parsel kenar çekme payı çizgileri. */
  setbacks: boolean;
  /** 1. ve 2. yaslanma hatları. */
  referenceLines: boolean;
  /** Parsel içi engeller ve engel çekme payları. */
  obstacles: boolean;
  /** Sıra başı numaraları (S1, S2...). */
  rowLabels: boolean;
}

/** Hazır arka plan renk seçeneği kimlikleri. */
export type BackgroundColorId = 'cream' | 'white' | 'lightGray' | 'night';

/** Hazır ağaç sembolü renk seçeneği kimlikleri. */
export type TreeColorId = 'darkGreen' | 'navy' | 'maroon' | 'black';

/** Hazır sıra çizgisi renk seçeneği kimlikleri. */
export type RowLineColorId = 'slate' | 'darkGreen' | 'blue' | 'black';

/** Tek bir hazır renk seçeneği tanımı. */
export interface ColorPresetOption<TId extends string> {
  id: TId;
  label: string;
  color: string;
  isDark?: boolean;
}

/** Kullanıcının seçtiği ve cihazda saklanan tüm görünüm ayarları. */
export interface AppearanceSettings {
  visibility: VisibilitySettings;
  backgroundId: BackgroundColorId;
  treeColorId: TreeColorId;
  rowLineColorId: RowLineColorId;
}

/** Tuval çiziminde kullanılan çözümlenmiş yüksek kontrastlı renk paleti. */
export interface ResolvedCanvasPalette {
  background: string;
  isDarkBackground: boolean;
  parcelFill: string;
  parcelStroke: string;
  holeFill: string;
  setbackStroke: string;
  referencePrimaryStroke: string;
  referenceSecondaryStroke: string;
  rowLineStroke: string;
  secondaryLineStroke: string;
  treeFill: string;
  treeOuterRing: string;
  treeCenterDot: string;
  obstacleFill: string;
  obstacleStroke: string;
  obstacleSetbackFill: string;
  obstacleSetbackStroke: string;
  labelText: string;
  labelBg: string;
  labelBorder: string;
  crosshairStroke: string;
  crosshairHalo: string;
  overlayBg: string;
  overlayText: string;
  overlayBorder: string;
}

/** Arka plan için yüksek kontrastlı hazır renk seçenekleri. */
export const BACKGROUND_COLOR_OPTIONS: readonly ColorPresetOption<BackgroundColorId>[] = [
  { id: 'cream', label: 'Krem / Kırık Beyaz', color: '#FAF7F0', isDark: false },
  { id: 'white', label: 'Saf Beyaz', color: '#FFFFFF', isDark: false },
  { id: 'lightGray', label: 'Açık Gri', color: '#E5E7EB', isDark: false },
  { id: 'night', label: 'Koyu Gece Zemini', color: '#0F172A', isDark: true },
];

/** Ağaç sembolü için yüksek kontrastlı hazır renk seçenekleri. */
export const TREE_COLOR_OPTIONS: readonly ColorPresetOption<TreeColorId>[] = [
  { id: 'darkGreen', label: 'Koyu Yeşil', color: '#166534' },
  { id: 'navy', label: 'Lacivert', color: '#1E3A8A' },
  { id: 'maroon', label: 'Koyu Bordo', color: '#7F1D1D' },
  { id: 'black', label: 'Siyah', color: '#111827' },
];

/** Sıra çizgisi için yüksek kontrastlı hazır renk seçenekleri. */
export const ROW_LINE_COLOR_OPTIONS: readonly ColorPresetOption<RowLineColorId>[] = [
  { id: 'slate', label: 'Arduvaz Gri', color: '#475569' },
  { id: 'darkGreen', label: 'Koyu Yeşil', color: '#15803D' },
  { id: 'blue', label: 'Mavi', color: '#1D4ED8' },
  { id: 'black', label: 'Siyah', color: '#111827' },
];

/** Görünürlük anahtarlarının arayüz etiketleri. */
export const VISIBILITY_TOGGLE_ITEMS: readonly {
  key: keyof VisibilitySettings;
  label: string;
}[] = [
  { key: 'rowLines', label: 'Sıra Çizgileri' },
  { key: 'treeSymbols', label: 'Ağaç Sembolleri' },
  { key: 'setbacks', label: 'Çekme Payları' },
  { key: 'referenceLines', label: 'Yaslanma Hatları' },
  { key: 'obstacles', label: 'Engeller' },
  { key: 'rowLabels', label: 'Sıra Başları (S1, S2...)' },
];

/** Varsayılan görünüm ayarları (tüm katmanlar açık, açık kontrastlı tema). */
export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  visibility: {
    rowLines: true,
    treeSymbols: true,
    setbacks: true,
    referenceLines: true,
    obstacles: true,
    rowLabels: true,
  },
  backgroundId: 'cream',
  treeColorId: 'darkGreen',
  rowLineColorId: 'slate',
};

function findOption<TId extends string>(
  options: readonly ColorPresetOption<TId>[],
  id: string | undefined,
  fallbackId: TId
): ColorPresetOption<TId> {
  return options.find((opt) => opt.id === id) ?? options.find((opt) => opt.id === fallbackId)!;
}

export function getBackgroundOption(id: BackgroundColorId): ColorPresetOption<BackgroundColorId> {
  return findOption(BACKGROUND_COLOR_OPTIONS, id, DEFAULT_APPEARANCE_SETTINGS.backgroundId);
}

export function getTreeColorOption(id: TreeColorId): ColorPresetOption<TreeColorId> {
  return findOption(TREE_COLOR_OPTIONS, id, DEFAULT_APPEARANCE_SETTINGS.treeColorId);
}

export function getRowLineColorOption(id: RowLineColorId): ColorPresetOption<RowLineColorId> {
  return findOption(ROW_LINE_COLOR_OPTIONS, id, DEFAULT_APPEARANCE_SETTINGS.rowLineColorId);
}

/**
 * Seçilen görünüm ayarlarına göre SVG tuvalinde yüksek kontrast sağlayan
 * renk paletini üretir. Koyu gece zemininde çizgiler otomatik açık kontrasta geçer.
 */
export function resolveCanvasPalette(settings: AppearanceSettings): ResolvedCanvasPalette {
  const bgOption = getBackgroundOption(settings.backgroundId);
  const treeOption = getTreeColorOption(settings.treeColorId);
  const lineOption = getRowLineColorOption(settings.rowLineColorId);
  const isDark = Boolean(bgOption.isDark);

  // Koyu gece zemininde siyah seçilse dahi çizgilerin ve ağaçların görünür kalması için uyarlama.
  const rowLineOnDark: Record<RowLineColorId, string> = {
    slate: '#CBD5E1',
    darkGreen: '#4ADE80',
    blue: '#60A5FA',
    black: '#F1F5F9',
  };

  const treeFill =
    isDark && settings.treeColorId === 'black' ? '#E2E8F0' : treeOption.color;
  const treeCenterDot =
    isDark && settings.treeColorId === 'black' ? '#0F172A' : '#FFFFFF';

  return {
    background: bgOption.color,
    isDarkBackground: isDark,
    parcelFill: isDark ? '#1E293B' : '#F4F7F0',
    parcelStroke: isDark ? '#F8FAFC' : '#111827',
    holeFill: isDark ? '#0F172A' : '#E5E7EB',
    setbackStroke: isDark ? '#FB923C' : '#C2410C',
    referencePrimaryStroke: isDark ? '#60A5FA' : '#1D4ED8',
    referenceSecondaryStroke: isDark ? '#93C5FD' : '#2563EB',
    rowLineStroke: isDark ? rowLineOnDark[settings.rowLineColorId] : lineOption.color,
    secondaryLineStroke: isDark ? '#64748B' : '#94A3B8',
    treeFill,
    treeOuterRing: isDark ? '#FFFFFF' : '#FFFFFF',
    treeCenterDot,
    obstacleFill: isDark ? '#991B1B' : '#FCA5A5',
    obstacleStroke: isDark ? '#FECACA' : '#7F1D1D',
    obstacleSetbackFill: isDark ? 'rgba(248, 113, 113, 0.25)' : 'rgba(254, 226, 226, 0.72)',
    obstacleSetbackStroke: isDark ? '#FCA5A5' : '#991B1B',
    labelText: isDark ? '#F8FAFC' : '#111827',
    labelBg: isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.94)',
    labelBorder: isDark ? '#94A3B8' : '#374151',
    crosshairStroke: isDark ? '#FACC15' : '#DC2626',
    crosshairHalo: isDark ? '#0F172A' : '#FFFFFF',
    overlayBg: isDark ? 'rgba(15, 23, 42, 0.9)' : 'rgba(255, 255, 255, 0.92)',
    overlayText: isDark ? '#F8FAFC' : '#111827',
    overlayBorder: isDark ? '#64748B' : '#9CA3AF',
  };
}

/** Bozuk veya eksik AsyncStorage kaydını varsayılan değerlerle güvenli biçimde birleştirir. */
function normalizeAppearanceSettings(raw: unknown): AppearanceSettings {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return DEFAULT_APPEARANCE_SETTINGS;
  }

  const record = raw as Partial<AppearanceSettings> & {
    visibility?: Partial<VisibilitySettings>;
  };
  const vis = record.visibility;

  return {
    visibility: {
      rowLines:
        typeof vis?.rowLines === 'boolean'
          ? vis.rowLines
          : DEFAULT_APPEARANCE_SETTINGS.visibility.rowLines,
      treeSymbols:
        typeof vis?.treeSymbols === 'boolean'
          ? vis.treeSymbols
          : DEFAULT_APPEARANCE_SETTINGS.visibility.treeSymbols,
      setbacks:
        typeof vis?.setbacks === 'boolean'
          ? vis.setbacks
          : DEFAULT_APPEARANCE_SETTINGS.visibility.setbacks,
      referenceLines:
        typeof vis?.referenceLines === 'boolean'
          ? vis.referenceLines
          : DEFAULT_APPEARANCE_SETTINGS.visibility.referenceLines,
      obstacles:
        typeof vis?.obstacles === 'boolean'
          ? vis.obstacles
          : DEFAULT_APPEARANCE_SETTINGS.visibility.obstacles,
      rowLabels:
        typeof vis?.rowLabels === 'boolean'
          ? vis.rowLabels
          : DEFAULT_APPEARANCE_SETTINGS.visibility.rowLabels,
    },
    backgroundId: BACKGROUND_COLOR_OPTIONS.some((o) => o.id === record.backgroundId)
      ? (record.backgroundId as BackgroundColorId)
      : DEFAULT_APPEARANCE_SETTINGS.backgroundId,
    treeColorId: TREE_COLOR_OPTIONS.some((o) => o.id === record.treeColorId)
      ? (record.treeColorId as TreeColorId)
      : DEFAULT_APPEARANCE_SETTINGS.treeColorId,
    rowLineColorId: ROW_LINE_COLOR_OPTIONS.some((o) => o.id === record.rowLineColorId)
      ? (record.rowLineColorId as RowLineColorId)
      : DEFAULT_APPEARANCE_SETTINGS.rowLineColorId,
  };
}

/** Kayıtlı görünüm ayarlarını cihazdan okur; hata veya boş kayıt durumunda varsayılanı döndürür. */
export async function loadAppearanceSettings(): Promise<AppearanceSettings> {
  try {
    const raw = await AsyncStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_APPEARANCE_SETTINGS;
    }
    return normalizeAppearanceSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_APPEARANCE_SETTINGS;
  }
}

/** Görünüm ayarlarını cihazda kalıcı olarak saklar. */
export async function saveAppearanceSettings(settings: AppearanceSettings): Promise<void> {
  await AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(settings));
}

/** Görünüm ayarlarını varsayılana sıfırlar ve cihazda günceller. */
export async function resetAppearanceSettings(): Promise<AppearanceSettings> {
  await saveAppearanceSettings(DEFAULT_APPEARANCE_SETTINGS);
  return DEFAULT_APPEARANCE_SETTINGS;
}
