import type {
  GeoPoint,
  GeoPolygon,
  GeoRing,
  LocalPoint,
  LocalPolygon,
  LonLat,
  Parcel,
  ParcelProperties,
} from '../types/parcel';

/** WGS84/IUGG ortalama Dünya yarıçapı (metre). */
const EARTH_RADIUS_M = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EPSILON = 1e-12;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * [boylam, enlem] koordinatını parsel merkezine göre yerel düzlemde metreye (x, y) çevirir.
 * Eşit dikdörtgensel (equirectangular) yaklaşım kullanılır; parsel ölçeğinde hata ihmal edilebilir düzeydedir.
 */
export function geoToLocal(coord: LonLat, center: GeoPoint): LocalPoint {
  const [lon, lat] = coord;
  const cosCenterLat = Math.cos(center.lat * DEG_TO_RAD);

  const x = (lon - center.lon) * DEG_TO_RAD * cosCenterLat * EARTH_RADIUS_M;
  const y = (lat - center.lat) * DEG_TO_RAD * EARTH_RADIUS_M;

  return { x, y };
}

/**
 * Parsel merkezine göre yerel metre noktasını (x, y) tekrar GeoJSON [boylam, enlem] sırasına çevirir.
 */
export function localToGeo(point: LocalPoint, center: GeoPoint): LonLat {
  const cosCenterLat = Math.cos(center.lat * DEG_TO_RAD);
  if (Math.abs(cosCenterLat) < EPSILON) {
    throw new Error(
      'Kutup noktalarına çok yakın referans enlemi için koordinat dönüşümü yapılamaz.'
    );
  }

  const lon = center.lon + (point.x / (EARTH_RADIUS_M * cosCenterLat)) * RAD_TO_DEG;
  const lat = center.lat + (point.y / EARTH_RADIUS_M) * RAD_TO_DEG;

  return [lon, lat];
}

function parseCoordinate(raw: unknown, label: string): GeoPoint {
  if (!Array.isArray(raw) || raw.length < 2) {
    throw new Error(`${label} geçerli bir [boylam, enlem] koordinat dizisi değil.`);
  }

  const lon = raw[0];
  const lat = raw[1];

  if (typeof lon !== 'number' || !Number.isFinite(lon) || typeof lat !== 'number' || !Number.isFinite(lat)) {
    throw new Error(`${label} koordinat değerleri sonlu sayılar olmalıdır.`);
  }

  if (lon < -180 || lon > 180) {
    throw new Error(`${label} boylam değeri -180 ile 180 arasında olmalıdır.`);
  }

  if (lat < -90 || lat > 90) {
    throw new Error(`${label} enlem değeri -90 ile 90 arasında olmalıdır.`);
  }

  return { lat, lon };
}

function isSameGeoPoint(a: GeoPoint, b: GeoPoint): boolean {
  return Math.abs(a.lat - b.lat) < EPSILON && Math.abs(a.lon - b.lon) < EPSILON;
}

/**
 * GeoJSON halkasını doğrular ve sondaki kapanış tekrar noktasını temizler.
 */
function parseRing(rawRing: unknown, label: string): GeoRing {
  if (!Array.isArray(rawRing)) {
    throw new Error(`${label} geçerli bir koordinat halkası değil.`);
  }

  const points: GeoRing = rawRing.map((rawCoord, index) =>
    parseCoordinate(rawCoord, `${label} (${index + 1}. nokta)`)
  );

  // GeoJSON halkaları ilk noktayı sonda tekrar ederek kapanır; geometrik hesap için bu tekrarı çıkarırız.
  if (points.length > 1 && isSameGeoPoint(points[0], points[points.length - 1])) {
    points.pop();
  }

  if (points.length < 3) {
    throw new Error(`${label} en az 3 farklı köşe noktası içermelidir.`);
  }

  return points;
}

/**
 * Tek bir Polygon koordinat dizisini dış sınır ve iç boşluk (delik) halkalarına ayırır.
 */
function parsePolygonCoordinates(rawRings: unknown, label: string): GeoPolygon {
  if (!Array.isArray(rawRings) || rawRings.length === 0) {
    throw new Error(`${label} en az bir dış sınır halkası içermelidir.`);
  }

  const outer = parseRing(rawRings[0], `${label} dış sınır halkası`);
  const holes = rawRings
    .slice(1)
    .map((rawHole, index) => parseRing(rawHole, `${label} ${index + 1}. iç boşluk halkası`));

  return { outer, holes };
}

