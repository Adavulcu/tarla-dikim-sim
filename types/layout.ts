import type { LocalPoint, LocalRing, LonLat } from './parcel';

/**
 * Parsel sınırı için kenar bazlı çekme payı tanımı (metre).
 * Kenar indeksi, ilgili poligonun dış halkasındaki `outer[i] -> outer[(i + 1) % n]` kenarını ifade eder.
 */
export interface EdgeSetbacks {
  /** Özel değer atanmayan tüm kenarlar ve iç boşluk (delik) sınırları için varsayılan çekme payı (m). */
  defaultMargin: number;
  /** İstenen dış sınır kenar indeksine özel çekme payı (m). Örn: `{ 0: 5, 2: 3 }`. */
  byEdge?: Record<number, number>;
}

/** Tüm engel tiplerinin ortak alanları. */
interface ObstacleBase {
  /** İsteğe bağlı tekil engel kimliği. */
  id?: string;
  /** İsteğe bağlı açıklayıcı etiket (ör. "Kuyu", "Trafo"). */
  label?: string;
  /** Engel sınırının dışına eklenecek ek çekme payı (metre). */
  setback: number;
}

/** Merkez ve yarıçap ile tanımlanan dairesel engel (yerel metre). */
export interface CircleObstacle extends ObstacleBase {
  type: 'circle';
  center: LocalPoint;
  radius: number;
}

/**
 * İki karşıt köşe ve isteğe bağlı döndürme açısı ile tanımlanan dikdörtgen engel (yerel metre).
 * `rotationDeg` verildiğinde dikdörtgen, iki köşenin orta noktası etrafında
 * saat yönünün tersine (derece cinsinden) döndürülür.
 */
export interface RectangleObstacle extends ObstacleBase {
  type: 'rectangle';
  cornerA: LocalPoint;
  cornerB: LocalPoint;
  /** Orta nokta etrafında döndürme açısı (derece, varsayılan 0). */
  rotationDeg?: number;
}

/** Köşe listesi ile tanımlanan çok köşeli engel (yerel metre). */
export interface PolygonObstacle extends ObstacleBase {
  type: 'polygon';
  vertices: LocalRing;
}

/** Parsel içi engel tiplerinin birleşimi. */
export type Obstacle = CircleObstacle | RectangleObstacle | PolygonObstacle;

/** Parselin belirli bir dış kenarını referans alan yaslanma hattı. */
export interface EdgeReferenceLine {
  type: 'edge';
  /** Dış sınır halkasındaki kenar indeksi (`outer[i] -> outer[(i + 1) % n]`). */
  edgeIndex: number;
  /** MultiPolygon parsellerde hedef poligon indeksi (varsayılan 0). */
  polygonIndex?: number;
  /** Kenar doğrultusuna eklenecek ince ayar açısı (derece, saat yönünün tersi +). */
  angleOffsetDeg?: number;
}

/** İki yerel noktadan oluşan serbest yaslanma hattı. */
export interface FreeReferenceLine {
  type: 'line';
  start: LocalPoint;
  end: LocalPoint;
  /** Doğru doğrultusuna eklenecek ince ayar açısı (derece, saat yönünün tersi +). */
  angleOffsetDeg?: number;
}

/** Yaslanma hattı tanımı. */
export type ReferenceLine = EdgeReferenceLine | FreeReferenceLine;

/** Dikim düzen tipi: dikdörtgen/kare veya üçgen (şaşırtmalı). */
export type PlantingPattern = 'rectangular' | 'triangular';

/** Izgaranın enine ve boyuna kaydırma ofseti (metre). */
export interface GridOffset {
  /** 1. yaslanma hattına dik yönde (sıra arası) kaydırma (m). */
  rowOffset: number;
  /** 1. yaslanma hattı boyunca (sıra üzeri) kaydırma (m). */
  treeOffset: number;
}

/** Yerleşim motoru için dikim parametreleri. */
export interface LayoutSettings {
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
  /** Kenar bazlı parsel çekme payları (metre). */
  setbacks: EdgeSetbacks;
  /** Parsel içi engeller (isteğe bağlı). */
  obstacles?: Obstacle[];
  /** Izgaraya uygulanacak başlangıç kaydırma ofseti (metre). */
  offset: GridOffset;
}

/** İki yerel nokta arasındaki çizgi parçası. */
export interface LocalSegment {
  start: LocalPoint;
  end: LocalPoint;
}

/** Dikim hattının hangi yaslanma eksenine paralel olduğu. */
export type GridLineAxis = 'primary' | 'secondary';

/** Geçerli dikim alanı içine kırpılmış tek bir dikim hattı parçası. */
export interface PlantingLineSegment extends LocalSegment {
  axis: GridLineAxis;
  /** İlgili hat ailesi içindeki sıra/kolon indeksi. */
  index: number;
}

/** Kesişim noktasında oluşturulan ağaç konumu (yerel + coğrafi). */
export interface TreePoint {
  /** Yerel metre koordinatı: doğu (+) ekseni. */
  x: number;
  /** Yerel metre koordinatı: kuzey (+) ekseni. */
  y: number;
  /** WGS84 enlem (derece). */
  lat: number;
  /** WGS84 boylam (derece). */
  lon: number;
  /** GeoJSON standardı [boylam, enlem] koordinatı. */
  coord: LonLat;
  /** Ağacın yer aldığı 1. hat (sıra) indeksi. */
  rowIndex: number;
  /** Ağacın yer aldığı 2. hat indeksi. */
  colIndex: number;
}

/** Yerleşim hesaplama çıktısı. */
export interface LayoutResult {
  /** Geçerli dikim alanı içinde kalan kırpılmış dikim hatları. */
  lines: PlantingLineSegment[];
  /** Geçerli dikim alanı içinde kalan ağaç noktaları. */
  trees: TreePoint[];
  /** Toplam ağaç sayısı (`trees.length`). */
  totalTrees: number;
  /** Hesaplamada kullanılan kaydırma ofseti (m). */
  offset: GridOffset;
}

/** `findBestOffset` tarama çözünürlüğü ayarları. */
export interface OffsetSearchOptions {
  /** Her iki eksende kullanılacak tarama adımı (metre). */
  stepMeters?: number;
  /** Her eksende kaç eşit adım deneneceği (verilirse `stepMeters` yerine kullanılır). */
  stepsPerAxis?: number;
}
