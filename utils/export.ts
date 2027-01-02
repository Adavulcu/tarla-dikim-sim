import type {
  EdgeSetbacks,
  LayoutResult,
  LayoutSettings,
  Obstacle,
  PlantingPattern,
  RectangleObstacle,
  ReferenceLine,
  TreePoint,
} from '../types/layout';
import type { LocalPoint, LocalRing, LonLat, Parcel } from '../types/parcel';

const EPSILON = 1e-9;
const DEG_TO_RAD = Math.PI / 180;

const SVG_WIDTH = 720;
const SVG_HEIGHT = 480;
const SVG_PADDING = 44;

/** `exportTreesToGeoJson` için isteğe bağlı biçimlendirme ayarları. */
export interface ExportTreesGeoJsonOptions {
  /** Çıktının girintili (okunabilir) üretilip üretilmeyeceği. Varsayılan: `true`. */
  pretty?: boolean;
}

/** `exportTreesToCsv` için isteğe bağlı biçimlendirme ayarları. */
export interface ExportTreesCsvOptions {
  /** Excel'in Türkçe karakterleri doğru tanıması için başa UTF-8 BOM ekler. Varsayılan: `false`. */
  includeBom?: boolean;
}

/** `buildPlanPdfHtml` fonksiyonunun beklediği girdi verileri. */
export interface BuildPlanPdfHtmlInput {
  /** Tekil veya birleşik parsel verisi. */
  parcel: Parcel;
  /** Yerleşim hesaplamasında kullanılan ayarlar. */
  settings: LayoutSettings;
  /** `calculateLayout` çıktısı. */
  layout: LayoutResult;
  /** PDF başlığı (isteğe bağlı; verilmezse düzen ve mesafeden otomatik üretilir). */
  title?: string;
  /** Kaynak parsel etiketleri (isteğe bağlı; verilmezse `parcel.properties` içinden okunur). */
  parcelLabels?: string[];
  /** Plan veya kayıt tarihi (isteğe bağlı; varsayılan: şimdiki tarih). */
  generatedAt?: string | Date;
}

interface GeoJsonPointFeature {
  type: 'Feature';
  geometry: {
    type: 'Point';
    coordinates: LonLat;
  };
  properties: {
    siraNo: number;
    rowIndex: number;
    colIndex: number;
    x: number;
    y: number;
    enlem: number;
    boylam: number;
  };
}

interface GeoJsonPointFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJsonPointFeature[];
}

interface Bounds2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface SvgTransform {
  scale: number;
  bounds: Bounds2D;
  toSvg: (point: LocalPoint) => { x: number; y: number };
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function formatNumberTr(value: number, maxDecimals = 2): string {
  const rounded = roundTo(value, maxDecimals);
  return rounded.toLocaleString('tr-TR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  });
}

function formatMetersTr(value: number): string {
  return `${formatNumberTr(value, 2)} m`;
}

function formatDateTr(value?: string | Date): string {
  const date = value instanceof Date ? value : value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) {
    return '-';
  }
  return date.toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCsvCell(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n') || value.includes('\r')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function validateTreeCoordinates(tree: TreePoint, index: number): { lon: number; lat: number } {
  const lon = tree.lon;
  const lat = tree.lat;

  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    throw new Error(`${index + 1}. ağaç noktasının enlem/boylam değerleri geçerli değil.`);
  }

  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
    throw new Error(`${index + 1}. ağaç noktasının koordinatları WGS84 sınırları dışında.`);
  }

  return { lon, lat };
}

/**
 * Ağaç noktalarını WGS84 `[boylam, enlem]` sırasıyla geçerli bir GeoJSON
 * `FeatureCollection` metnine dönüştürür.
 */
export function exportTreesToGeoJson(
  trees: readonly TreePoint[],
  options?: ExportTreesGeoJsonOptions
): string {
  const features: GeoJsonPointFeature[] = trees.map((tree, index) => {
    const { lon, lat } = validateTreeCoordinates(tree, index);
    const roundedLon = roundTo(lon, 7);
    const roundedLat = roundTo(lat, 7);

    return {
      type: 'Feature',
      geometry: {
        type: 'Point',
        // GeoJSON standardı gereği koordinat sırası [boylam, enlem] olarak yazılır.
        coordinates: [roundedLon, roundedLat],
      },
      properties: {
        siraNo: index + 1,
        rowIndex: tree.rowIndex,
        colIndex: tree.colIndex,
        x: roundTo(tree.x, 3),
        y: roundTo(tree.y, 3),
        enlem: roundedLat,
        boylam: roundedLon,
      },
    };
  });

  const collection: GeoJsonPointFeatureCollection = {
    type: 'FeatureCollection',
    features,
  };

  const pretty = options?.pretty ?? true;
  return JSON.stringify(collection, null, pretty ? 2 : 0);
}

/**
 * Ağaç noktalarını (sıra no, enlem, boylam, yerel x, yerel y) UTF-8 CSV metnine dönüştürür.
 */
export function exportTreesToCsv(
  trees: readonly TreePoint[],
  options?: ExportTreesCsvOptions
): string {
  const header = ['Sıra No', 'Enlem', 'Boylam', 'Yerel X (m)', 'Yerel Y (m)']
    .map(escapeCsvCell)
    .join(',');

  const rows = trees.map((tree, index) => {
    const { lon, lat } = validateTreeCoordinates(tree, index);
    if (!Number.isFinite(tree.x) || !Number.isFinite(tree.y)) {
      throw new Error(`${index + 1}. ağaç noktasının yerel (x, y) değerleri geçerli değil.`);
    }

    return [
      String(index + 1),
      lat.toFixed(7),
      lon.toFixed(7),
      tree.x.toFixed(2),
      tree.y.toFixed(2),
    ].join(',');
  });

  const content = [header, ...rows].join('\n');
  return options?.includeBom ? `\uFEFF${content}` : content;
}

function getPatternLabel(pattern: PlantingPattern): string {
  return pattern === 'triangular' ? 'Üçgen (Şaşırtmalı)' : 'Kare / Dikdörtgen';
}