function parseGeometry(rawGeometry: unknown, label: string): GeoPolygon[] {
  if (!isRecord(rawGeometry)) {
    throw new Error(`${label} geçerli bir GeoJSON geometri nesnesi içermiyor.`);
  }

  const { type, coordinates } = rawGeometry;

  if (type === 'Polygon') {
    return [parsePolygonCoordinates(coordinates, 'Polygon')];
  }

  if (type === 'MultiPolygon') {
    if (!Array.isArray(coordinates) || coordinates.length === 0) {
      throw new Error('MultiPolygon en az bir poligon içermelidir.');
    }

    return coordinates.map((rawPolygon, index) =>
      parsePolygonCoordinates(rawPolygon, `MultiPolygon ${index + 1}. poligon`)
    );
  }

  throw new Error(
    `Desteklenmeyen geometri tipi: "${String(type)}". Yalnızca Polygon ve MultiPolygon desteklenir.`
  );
}

/**
 * Tüm dış sınır köşelerinin sınırlayıcı kutu (bounding box) merkezini hesaplar.
 * Köşe yoğunluğu dengesiz olsa bile yerel orijin (0, 0) parselin görsel ortasına düşer.
 */
function computeParcelCenter(polygons: GeoPolygon[]): GeoPoint {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  for (const polygon of polygons) {
    for (const point of polygon.outer) {
      if (point.lat < minLat) minLat = point.lat;
      if (point.lat > maxLat) maxLat = point.lat;
      if (point.lon < minLon) minLon = point.lon;
      if (point.lon > maxLon) maxLon = point.lon;
    }
  }

  return {
    lat: (minLat + maxLat) / 2,
    lon: (minLon + maxLon) / 2,
  };
}

function extractProperties(raw: unknown): ParcelProperties {
  return isRecord(raw) ? { ...raw } : {};
}

function parseJsonInput(input: unknown): Record<string, unknown> {
  let parsed: unknown = input;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.length === 0) {
      throw new Error('GeoJSON verisi boş. Lütfen geçerli bir TKGM GeoJSON dosyası girin.');
    }

    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('JSON biçimi hatalı. Veri geçerli bir JSON olarak ayrıştırılamadı.');
    }
  }

  if (!isRecord(parsed)) {
    throw new Error('GeoJSON verisi geçerli bir nesne değil.');
  }

  return parsed;
}

/**
 * TKGM GeoJSON metnini veya nesnesini okuyup dış sınır ve delik halkalarını ayırır,
 * ardından tüm köşeleri parsel merkezine göre yerel metre koordinatlarına dönüştürür.
 */
export function parseParcelGeoJson(input: unknown): Parcel {
  const root = parseJsonInput(input);
  const { type } = root;

  let polygons: GeoPolygon[] = [];
  let properties: ParcelProperties = {};

  if (type === 'FeatureCollection') {
    const { features } = root;
    if (!Array.isArray(features) || features.length === 0) {
      throw new Error('GeoJSON FeatureCollection içinde hiç parsel (feature) bulunamadı.');
    }

    features.forEach((rawFeature, index) => {
      if (!isRecord(rawFeature) || rawFeature.type !== 'Feature') {
        throw new Error(`FeatureCollection içindeki ${index + 1}. öğe geçerli bir Feature değil.`);
      }

      const featurePolygons = parseGeometry(rawFeature.geometry, `${index + 1}. Feature`);
      polygons.push(...featurePolygons);

      if (index === 0) {
        properties = extractProperties(rawFeature.properties);
      }
    });
  } else if (type === 'Feature') {
    polygons = parseGeometry(root.geometry, 'Feature');
    properties = extractProperties(root.properties);
  } else if (type === 'Polygon' || type === 'MultiPolygon') {
    polygons = parseGeometry(root, 'Geometri');
  } else {
    throw new Error(
      `Geçersiz veya desteklenmeyen GeoJSON tipi: "${String(type)}". FeatureCollection, Feature, Polygon veya MultiPolygon bekleniyor.`
    );
  }

  if (polygons.length === 0) {
    throw new Error('GeoJSON içinde geçerli bir Polygon veya MultiPolygon geometrisi bulunamadı.');
  }

  const center = computeParcelCenter(polygons);

  const localPolygons: LocalPolygon[] = polygons.map((polygon) => ({
    outer: polygon.outer.map((point) => geoToLocal([point.lon, point.lat], center)),
    holes: polygon.holes.map((hole) =>
      hole.map((point) => geoToLocal([point.lon, point.lat], center))
    ),
  }));

  return {
    properties,
    center,
    polygons,
    localPolygons,
  };
}
