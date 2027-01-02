import type {
  EdgeSetbacks,
  GridOffset,
  Obstacle,
  PlantingPattern,
  ReferenceLine,
} from './layout';
import type { ParcelProperties } from './parcel';

/**
 * Kaydedilen denemeye ait tekil veya birleştirilmiş parsel özeti.
 */
export interface SavedPlanParcelSummary {
  /** Birden fazla parsel birleştirildiyse `true`, tekil parsel ise `false`. */
  isMerged: boolean;
  /** Dahil edilen kaynak parsel sayısı (tekil parselde `1`). */
  parcelCount: number;
  /** Kaynak parsellerin okunabilir etiketleri (ör. `["142/8", "142/9"]`). */
  parcelLabels: string[];
  /** Toplam net parsel alanı (m²). */
  totalAreaM2: number;
  /** İsteğe bağlı il bilgisi. */
  il?: string;
  /** İsteğe bağlı ilçe bilgisi. */
  ilce?: string;
  /** İsteğe bağlı mahalle bilgisi. */
  mahalle?: string;
  /** İsteğe bağlı ek TKGM parsel öznitelikleri. */
  properties?: ParcelProperties;
}

/**
 * Denemedeki yaslanma hatları, düzen tipi ve sıra/ağaç mesafesi ayarları.
 */
export interface SavedPlanPlantingSettings {
  /** Sıra doğrultusunu belirleyen 1. yaslanma hattı. */
  primaryLine: ReferenceLine;
  /** İkinci hat ailesinin doğrultusunu belirleyen 2. yaslanma hattı. */
  secondaryLine: ReferenceLine;
  /** Dikim düzeni (`rectangular` veya `triangular`). */
  pattern: PlantingPattern;
  /** Ardışık sıralar arasındaki dik mesafe (metre). */
  rowSpacing: number;
  /** Aynı sıra üzerindeki ardışık ağaçlar arasındaki mesafe (metre). */
  treeSpacing: number;
}

/**
 * Kaydedilen denemenin hesaplama sonuç özeti.
 */
export interface SavedPlanResultSummary {
  /** Geçerli dikim alanına sığan toplam ağaç sayısı. */
  totalTrees: number;
  /** Hesaplamada kullanılan kaydırma ofseti (metre). */
  offset: GridOffset;
}

/**
 * Aynı parsel veya birleşik çoklu parsel için cihazda kaydedilen tek bir deneme kaydı.
 */
export interface SavedPlan {
  /** Tekil deneme kimliği. */
  id: string;
  /** Kısa ve anlaşılır deneme başlığı (ör. `"Üçgen 6x5 m"`). */
  title: string;
  /** ISO 8601 formatında kayıt tarihi (ör. `"2027-01-02T19:45:00.000Z"`). */
  savedAt: string;
  /** Tekil veya birleşik parsel özeti. */
  parcel: SavedPlanParcelSummary;
  /** Kenar bazlı parsel çekme payları (metre). */
  setbacks: EdgeSetbacks;
  /** Parsel içi engeller listesi (engel yoksa boş dizi). */
  obstacles: Obstacle[];
  /** Dikim ayarları (yaslanma hatları, düzen tipi, mesafeler). */
  planting: SavedPlanPlantingSettings;
  /** Hesaplanan sonuç özeti (toplam ağaç sayısı ve kaydırma ofseti). */
  result: SavedPlanResultSummary;
}