function signedRingArea(ring: LocalRing): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

function computeParcelNetAreaM2(parcel: Parcel): number {
  let total = 0;
  for (const poly of parcel.localPolygons) {
    let polyArea = Math.abs(signedRingArea(poly.outer));
    for (const hole of poly.holes) {
      polyArea -= Math.abs(signedRingArea(hole));
    }
    total += Math.max(0, polyArea);
  }
  return total;
}

function extractParcelLabels(parcel: Parcel, overrideLabels?: string[]): string[] {
  if (overrideLabels && overrideLabels.length > 0) {
    const cleaned = overrideLabels.map((l) => l.trim()).filter(Boolean);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }

  // `mergeAdjacentParcels` çıktısındaki tüm kaynak parsel etiketlerini öncelikle kullan.
  const mergedLabels = parcel.properties.birlesikParseller;
  if (Array.isArray(mergedLabels)) {
    const cleaned = mergedLabels
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }

  const ada =
    parcel.properties.ada !== undefined && parcel.properties.ada !== null
      ? String(parcel.properties.ada).trim()
      : '';
  const parsel =
    parcel.properties.parsel !== undefined && parcel.properties.parsel !== null
      ? String(parcel.properties.parsel).trim()
      : '';

  if (ada && parsel) {
    return [`${ada}/${parsel}`];
  }
  if (parsel) {
    return [`Parsel ${parsel}`];
  }
  return ['Adsız Parsel'];
}

function getEdgeMargin(setbacks: EdgeSetbacks, edgeIndex: number): number {
  const override = setbacks.byEdge?.[edgeIndex];
  return override !== undefined ? override : setbacks.defaultMargin;
}

function rotateVector(v: LocalPoint, angleRad: number): LocalPoint {
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  return {
    x: v.x * cosA - v.y * sinA,
    y: v.x * sinA + v.y * cosA,
  };
}

function getRectangleGeometry(obstacle: RectangleObstacle): {
  center: LocalPoint;
  halfWidth: number;
  halfHeight: number;
  rotationRad: number;
  corners: LocalRing;
} {
  const center: LocalPoint = {
    x: (obstacle.cornerA.x + obstacle.cornerB.x) / 2,
    y: (obstacle.cornerA.y + obstacle.cornerB.y) / 2,
  };
  const halfWidth = Math.abs(obstacle.cornerB.x - obstacle.cornerA.x) / 2;
  const halfHeight = Math.abs(obstacle.cornerB.y - obstacle.cornerA.y) / 2;
  const rotationRad = (obstacle.rotationDeg ?? 0) * DEG_TO_RAD;

  const localCorners: LocalRing = [
    { x: -halfWidth, y: -halfHeight },
    { x: halfWidth, y: -halfHeight },
    { x: halfWidth, y: halfHeight },
    { x: -halfWidth, y: halfHeight },
  ];

  const corners = localCorners.map((c) => {
    const r = rotateVector(c, rotationRad);
    return { x: center.x + r.x, y: center.y + r.y };
  });

  return { center, halfWidth, halfHeight, rotationRad, corners };
}

function computeObstacleBoundsPoints(obstacle: Obstacle): LocalPoint[] {
  if (obstacle.type === 'circle') {
    const r = Math.max(0, obstacle.radius) + Math.max(0, obstacle.setback);
    return [
      { x: obstacle.center.x - r, y: obstacle.center.y - r },
      { x: obstacle.center.x + r, y: obstacle.center.y + r },
    ];
  }

  if (obstacle.type === 'rectangle') {
    const { corners } = getRectangleGeometry(obstacle);
    const pad = Math.max(0, obstacle.setback);
    return corners.flatMap((pt) => [
      { x: pt.x - pad, y: pt.y - pad },
      { x: pt.x + pad, y: pt.y + pad },
    ]);
  }

  const pad = Math.max(0, obstacle.setback);
  return obstacle.vertices.flatMap((pt) => [
    { x: pt.x - pad, y: pt.y - pad },
    { x: pt.x + pad, y: pt.y + pad },
  ]);
}

function computeSceneBounds(parcel: Parcel, obstacles: Obstacle[] = []): Bounds2D {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const include = (pt: LocalPoint) => {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  };

  for (const poly of parcel.localPolygons) {
    for (const pt of poly.outer) include(pt);
    for (const hole of poly.holes) {
      for (const pt of hole) include(pt);
    }
  }

  for (const obstacle of obstacles) {
    for (const pt of computeObstacleBoundsPoints(obstacle)) include(pt);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
    return { minX: -50, maxX: 50, minY: -50, maxY: 50 };
  }

  if (maxX - minX < EPSILON) {
    minX -= 5;
    maxX += 5;
  }
  if (maxY - minY < EPSILON) {
    minY -= 5;
    maxY += 5;
  }

  return { minX, maxX, minY, maxY };
}

/**
 * Yerel metre koordinatlarını (x: doğu+, y: kuzey+) SVG düzlemine (y: aşağı+) eşler.
 * Ölçek sabit tutularak en-boy oranı bozulmaz ve kuzey daima yukarıda kalır.
 */
function createSvgTransform(bounds: Bounds2D): SvgTransform {
  const worldWidth = bounds.maxX - bounds.minX;
  const worldHeight = bounds.maxY - bounds.minY;
  const usableWidth = SVG_WIDTH - SVG_PADDING * 2;
  const usableHeight = SVG_HEIGHT - SVG_PADDING * 2 - 26; // Alt ölçek çubuğu için ek boşluk.

  const scale = Math.min(usableWidth / worldWidth, usableHeight / worldHeight);
  const drawWidth = worldWidth * scale;
  const drawHeight = worldHeight * scale;
  const offsetX = (SVG_WIDTH - drawWidth) * 0.5;
  const offsetY = SVG_PADDING + (usableHeight - drawHeight) * 0.5;

  return {
    scale,
    bounds,
    toSvg: (point: LocalPoint) => ({
      x: offsetX + (point.x - bounds.minX) * scale,
      y: offsetY + (bounds.maxY - point.y) * scale,
    }),
  };
}

