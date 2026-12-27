/**
 * GeoJSON koordinat sırası: [boylam, enlem] (WGS84, derece).
 */
export type LonLat = [lon: number, lat: number];

/**
 * Coğrafi nokta (WGS84, derece).
 */
export interface GeoPoint {
  lat: number;
  lon: number;
}

/**
 * Parsel merkezine göre yerel düzlemde metre cinsinden nokta.
 * x: doğu (+), y: kuzey (+).
 */
export interface LocalPoint {
  x: number;
  y: number;
}

/**
 * Kapanış tekrarı temizlenmiş poligon halkası (coğrafi koordinat).
 */
export type GeoRing = GeoPoint[];

/**
 * Kapanış tekrarı temizlenmiş poligon halkası (yerel metre).
 */
export type LocalRing = LocalPoint[];

/**
 * Dış sınır ve varsa iç boşluk (delik) halkalarından oluşan coğrafi poligon.
 */
export interface GeoPolygon {
  outer: GeoRing;
  holes: GeoRing[];
}

/**
 * Dış sınır ve varsa iç boşluk (delik) halkalarından oluşan yerel metre poligonu.
 */
export interface LocalPolygon {
  outer: LocalRing;
  holes: LocalRing[];
}

/**
 * TKGM GeoJSON parsel öznitelikleri.
 */
export interface ParcelProperties {
  il?: string;
  ilce?: string;
  mahalle?: string;
  ada?: string;
  parsel?: string;
  alan?: string | number;
  nitelik?: string;
  mevkii?: string;
  [key: string]: unknown;
}

/**
 * Minimal GeoJSON tip tanımları (harici @types/geojson bağımlılığı eklememek için).
 */
export interface GeoJsonPolygonGeometry {
  type: 'Polygon';
  coordinates: LonLat[][];
}

export interface GeoJsonMultiPolygonGeometry {
  type: 'MultiPolygon';
  coordinates: LonLat[][][];
}

export type ParcelGeoJsonGeometry =
  | GeoJsonPolygonGeometry
  | GeoJsonMultiPolygonGeometry;

export interface ParcelGeoJsonFeature {
  type: 'Feature';
  properties: ParcelProperties | null;
  geometry: ParcelGeoJsonGeometry;
}

export interface ParcelGeoJsonFeatureCollection {
  type: 'FeatureCollection';
  features: ParcelGeoJsonFeature[];
}

export type ParcelGeoJsonInput =
  | ParcelGeoJsonFeatureCollection
  | ParcelGeoJsonFeature
  | ParcelGeoJsonGeometry;

/**
 * Okunmuş ve yerel metre koordinatlarına dönüştürülmüş parsel verisi.
 */
export interface Parcel {
  properties: ParcelProperties;
  /** Yerel (0, 0) dönüşümünde referans alınan parsel merkezi. */
  center: GeoPoint;
  /** Coğrafi (enlem-boylam) poligon listesi (Polygon için 1 elemanlı). */
  polygons: GeoPolygon[];
  /** Parsel merkezine göre metreye çevrilmiş poligon listesi. */
  localPolygons: LocalPolygon[];
}