function ringToSvgSubPath(ring: LocalRing, transform: SvgTransform): string {
  if (ring.length === 0) {
    return '';
  }
  return (
    ring
      .map((pt, idx) => {
        const svgPt = transform.toSvg(pt);
        const cmd = idx === 0 ? 'M' : 'L';
        return `${cmd}${svgPt.x.toFixed(2)},${svgPt.y.toFixed(2)}`;
      })
      .join(' ') + ' Z'
  );
}

/**
 * Poligon halkasını her kenara kendi çekme payını uygulayarak içeri (delik için dışarı) kaydırır.
 * Keskin veya paralel köşelerde taşmayı önlemek için miter sınırı uygulanır.
 */
function buildOffsetRing(
  ring: LocalRing,
  getMargin: (edgeIndex: number) => number,
  isHole: boolean
): LocalRing | null {
  const n = ring.length;
  if (n < 3) {
    return null;
  }

  const area = signedRingArea(ring);
  if (Math.abs(area) <= EPSILON) {
    return null;
  }
  const isCCW = area > 0;
  // Dış halkada içeri, iç boşlukta ise dışarı (geçerli dikim alanına) doğru normal yönü seçilir.
  const normalSign = (isCCW ? 1 : -1) * (isHole ? -1 : 1);

  interface OffsetEdge {
    a: LocalPoint;
    b: LocalPoint;
    dir: LocalPoint;
    margin: number;
  }

  const offsetEdges: OffsetEdge[] = [];
  let maxMargin = 0;

  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len <= EPSILON) {
      continue;
    }

    const dir: LocalPoint = { x: dx / len, y: dy / len };
    const normal: LocalPoint = { x: -dir.y * normalSign, y: dir.x * normalSign };
    const margin = Math.max(0, getMargin(i));
    if (margin > maxMargin) {
      maxMargin = margin;
    }

    offsetEdges.push({
      a: { x: a.x + normal.x * margin, y: a.y + normal.y * margin },
      b: { x: b.x + normal.x * margin, y: b.y + normal.y * margin },
      dir,
      margin,
    });
  }

  if (offsetEdges.length < 3 || maxMargin <= EPSILON) {
    return null;
  }

  const miterLimit = Math.max(maxMargin * 4, 5);
  const result: LocalRing = [];

  for (let i = 0; i < offsetEdges.length; i++) {
    const prev = offsetEdges[(i - 1 + offsetEdges.length) % offsetEdges.length];
    const curr = offsetEdges[i];
    const denom = prev.dir.x * curr.dir.y - prev.dir.y * curr.dir.x;
    const fallback: LocalPoint = {
      x: (prev.b.x + curr.a.x) * 0.5,
      y: (prev.b.y + curr.a.y) * 0.5,
    };

    if (Math.abs(denom) <= 1e-6) {
      result.push(fallback);
      continue;
    }

    const diffX = curr.a.x - prev.a.x;
    const diffY = curr.a.y - prev.a.y;
    const t = (diffX * curr.dir.y - diffY * curr.dir.x) / denom;
    const intersection: LocalPoint = {
      x: prev.a.x + prev.dir.x * t,
      y: prev.a.y + prev.dir.y * t,
    };

    if (Math.hypot(intersection.x - fallback.x, intersection.y - fallback.y) > miterLimit) {
      result.push(fallback);
    } else {
      result.push(intersection);
    }
  }

  const offsetArea = signedRingArea(result);
  // Aşırı büyük çekme payında dış halka ters dönerse çizimi bozmamak için çizme.
  if (!isHole && (offsetArea * area <= 0 || Math.abs(offsetArea) <= EPSILON)) {
    return null;
  }

  return result;
}

/**
 * Döndürülmüş dikdörtgen engelin `setback` mesafeli yuvarlatılmış dış sınırını SVG path olarak üretir.
 */
function buildRoundedRectangleSetbackPath(
  obstacle: RectangleObstacle,
  transform: SvgTransform
): string {
  const { center, halfWidth, halfHeight, rotationRad } = getRectangleGeometry(obstacle);
  const s = Math.max(0, obstacle.setback);
  const toWorldSvg = (lx: number, ly: number) => {
    const rot = rotateVector({ x: lx, y: ly }, rotationRad);
    return transform.toSvg({ x: center.x + rot.x, y: center.y + rot.y });
  };

  if (s <= EPSILON) {
    const p0 = toWorldSvg(-halfWidth, -halfHeight);
    const p1 = toWorldSvg(halfWidth, -halfHeight);
    const p2 = toWorldSvg(halfWidth, halfHeight);
    const p3 = toWorldSvg(-halfWidth, halfHeight);
    return `M${p0.x.toFixed(2)},${p0.y.toFixed(2)} L${p1.x.toFixed(2)},${p1.y.toFixed(2)} L${p2.x.toFixed(2)},${p2.y.toFixed(2)} L${p3.x.toFixed(2)},${p3.y.toFixed(2)} Z`;
  }

  const rPx = s * transform.scale;
  const rStr = rPx.toFixed(2);
  // Yerel CCW köşeler SVG'de (Y aşağı+) saat yönünün tersinde döner; bu nedenle sweep-flag=0 kullanılır.
  const b0 = toWorldSvg(-halfWidth, -halfHeight - s);
  const b1 = toWorldSvg(halfWidth, -halfHeight - s);
  const r0 = toWorldSvg(halfWidth + s, -halfHeight);
  const r1 = toWorldSvg(halfWidth + s, halfHeight);
  const t0 = toWorldSvg(halfWidth, halfHeight + s);
  const t1 = toWorldSvg(-halfWidth, halfHeight + s);
  const l0 = toWorldSvg(-halfWidth - s, halfHeight);
  const l1 = toWorldSvg(-halfWidth - s, -halfHeight);

  return [
    `M${b0.x.toFixed(2)},${b0.y.toFixed(2)}`,
    `L${b1.x.toFixed(2)},${b1.y.toFixed(2)}`,
    `A${rStr},${rStr} 0 0 0 ${r0.x.toFixed(2)},${r0.y.toFixed(2)}`,
    `L${r1.x.toFixed(2)},${r1.y.toFixed(2)}`,
    `A${rStr},${rStr} 0 0 0 ${t0.x.toFixed(2)},${t0.y.toFixed(2)}`,
    `L${t1.x.toFixed(2)},${t1.y.toFixed(2)}`,
    `A${rStr},${rStr} 0 0 0 ${l0.x.toFixed(2)},${l0.y.toFixed(2)}`,
    `L${l1.x.toFixed(2)},${l1.y.toFixed(2)}`,
    `A${rStr},${rStr} 0 0 0 ${b0.x.toFixed(2)},${b0.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function getObstacleCenter(obstacle: Obstacle): LocalPoint {
  if (obstacle.type === 'circle') {
    return obstacle.center;
  }
  if (obstacle.type === 'rectangle') {
    return {
      x: (obstacle.cornerA.x + obstacle.cornerB.x) / 2,
      y: (obstacle.cornerA.y + obstacle.cornerB.y) / 2,
    };
  }
  if (obstacle.vertices.length === 0) {
    return { x: 0, y: 0 };
  }
  const sum = obstacle.vertices.reduce(
    (acc, pt) => ({ x: acc.x + pt.x, y: acc.y + pt.y }),
    { x: 0, y: 0 }
  );
  return { x: sum.x / obstacle.vertices.length, y: sum.y / obstacle.vertices.length };
}

function renderObstaclesSvg(obstacles: Obstacle[], transform: SvgTransform): string {
  if (obstacles.length === 0) {
    return '';
  }

  return obstacles
    .map((obstacle, index) => {
      const labelText = obstacle.label?.trim() || `E${index + 1}`;
      const centerSvg = transform.toSvg(getObstacleCenter(obstacle));
      const parts: string[] = [];

      if (obstacle.type === 'circle') {
        const innerR = Math.max(0, obstacle.radius) * transform.scale;
        const outerR = (Math.max(0, obstacle.radius) + Math.max(0, obstacle.setback)) * transform.scale;

        if (obstacle.setback > EPSILON) {
          parts.push(
            `<circle cx="${centerSvg.x.toFixed(2)}" cy="${centerSvg.y.toFixed(2)}" r="${outerR.toFixed(2)}" fill="#fee2e2" fill-opacity="0.7" stroke="#991b1b" stroke-width="1.4" stroke-dasharray="5 4" />`
          );
        }
        parts.push(
          `<circle cx="${centerSvg.x.toFixed(2)}" cy="${centerSvg.y.toFixed(2)}" r="${Math.max(innerR, 2).toFixed(2)}" fill="#fca5a5" stroke="#7f1d1d" stroke-width="1.6" />`
        );
      } else if (obstacle.type === 'rectangle') {
        const { corners } = getRectangleGeometry(obstacle);
        const innerPath = ringToSvgSubPath(corners, transform);

        if (obstacle.setback > EPSILON) {
          const outerPath = buildRoundedRectangleSetbackPath(obstacle, transform);
          parts.push(
            `<path d="${outerPath}" fill="#fee2e2" fill-opacity="0.7" stroke="#991b1b" stroke-width="1.4" stroke-dasharray="5 4" />`
          );
        }
        parts.push(
          `<path d="${innerPath}" fill="#fca5a5" stroke="#7f1d1d" stroke-width="1.6" />`
        );
      } else if (obstacle.vertices.length >= 3) {
        const innerPath = ringToSvgSubPath(obstacle.vertices, transform);

        if (obstacle.setback > EPSILON) {
          const strokeWidthPx = obstacle.setback * 2 * transform.scale;
          parts.push(
            `<path d="${innerPath}" fill="#fee2e2" fill-opacity="0.65" stroke="#fee2e2" stroke-opacity="0.65" stroke-width="${strokeWidthPx.toFixed(2)}" stroke-linejoin="round" />`
          );
          const dashedOuter = buildOffsetRing(obstacle.vertices, () => obstacle.setback, true);
          if (dashedOuter) {
            parts.push(
              `<path d="${ringToSvgSubPath(dashedOuter, transform)}" fill="none" stroke="#991b1b" stroke-width="1.4" stroke-dasharray="5 4" />`
            );
          }
        }
        parts.push(
          `<path d="${innerPath}" fill="#fca5a5" stroke="#7f1d1d" stroke-width="1.6" />`
        );
      }

      parts.push(
        `<text x="${centerSvg.x.toFixed(2)}" y="${(centerSvg.y + 3.5).toFixed(2)}" text-anchor="middle" font-size="10" font-weight="700" fill="#450a0a" stroke="#ffffff" stroke-width="2.5" paint-order="stroke">${escapeHtml(labelText)}</text>`
      );

      return `<g class="obstacle">${parts.join('')}</g>`;
    })
    .join('');
}

/**
 * Yaslanma hattını sınırlayıcı kutu dışına kadar uzatarak doğrultu çizgisi olarak çizer.
 */
function resolveReferenceSegment(
  parcel: Parcel,
  line: ReferenceLine,
  bounds: Bounds2D
): { start: LocalPoint; end: LocalPoint } | null {
  let rawStart: LocalPoint;
  let rawEnd: LocalPoint;

  if (line.type === 'edge') {
    const polygon = parcel.localPolygons[line.polygonIndex ?? 0];
    if (!polygon) {
      return null;
    }
    const count = polygon.outer.length;
    if (!Number.isInteger(line.edgeIndex) || line.edgeIndex < 0 || line.edgeIndex >= count) {
      return null;
    }
    rawStart = polygon.outer[line.edgeIndex];
    rawEnd = polygon.outer[(line.edgeIndex + 1) % count];
  } else {
    rawStart = line.start;
    rawEnd = line.end;
  }

  const dx = rawEnd.x - rawStart.x;
  const dy = rawEnd.y - rawStart.y;
  const len = Math.hypot(dx, dy);
  if (len <= EPSILON) {
    return null;
  }

  let dir: LocalPoint = { x: dx / len, y: dy / len };
  const angleOffsetDeg = line.angleOffsetDeg ?? 0;
  if (Number.isFinite(angleOffsetDeg) && angleOffsetDeg !== 0) {
    dir = rotateVector(dir, angleOffsetDeg * DEG_TO_RAD);
  }

  const diag = Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
  const pad = Math.max(diag * 0.08, 4);

  // Doğruyu parsel kutusunun sınırlarına taşacak şekilde uzatarak doğrultuyu görünür kıl.
  const centerProj =
    ((bounds.minX + bounds.maxX) * 0.5 - rawStart.x) * dir.x +
    ((bounds.minY + bounds.maxY) * 0.5 - rawStart.y) * dir.y;
  const halfSpan = diag * 0.5 + pad;

  const tMin = Math.min(0, centerProj - halfSpan);
  const tMax = Math.max(len, centerProj + halfSpan);

  // Çok uzak taşmaları önlemek için mevcut parsel eksen kutusuna küçük pay ekleyerek kırp.
  const clipMinX = bounds.minX - pad;
  const clipMaxX = bounds.maxX + pad;
  const clipMinY = bounds.minY - pad;
  const clipMaxY = bounds.maxY + pad;

  let lo = tMin;
  let hi = tMax;

  if (Math.abs(dir.x) > EPSILON) {
    const tx1 = (clipMinX - rawStart.x) / dir.x;
    const tx2 = (clipMaxX - rawStart.x) / dir.x;
    lo = Math.max(lo, Math.min(tx1, tx2));
    hi = Math.min(hi, Math.max(tx1, tx2));
  }
  if (Math.abs(dir.y) > EPSILON) {
    const ty1 = (clipMinY - rawStart.y) / dir.y;
    const ty2 = (clipMaxY - rawStart.y) / dir.y;
    lo = Math.max(lo, Math.min(ty1, ty2));
    hi = Math.min(hi, Math.max(ty1, ty2));
  }

  if (hi - lo <= EPSILON) {
    return { start: rawStart, end: rawEnd };
  }

  return {
    start: { x: rawStart.x + dir.x * lo, y: rawStart.y + dir.y * lo },
    end: { x: rawStart.x + dir.x * hi, y: rawStart.y + dir.y * hi },
  };
}

function renderReferenceLineSvg(
  parcel: Parcel,
  line: ReferenceLine,
  transform: SvgTransform,
  label: string,
  color: string,
  dashArray: string
): string {
  const seg = resolveReferenceSegment(parcel, line, transform.bounds);
  if (!seg) {
    return '';
  }

  const p1 = transform.toSvg(seg.start);
  const p2 = transform.toSvg(seg.end);
  const labelPos = {
    x: Math.max(20, Math.min(SVG_WIDTH - 20, p2.x + (p1.x - p2.x) * 0.08)),
    y: Math.max(20, Math.min(SVG_HEIGHT - 20, p2.y + (p1.y - p2.y) * 0.08)),
  };

  return [
    `<line x1="${p1.x.toFixed(2)}" y1="${p1.y.toFixed(2)}" x2="${p2.x.toFixed(2)}" y2="${p2.y.toFixed(2)}" stroke="${color}" stroke-width="2.2" stroke-dasharray="${dashArray}" stroke-linecap="round" />`,
    `<g transform="translate(${labelPos.x.toFixed(2)}, ${labelPos.y.toFixed(2)})">`,
    `<rect x="-12" y="-9" width="24" height="17" rx="4" fill="#ffffff" stroke="${color}" stroke-width="1.4" />`,
    `<text x="0" y="3.5" text-anchor="middle" font-size="10" font-weight="800" fill="${color}">${escapeHtml(label)}</text>`,
    `</g>`,
  ].join('');
}

function renderEdgeLabelsSvg(parcel: Parcel, setbacks: EdgeSetbacks, transform: SvgTransform): string {
  const hasCustomOverride =
    setbacks.byEdge !== undefined && Object.keys(setbacks.byEdge).length > 0;
  if (!hasCustomOverride) {
    return '';
  }

  const outer = parcel.localPolygons[0]?.outer;
  if (!outer || outer.length === 0) {
    return '';
  }

  const area = signedRingArea(outer);
  const isCCW = area > 0;

  return outer
    .map((a, idx) => {
      const b = outer[(idx + 1) % outer.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len <= EPSILON) {
        return '';
      }

      const midLocal: LocalPoint = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
      // Kenar etiketlerini çizginin hemen dışına yerleştirerek ağaç ve çizgilerle çakışmasını azalt.
      const outNormal: LocalPoint = isCCW
        ? { x: dy / len, y: -dx / len }
        : { x: -dy / len, y: dx / len };
      const midSvg = transform.toSvg(midLocal);
      const lx = midSvg.x + outNormal.x * 13;
      const ly = midSvg.y - outNormal.y * 13;
      const isCustom = setbacks.byEdge?.[idx] !== undefined;
      const fill = isCustom ? '#92400e' : '#4b5563';

      return `<text x="${lx.toFixed(2)}" y="${(ly + 3.5).toFixed(2)}" text-anchor="middle" font-size="9.5" font-weight="${isCustom ? '800' : '600'}" fill="${fill}" stroke="#ffffff" stroke-width="2.5" paint-order="stroke">K${idx + 1}</text>`;
    })
    .join('');
}

/**
 * Grafik ölçek çubuğu için okunaklı yuvarlak metre değeri seçer (1, 2, 5, 10, 20, 25, 50, 100...).
 */
function pickNiceScaleBarMeters(scalePxPerMeter: number, targetWidthPx = 150): number {
  const roughMeters = targetWidthPx / Math.max(scalePxPerMeter, EPSILON);
  const candidates = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
  for (const candidate of candidates) {
    if (candidate >= roughMeters * 0.72) {
      return candidate;
    }
  }
  return Math.max(1, Math.round(roughMeters / 1000) * 1000);
}

function renderNorthArrowSvg(): string {
  const cx = SVG_WIDTH - 36;
  const cy = 46;
  return [
    `<g class="north-arrow" transform="translate(${cx}, ${cy})">`,
    `<circle cx="0" cy="0" r="22" fill="#ffffff" fill-opacity="0.94" stroke="#111827" stroke-width="1.4" />`,
    `<text x="0" y="-27" text-anchor="middle" font-size="13" font-weight="900" fill="#111827">K</text>`,
    `<polygon points="0,-16 -6,6 0,2" fill="#111827" />`,
    `<polygon points="0,-16 6,6 0,2" fill="#ffffff" stroke="#111827" stroke-width="1.2" />`,
    `<line x1="0" y1="2" x2="0" y2="15" stroke="#111827" stroke-width="1.5" />`,
    `</g>`,
  ].join('');
}

function renderScaleBarSvg(scalePxPerMeter: number): string {
  const totalMeters = pickNiceScaleBarMeters(scalePxPerMeter, 148);
  const barWidthPx = totalMeters * scalePxPerMeter;
  const halfWidthPx = barWidthPx * 0.5;
  const x = 18;
  const y = SVG_HEIGHT - 22;
  const boxWidth = Math.max(barWidthPx + 30, 110);

  const halfLabel = formatNumberTr(totalMeters * 0.5, 1);

  return [
    `<g class="scale-bar">`,
    `<rect x="${x - 8}" y="${y - 24}" width="${boxWidth.toFixed(1)}" height="38" rx="5" fill="#ffffff" fill-opacity="0.94" stroke="#374151" stroke-width="1" />`,
    `<rect x="${x}" y="${y - 6}" width="${halfWidthPx.toFixed(2)}" height="7" fill="#111827" stroke="#111827" stroke-width="1" />`,
    `<rect x="${(x + halfWidthPx).toFixed(2)}" y="${y - 6}" width="${halfWidthPx.toFixed(2)}" height="7" fill="#ffffff" stroke="#111827" stroke-width="1" />`,
    `<text x="${x}" y="${y - 11}" text-anchor="start" font-size="9.5" font-weight="700" fill="#111827">0</text>`,
    `<text x="${(x + halfWidthPx).toFixed(2)}" y="${y - 11}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#111827">${escapeHtml(halfLabel)}</text>`,
    `<text x="${(x + barWidthPx).toFixed(2)}" y="${y - 11}" text-anchor="end" font-size="9.5" font-weight="800" fill="#111827">${escapeHtml(`${formatNumberTr(totalMeters, 0)} m`)}</text>`,
    `<text x="${x}" y="${y + 10}" text-anchor="start" font-size="8.5" font-weight="600" fill="#4b5563">Ölçek (metre)</text>`,
    `</g>`,
  ].join('');
}

function buildPlanSvg(parcel: Parcel, settings: LayoutSettings, layout: LayoutResult): string {
  const obstacles = settings.obstacles ?? [];
  const bounds = computeSceneBounds(parcel, obstacles);
  const transform = createSvgTransform(bounds);

  // 1) Dış parsel sınırı ve varsa iç boşluklar (evenodd kuralıyla delikler beyaz kalır).
  const parcelPaths = parcel.localPolygons
    .map((poly) => {
      const outerPath = ringToSvgSubPath(poly.outer, transform);
      const holePaths = poly.holes.map((hole) => ringToSvgSubPath(hole, transform)).join(' ');
      return `<path d="${outerPath} ${holePaths}" fill="#f4f7f2" fill-rule="evenodd" stroke="#111827" stroke-width="2.4" stroke-linejoin="round" />`;
    })
    .join('');

  // 2) Kesikli çekme payı çizgileri (dış sınır ve iç boşluklar için).
  const setbackPaths: string[] = [];
  parcel.localPolygons.forEach((poly) => {
    const outerOffset = buildOffsetRing(
      poly.outer,
      (edgeIdx) => getEdgeMargin(settings.setbacks, edgeIdx),
      false
    );
    if (outerOffset) {
      setbackPaths.push(
        `<path d="${ringToSvgSubPath(outerOffset, transform)}" fill="none" stroke="#b45309" stroke-width="1.5" stroke-dasharray="7 5" stroke-linejoin="round" />`
      );
    }

    poly.holes.forEach((hole) => {
      const holeOffset = buildOffsetRing(hole, () => settings.setbacks.defaultMargin, true);
      if (holeOffset) {
        setbackPaths.push(
          `<path d="${ringToSvgSubPath(holeOffset, transform)}" fill="none" stroke="#b45309" stroke-width="1.3" stroke-dasharray="6 4" stroke-linejoin="round" />`
        );
      }
    });
  });

  // 3) Parsel içi engeller ve engel çekme payları.
  const obstaclesSvg = renderObstaclesSvg(obstacles, transform);

  // 4) İnce dikim hatları (sıra ve ikinci eksen).
  const primaryLinesSvg = layout.lines
    .filter((seg) => seg.axis === 'primary')
    .map((seg) => {
      const a = transform.toSvg(seg.start);
      const b = transform.toSvg(seg.end);
      return `<line x1="${a.x.toFixed(2)}" y1="${a.y.toFixed(2)}" x2="${b.x.toFixed(2)}" y2="${b.y.toFixed(2)}" stroke="#2f6f44" stroke-width="0.95" stroke-opacity="0.78" />`;
    })
    .join('');

  const secondaryLinesSvg = layout.lines
    .filter((seg) => seg.axis === 'secondary')
    .map((seg) => {
      const a = transform.toSvg(seg.start);
      const b = transform.toSvg(seg.end);
      return `<line x1="${a.x.toFixed(2)}" y1="${a.y.toFixed(2)}" x2="${b.x.toFixed(2)}" y2="${b.y.toFixed(2)}" stroke="#6b7280" stroke-width="0.65" stroke-opacity="0.58" />`;
    })
    .join('');

  // 5) İki yaslanma hattı (birbirinden farklı renk ve çizgi stiliyle).
  const refLine1Svg = renderReferenceLineSvg(
    parcel,
    settings.primaryLine,
    transform,
    'Y1',
    '#1d4ed8',
    '9 5'
  );
  const refLine2Svg = renderReferenceLineSvg(
    parcel,
    settings.secondaryLine,
    transform,
    'Y2',
    '#6d28d9',
    '8 4 2 4'
  );

  // 6) Kesişim noktalarında ağaç sembolleri.
  const minSpacingPx = Math.min(settings.rowSpacing, settings.treeSpacing) * transform.scale;
  const treeRadius = Math.max(2.3, Math.min(7.2, minSpacingPx * 0.22));
  const dotRadius = Math.max(0.7, treeRadius * 0.28);

  const treesSvg = layout.trees
    .map((tree) => {
      const pt = transform.toSvg(tree);
      return (
        `<circle cx="${pt.x.toFixed(2)}" cy="${pt.y.toFixed(2)}" r="${treeRadius.toFixed(2)}" fill="#15803d" stroke="#052e16" stroke-width="0.9" />` +
        `<circle cx="${pt.x.toFixed(2)}" cy="${pt.y.toFixed(2)}" r="${dotRadius.toFixed(2)}" fill="#dcfce7" />`
      );
    })
    .join('');

  // 7) Özel kenar çekme payı varsa kenar numaraları (K1, K2...).
  const edgeLabelsSvg = renderEdgeLabelsSvg(parcel, settings.setbacks, transform);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SVG_WIDTH} ${SVG_HEIGHT}" width="100%" role="img" aria-label="2D ağaç dikim planı">`,
    `<rect x="0" y="0" width="${SVG_WIDTH}" height="${SVG_HEIGHT}" fill="#ffffff" stroke="#d1d5db" stroke-width="1" />`,
    parcelPaths,
    setbackPaths.join(''),
    obstaclesSvg,
    secondaryLinesSvg,
    primaryLinesSvg,
    refLine1Svg,
    refLine2Svg,
    treesSvg,
    edgeLabelsSvg,
    renderNorthArrowSvg(),
    renderScaleBarSvg(transform.scale),
    `</svg>`,
  ].join('');
}

function formatSetbacksSummary(setbacks: EdgeSetbacks): string {
  const parts: string[] = [`Varsayılan: ${formatMetersTr(setbacks.defaultMargin)}`];
  const entries = setbacks.byEdge ? Object.entries(setbacks.byEdge) : [];

  if (entries.length > 0) {
    const customList = entries
      .map(([edgeIdxStr, value]) => ({ edgeIdx: Number(edgeIdxStr), value }))
      .filter((item) => Number.isInteger(item.edgeIdx) && item.edgeIdx >= 0)
      .sort((a, b) => a.edgeIdx - b.edgeIdx)
      .map((item) => `K${item.edgeIdx + 1}: ${formatMetersTr(item.value)}`);

    if (customList.length > 0) {
      parts.push(`Özel kenarlar: ${customList.join(', ')}`);
    }
  }

  return parts.join(' | ');
}

function formatObstaclesSummary(obstacles: Obstacle[] = []): string {
  if (obstacles.length === 0) {
    return 'Engel yok';
  }

  const items = obstacles.map((obstacle, index) => {
    const name = obstacle.label?.trim() || `Engel ${index + 1}`;
    const setbackText = `pay: ${formatMetersTr(obstacle.setback)}`;

    if (obstacle.type === 'circle') {
      return `${name} (Daire, r=${formatMetersTr(obstacle.radius)}, ${setbackText})`;
    }
    if (obstacle.type === 'rectangle') {
      const width = Math.abs(obstacle.cornerB.x - obstacle.cornerA.x);
      const height = Math.abs(obstacle.cornerB.y - obstacle.cornerA.y);
      return `${name} (Dikdörtgen, ${formatNumberTr(width, 1)}×${formatNumberTr(height, 1)} m, ${setbackText})`;
    }
    return `${name} (Çokgen, ${obstacle.vertices.length} köşe, ${setbackText})`;
  });

  return `${obstacles.length} engel — ${items.join('; ')}`;
}

function formatLocationSubtitle(parcel: Parcel): string {
  const parts = [parcel.properties.il, parcel.properties.ilce, parcel.properties.mahalle]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim());
  return parts.join(' / ');
}

/**
 * Uygulaması olmayan kişilerle paylaşılabilecek sade, yüksek kontrastlı ve tek sayfalık
 * A4 PDF yazdırmaya uygun HTML/SVG dikim planı üretir.
 */
export function buildPlanPdfHtml(input: BuildPlanPdfHtmlInput): string {
  const { parcel, settings, layout } = input;
  const patternLabel = getPatternLabel(settings.pattern);
  const shortPattern = settings.pattern === 'triangular' ? 'Üçgen' : 'Kare/Dikdörtgen';
  const defaultTitle = `${shortPattern} ${formatNumberTr(settings.rowSpacing, 1)}×${formatNumberTr(settings.treeSpacing, 1)} m Dikim Planı`;
  const title = input.title?.trim() || defaultTitle;
  const dateLabel = formatDateTr(input.generatedAt);

  const parcelLabels = extractParcelLabels(parcel, input.parcelLabels);
  const isMerged = parcelLabels.length > 1;
  const parcelInfoText = isMerged
    ? `Birleşik (${parcelLabels.length} parsel): ${parcelLabels.join(', ')}`
    : parcelLabels[0];

  const locationSubtitle = formatLocationSubtitle(parcel);
  const totalAreaM2 = computeParcelNetAreaM2(parcel);
  const totalAreaDekar = totalAreaM2 / 1000;
  const areaText = `${formatNumberTr(Math.round(totalAreaM2), 0)} m² (${formatNumberTr(totalAreaDekar, 2)} dönüm)`;

  const spacingText = `${formatMetersTr(settings.rowSpacing)} (sıra arası) × ${formatMetersTr(settings.treeSpacing)} (sıra üzeri)`;
  const offsetText = `${formatMetersTr(layout.offset.rowOffset)} / ${formatMetersTr(layout.offset.treeOffset)}`;
  const setbacksSummary = formatSetbacksSummary(settings.setbacks);
  const obstaclesSummary = formatObstaclesSummary(settings.obstacles);
  const svgMarkup = buildPlanSvg(parcel, settings, layout);

  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 16px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #111827;
      background-color: #ffffff;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      max-width: 780px;
      margin: 0 auto;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 3px solid #111827;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .header-title {
      margin: 0;
      font-size: 22px;
      font-weight: 800;
      line-height: 1.2;
      color: #111827;
    }
    .header-sub {
      margin: 4px 0 0 0;
      font-size: 13px;
      font-weight: 600;
      color: #374151;
    }
    .kpi-box {
      flex-shrink: 0;
      text-align: center;
      border: 2px solid #15803d;
      background-color: #f0fdf4;
      border-radius: 8px;
      padding: 8px 16px;
      min-width: 140px;
    }
    .kpi-value {
      font-size: 26px;
      font-weight: 900;
      line-height: 1.1;
      color: #14532d;
    }
    .kpi-label {
      font-size: 12px;
      font-weight: 700;
      color: #166534;
      margin-top: 2px;
    }
    .map-card {
      border: 1.5px solid #111827;
      border-radius: 6px;
      overflow: hidden;
      background-color: #ffffff;
    }
    .map-card svg {
      display: block;
      width: 100%;
      height: auto;
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 10px 16px;
      align-items: center;
      padding: 8px 12px;
      border-top: 1px solid #d1d5db;
      background-color: #f9fafb;
      font-size: 11.5px;
      font-weight: 700;
      color: #1f2937;
    }
    .legend-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .swatch-parcel {
      width: 16px;
      height: 10px;
      background-color: #f4f7f2;
      border: 2px solid #111827;
    }
    .swatch-setback {
      width: 18px;
      height: 0;
      border-top: 2.2px dashed #b45309;
    }
    .swatch-obstacle {
      width: 14px;
      height: 10px;
      background-color: #fca5a5;
      border: 1.5px solid #7f1d1d;
    }
    .swatch-ref1 {
      width: 18px;
      height: 0;
      border-top: 2.5px dashed #1d4ed8;
    }
    .swatch-ref2 {
      width: 18px;
      height: 0;
      border-top: 2.5px dotted #6d28d9;
    }
    .swatch-line {
      width: 18px;
      height: 0;
      border-top: 1.5px solid #2f6f44;
    }
    .swatch-tree {
      width: 11px;
      height: 11px;
      border-radius: 999px;
      background-color: #15803d;
      border: 1.2px solid #052e16;
    }
    .summary-title {
      margin: 14px 0 6px 0;
      font-size: 15px;
      font-weight: 800;
      color: #111827;
    }
    .summary-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    .summary-table th,
    .summary-table td {
      border: 1.2px solid #374151;
      padding: 7px 10px;
      text-align: left;
      vertical-align: top;
      line-height: 1.35;
    }
    .summary-table th {
      width: 34%;
      background-color: #f3f4f6;
      font-weight: 800;
      color: #111827;
    }
    .summary-table td {
      font-weight: 600;
      color: #111827;
    }
    .footer-note {
      margin-top: 10px;
      font-size: 11px;
      color: #4b5563;
      text-align: right;
    }
    @media print {
      body {
        padding: 0;
      }
      .sheet {
        max-width: none;
      }
    }
  </style>
</head>
<body>
  <main class="sheet">
    <header class="header">
      <div>
        <h1 class="header-title">${escapeHtml(title)}</h1>
        <p class="header-sub">${locationSubtitle ? `${escapeHtml(locationSubtitle)} &bull; ` : ''}Tarih: ${escapeHtml(dateLabel)}</p>
      </div>
      <div class="kpi-box">
        <div class="kpi-value">${escapeHtml(formatNumberTr(layout.totalTrees, 0))}</div>
        <div class="kpi-label">Toplam Ağaç</div>
      </div>
    </header>

    <section class="map-card">
      ${svgMarkup}
      <div class="legend">
        <span class="legend-item"><span class="swatch-parcel"></span>Parsel Sınırı</span>
        <span class="legend-item"><span class="swatch-setback"></span>Çekme Payı</span>
        <span class="legend-item"><span class="swatch-obstacle"></span>Engel ve Payı</span>
        <span class="legend-item"><span class="swatch-ref1"></span>1. Yaslanma (Y1)</span>
        <span class="legend-item"><span class="swatch-ref2"></span>2. Yaslanma (Y2)</span>
        <span class="legend-item"><span class="swatch-line"></span>Dikim Hattı</span>
        <span class="legend-item"><span class="swatch-tree"></span>Ağaç</span>
      </div>
    </section>

    <h2 class="summary-title">Ölçü Özeti</h2>
    <table class="summary-table">
      <tbody>
        <tr>
          <th>Parsel Bilgisi</th>
          <td>${escapeHtml(parcelInfoText)}</td>
        </tr>
        <tr>
          <th>Toplam Alan</th>
          <td>${escapeHtml(areaText)}</td>
        </tr>
        <tr>
          <th>Toplam Ağaç Sayısı</th>
          <td>${escapeHtml(formatNumberTr(layout.totalTrees, 0))} adet</td>
        </tr>
        <tr>
          <th>Dikim Düzeni</th>
          <td>${escapeHtml(patternLabel)}</td>
        </tr>
        <tr>
          <th>Sıra Arası / Sıra Üzeri</th>
          <td>${escapeHtml(spacingText)}</td>
        </tr>
        <tr>
          <th>Kaydırma Ofseti</th>
          <td>${escapeHtml(offsetText)} (sıra arası / sıra üzeri)</td>
        </tr>
        <tr>
          <th>Çekme Payları</th>
          <td>${escapeHtml(setbacksSummary)}</td>
        </tr>
        <tr>
          <th>Engel Özeti</th>
          <td>${escapeHtml(obstaclesSummary)}</td>
        </tr>
      </tbody>
    </table>

    <p class="footer-note">Ölçüler yerel düzlemde metre cinsinden hesaplanmıştır. Kuzey yönü yukarıdadır.</p>
  </main>
</body>
</html>`;
}
