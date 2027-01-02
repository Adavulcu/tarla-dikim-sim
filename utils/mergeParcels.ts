import type {
  GeoPoint,
  GeoPolygon,
  LocalPoint,
  LocalPolygon,
  LocalRing,
  Parcel,
  ParcelGeoJsonInput,
  ParcelProperties,
} from '../types/parcel';
import { geoToLocal, localToGeo, parseParcelGeoJson } from './geojson';

/** Varsayılan bitişiklik ve sayısal hizalama toleransı (metre). */
export const DEFAULT_MERGE_TOLERANCE_METERS = 0.25;

/** Kesin geometrik karşılaştırmalar için küçük sayısal eşik. */
const EPSILON = 1e-9;
/** Kesişim/bölme sonrası çakışan noktaları eşleştirme eşiği (metre). */
const VERTEX_SNAP_EPS = 1e-5;
/** İki doğru parçasını paralel saymak için sin(açı) eşiği (~2.86°). */
const PARALLEL_SIN_THRESHOLD = 0.05;
/** Birleşik dış sınırdan elenecek aynı doğrultudaki ara nokta toleransı (metre). */
const COLLINEAR_EPS = 1e-3;
/** Sayısal artık sayılacak en küçük poligon/delik alanı (m²). */
const MIN_AREA_M2 = 1e-3;
/** Örnekleme noktasının kenardan alacağı üst sınır mesafe (metre). */
const MAX_SAMPLE_EPS = 1e-3;

/** `mergeAdjacentParcels` için desteklenen parsel girdisi tipleri. */
export type MergeParcelInput = string | ParcelGeoJsonInput | Parcel;

/** Birleştirme ayarları. */
export interface MergeParcelsOptions {
  /**
   * Bitişik veya küçük sayısal farkla ayrık kenarları birleşik kabul etme toleransı (metre).
   * Varsayılan: `0.25` m.
   */
  toleranceMeters?: number;
}

/** Başarılı birleştirme sonucu. */
export interface MergeParcelsSuccess {
  ok: true;
  /** Ortak coğrafi merkeze göre oluşturulmuş ve `utils/layout.ts` ile doğrudan uyumlu birleşik parsel. */
  parcel: Parcel;
  /** Birleştirilen kaynak parsel sayısı. */
  mergedCount: number;
  /** Birleştirilen parsellerin okunabilir etiketleri (ör. `["142/8", "142/9"]`). */
  parcelLabels: string[];
  /** Uygulanan bitişiklik toleransı (metre). */
  toleranceMeters: number;
}

/** Bitişik olmayan parsel vb. nedenlerle birleştirme yapılamadığında dönen sonuç. */
export interface MergeParcelsFailure {
  ok: false;
  /** Kullanıcıya doğrudan gösterilebilecek anlaşılır Türkçe uyarı mesajı. */
  warning: string;
  /** Ana gruba bitişik olmayan parsel indeksleri (0 tabanlı). */
  disconnectedIndices: number[];
  /** Ana gruba bitişik olmayan parsellerin okunabilir etiketleri. */
  disconnectedLabels: string[];
  /** Tespit edilen bağımsız parsel grupları (indeks dizileri). */
  components: number[][];
}

/** `mergeAdjacentParcels` dönüş tipi. */
export type MergeParcelsResult = MergeParcelsSuccess | MergeParcelsFailure;

/** Okunmuş tek bir parsel birimi (etiketi ve coğrafi poligonuyla birlikte). */
interface ParsedParcelUnit {
  index: number;
  label: string;
  properties: ParcelProperties;
  polygon: GeoPolygon;
}

interface Segment2D {
  a: LocalPoint;
  b: LocalPoint;
}

interface IndexedSegment {
  idA: number;
  idB: number;
  a: LocalPoint;
  b: LocalPoint;
}

interface DirectedEdge {
  from: number;
  to: number;
  used: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isParsedParcel(value: unknown): value is Parcel {
  return (
    isRecord(value) &&
    isRecord(value.center) &&
    typeof value.center.lat === 'number' &&
    typeof value.center.lon === 'number' &&
    Array.isArray(value.polygons) &&
    Array.isArray(value.localPolygons)
  );
}

function cross(a: LocalPoint, b: LocalPoint): number {
  return a.x * b.y - a.y * b.x;
}

function dot(a: LocalPoint, b: LocalPoint): number {
  return a.x * b.x + a.y * b.y;
}

function formatMetersTr(value: number): string {
  return value.toFixed(2).replace('.', ',');
}

function formatParcelLabel(properties: ParcelProperties, fallbackIndex: number): string {
  const ada = properties.ada !== undefined && properties.ada !== null ? String(properties.ada).trim() : '';
  const parsel =
    properties.parsel !== undefined && properties.parsel !== null ? String(properties.parsel).trim() : '';

  if (ada && parsel) {
    return `${ada}/${parsel}`;
  }
  if (parsel) {
    return `Parsel ${parsel}`;
  }
  return `${fallbackIndex + 1}. parsel`;
}

/** Poligon halkasının işaretli alanını hesaplar (pozitif: CCW, negatif: CW). */
function signedRingArea(ring: LocalRing): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

function ensureOrientation(ring: LocalRing, wantCCW: boolean): LocalRing {
  const area = signedRingArea(ring);
  const isCCW = area > 0;
  if (isCCW === wantCCW) {
    return ring;
  }
  return [...ring].reverse();
}

/** Sondaki kapanış tekrarı ve ardışık aynı köşeleri temizler. */
function cleanLocalRing(ring: LocalRing): LocalRing {
  const result: LocalRing = [];
  for (const pt of ring) {
    if (result.length === 0) {
      result.push({ x: pt.x, y: pt.y });
      continue;
    }
    const prev = result[result.length - 1];
    if (Math.hypot(pt.x - prev.x, pt.y - prev.y) > VERTEX_SNAP_EPS) {
      result.push({ x: pt.x, y: pt.y });
    }
  }

  while (result.length > 1) {
    const first = result[0];
    const last = result[result.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= VERTEX_SNAP_EPS) {
      result.pop();
    } else {
      break;
    }
  }

  return result;
}

/** Aynı doğrultu üzerindeki gereksiz ara köşeleri (ör. eski ortak kenar bölünme noktalarını) kaldırır. */
function simplifyCollinearRing(ring: LocalRing, eps = COLLINEAR_EPS): LocalRing {
  let current = cleanLocalRing(ring);
  if (current.length <= 3) {
    return current;
  }

  let changed = true;
  while (changed && current.length > 3) {
    changed = false;
    const nextRing: LocalRing = [];

    for (let i = 0; i < current.length; i++) {
      const prev = current[(i - 1 + current.length) % current.length];
      const curr = current[i];
      const next = current[(i + 1) % current.length];

      const segX = next.x - prev.x;
      const segY = next.y - prev.y;
      const segLen = Math.hypot(segX, segY);

      if (segLen <= EPSILON) {
        changed = true;
        continue;
      }

      const toCurrX = curr.x - prev.x;
      const toCurrY = curr.y - prev.y;
      const toNextX = next.x - curr.x;
      const toNextY = next.y - curr.y;

      const perpDist = Math.abs(toCurrX * segY - toCurrY * segX) / segLen;
      const isBetween = toCurrX * toNextX + toCurrY * toNextY > 0;

      if (perpDist <= eps && isBetween && current.length > 3) {
        changed = true;
        continue;
      }

      nextRing.push(curr);
    }

    current = nextRing;
  }

  return current;
}

/** Noktanın doğru parçasına en yakın noktası, mesafesi ve `t` parametresini döndürür. */
function projectPointToSegment(
  p: LocalPoint,
  a: LocalPoint,
  b: LocalPoint
): { point: LocalPoint; distance: number; t: number } {
  const abX = b.x - a.x;
  const abY = b.y - a.y;
  const lenSq = abX * abX + abY * abY;

  if (lenSq <= EPSILON * EPSILON) {
    return {
      point: { x: a.x, y: a.y },
      distance: Math.hypot(p.x - a.x, p.y - a.y),
      t: 0,
    };
  }

  const tRaw = ((p.x - a.x) * abX + (p.y - a.y) * abY) / lenSq;
  const t = Math.max(0, Math.min(1, tRaw));
  const closest = { x: a.x + t * abX, y: a.y + t * abY };
  return {
    point: closest,
    distance: Math.hypot(p.x - closest.x, p.y - closest.y),
    t,
  };
}

/** Işın atma (ray-casting) ile noktanın halka içinde olup olmadığını kontrol eder. */
function isPointInRing(point: LocalPoint, ring: LocalRing): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const pi = ring[i];
    const pj = ring[j];
    const crossesY = (pi.y > point.y) !== (pj.y > point.y);
    if (!crossesY) {
      continue;
    }

    const intersectX = ((pj.x - pi.x) * (point.y - pi.y)) / (pj.y - pi.y) + pi.x;
    if (point.x < intersectX) {
      inside = !inside;
    }
  }
  return inside;
}

function isPointInLocalPolygon(point: LocalPoint, polygon: LocalPolygon): boolean {
  if (!isPointInRing(point, polygon.outer)) {
    return false;
  }
  for (const hole of polygon.holes) {
    if (isPointInRing(point, hole)) {
      return false;
    }
  }
  return true;
}

/** İki poligonun kenarları arasında tolerans dahilinde örtüşen ortak parça uzunluğunu hesaplar. */
function parallelSegmentsOverlapLength(
  a1: LocalPoint,
  a2: LocalPoint,
  b1: LocalPoint,
  b2: LocalPoint,
  tolerance: number
): number {
  const va = { x: a2.x - a1.x, y: a2.y - a1.y };
  const vb = { x: b2.x - b1.x, y: b2.y - b1.y };
  const lenA = Math.hypot(va.x, va.y);
  const lenB = Math.hypot(vb.x, vb.y);
  if (lenA <= EPSILON || lenB <= EPSILON) {
    return 0;
  }

  const ua = { x: va.x / lenA, y: va.y / lenA };
  const ub = { x: vb.x / lenB, y: vb.y / lenB };
  if (Math.abs(cross(ua, ub)) > PARALLEL_SIN_THRESHOLD) {
    return 0;
  }

  // `a1 -> a2` doğrultusu üzerinde `b1` ve `b2` izdüşümlerini bul.
  const tB1 = dot({ x: b1.x - a1.x, y: b1.y - a1.y }, ua);
  const tB2 = dot({ x: b2.x - a1.x, y: b2.y - a1.y }, ua);
  const overlapStart = Math.max(0, Math.min(tB1, tB2));
  const overlapEnd = Math.min(lenA, Math.max(tB1, tB2));
  const overlapLen = overlapEnd - overlapStart;

  if (overlapLen <= EPSILON) {
    return 0;
  }

  // Örtüşme aralığının başı ve sonundaki dik uzaklıkların tolerans içinde olduğunu doğrula.
  const normal = { x: -ua.y, y: ua.x };
  const pStartA = { x: a1.x + ua.x * overlapStart, y: a1.y + ua.y * overlapStart };
  const pEndA = { x: a1.x + ua.x * overlapEnd, y: a1.y + ua.y * overlapEnd };

  const dStart = projectPointToSegment(pStartA, b1, b2).distance;
  const dEnd = projectPointToSegment(pEndA, b1, b2).distance;

  if (dStart > tolerance || dEnd > tolerance) {
    return 0;
  }

  // Ayrıca `b` uç noktalarının `a` doğrusuna dik mesafesinin makul olduğundan emin ol.
  const perp1 = Math.abs(dot({ x: b1.x - a1.x, y: b1.y - a1.y }, normal));
  const perp2 = Math.abs(dot({ x: b2.x - a1.x, y: b2.y - a1.y }, normal));
  if (Math.min(perp1, perp2) > tolerance) {
    return 0;
  }

  return overlapLen;
}

/** İki doğru parçasının içten kesişip kesişmediğini kontrol eder. */
function segmentsIntersectProperlyOrTouch(
  a1: LocalPoint,
  a2: LocalPoint,
  b1: LocalPoint,
  b2: LocalPoint
): boolean {
  const va = { x: a2.x - a1.x, y: a2.y - a1.y };
  const vb = { x: b2.x - b1.x, y: b2.y - b1.y };
  const denom = cross(va, vb);
  if (Math.abs(denom) <= EPSILON) {
    return false;
  }

  const diff = { x: b1.x - a1.x, y: b1.y - a1.y };
  const t = cross(diff, vb) / denom;
  const u = cross(diff, va) / denom;

  return t > EPSILON && t < 1 - EPSILON && u > EPSILON && u < 1 - EPSILON;
}

function getAllRingSegments(polygon: LocalPolygon): Segment2D[] {
  const segments: Segment2D[] = [];
  const rings: LocalRing[] = [polygon.outer, ...polygon.holes];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      segments.push({ a: ring[i], b: ring[(i + 1) % ring.length] });
    }
  }
  return segments;
}

function computePolygonBounds(polygon: LocalPolygon): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const pt of polygon.outer) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  return { minX, maxX, minY, maxY };
}

/**
 * İki poligonun ortak bir kenar paylaştığını (tolerans dahilinde) veya alan olarak
 * örtüştüğünü doğrular. Yalnızca tek köşede değen parseller bitişik sayılmaz.
 */
function arePolygonsEdgeAdjacent(
  polyA: LocalPolygon,
  polyB: LocalPolygon,
  tolerance: number
): boolean {
  const bA = computePolygonBounds(polyA);
  const bB = computePolygonBounds(polyB);
  if (
    bA.maxX + tolerance < bB.minX ||
    bB.maxX + tolerance < bA.minX ||
    bA.maxY + tolerance < bB.minY ||
    bB.maxY + tolerance < bA.minY
  ) {
    return false;
  }

  const segsA = getAllRingSegments(polyA);
  const segsB = getAllRingSegments(polyB);
  // Tek köşede kayma/dokunma durumunu yanlışlıkla ortak kenar saymamak için asgari örtüşme uzunluğu.
  const minOverlapLength = Math.max(tolerance, 1e-4);

  for (const sa of segsA) {
    for (const sb of segsB) {
      if (parallelSegmentsOverlapLength(sa.a, sa.b, sb.a, sb.b, tolerance) > minOverlapLength) {
        return true;
      }

      if (segmentsIntersectProperlyOrTouch(sa.a, sa.b, sb.a, sb.b)) {
        return true;
      }
    }
  }

  // Bir poligon tamamen diğerinin içindeyse (ör. iç içe / kapsanan parsel) de bağlı kabul et.
  if (polyA.outer.length > 0 && isPointInLocalPolygon(polyA.outer[0], polyB)) {
    return true;
  }
  if (polyB.outer.length > 0 && isPointInLocalPolygon(polyB.outer[0], polyA)) {
    return true;
  }

  return false;
}

/** Adjacency grafında bağlı bileşenleri (ayrı parsel gruplarını) BFS ile bulur. */
function findConnectedComponents(polygons: LocalPolygon[], tolerance: number): number[][] {
  const n = polygons.length;
  const adj: number[][] = Array.from({ length: n }, () => []);

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (arePolygonsEdgeAdjacent(polygons[i], polygons[j], tolerance)) {
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }

  const visited = new Array<boolean>(n).fill(false);
  const components: number[][] = [];

  for (let start = 0; start < n; start++) {
    if (visited[start]) {
      continue;
    }

    const component: number[] = [];
    const queue: number[] = [start];
    visited[start] = true;

    while (queue.length > 0) {
      const current = queue.shift()!;
      component.push(current);
      for (const neighbor of adj[current]) {
        if (!visited[neighbor]) {
          visited[neighbor] = true;
          queue.push(neighbor);
        }
      }
    }

    component.sort((a, b) => a - b);
    components.push(component);
  }

  return components;
}

function getNetPolygonArea(polygon: LocalPolygon): number {
  let area = Math.abs(signedRingArea(polygon.outer));
  for (const hole of polygon.holes) {
    area -= Math.abs(signedRingArea(hole));
  }
  return Math.max(0, area);
}

/** En büyük bağlı bileşeni seçer (önce parsel sayısı, sonra toplam alan, sonra ilk indeks). */
function pickMainComponentIndex(components: number[][], polygons: LocalPolygon[]): number {
  let bestIdx = 0;
  let bestSize = components[0].length;
  let bestArea = components[0].reduce((sum, idx) => sum + getNetPolygonArea(polygons[idx]), 0);

  for (let i = 1; i < components.length; i++) {
    const comp = components[i];
    const size = comp.length;
    const area = comp.reduce((sum, idx) => sum + getNetPolygonArea(polygons[idx]), 0);
    if (size > bestSize || (size === bestSize && area > bestArea + MIN_AREA_M2)) {
      bestIdx = i;
      bestSize = size;
      bestArea = area;
    }
  }

  return bestIdx;
}

/**
 * Küçük sayısal boşlukları kapatmak için bitişik poligonların köşelerini ve neredeyse
 * paralel ortak kenarlarını tolerans sınırını aşmadan hizalar.
 */
function snapAdjacentPolygons(sourcePolygons: LocalPolygon[], tolerance: number): LocalPolygon[] {
  const polygons: LocalPolygon[] = sourcePolygons.map((poly) => ({
    outer: poly.outer.map((p) => ({ x: p.x, y: p.y })),
    holes: poly.holes.map((hole) => hole.map((p) => ({ x: p.x, y: p.y }))),
  }));

  if (tolerance <= EPSILON || polygons.length < 2) {
    return polygons;
  }

  // Orijinal konumdan sapmayı tolerans içinde tutmak için başlangıç noktalarını sakla.
  const allRings: Array<{ polyIdx: number; ring: LocalRing; original: LocalRing }> = [];
  polygons.forEach((poly, polyIdx) => {
    allRings.push({
      polyIdx,
      ring: poly.outer,
      original: poly.outer.map((p) => ({ x: p.x, y: p.y })),
    });
    for (const hole of poly.holes) {
      allRings.push({
        polyIdx,
        ring: hole,
        original: hole.map((p) => ({ x: p.x, y: p.y })),
      });
    }
  });

  const maxDrift = tolerance * 1.1;
  const moveVertex = (
    entry: { ring: LocalRing; original: LocalRing },
    vertexIdx: number,
    target: LocalPoint
  ): boolean => {
    const orig = entry.original[vertexIdx];
    if (Math.hypot(target.x - orig.x, target.y - orig.y) > maxDrift) {
      return false;
    }
    entry.ring[vertexIdx] = { x: target.x, y: target.y };
    return true;
  };

  // 1) Birbirine çok yakın köşeleri ilk karşılaşılan referans köşeye sabitle (zincir kaymayı önler).
  const vertexAnchors: Array<{ point: LocalPoint; polyIdx: number }> = [];
  for (const entry of allRings) {
    for (let i = 0; i < entry.ring.length; i++) {
      const pt = entry.ring[i];
      let snapped = false;
      for (const anchor of vertexAnchors) {
        if (anchor.polyIdx === entry.polyIdx) {
          continue;
        }
        if (Math.hypot(pt.x - anchor.point.x, pt.y - anchor.point.y) <= tolerance) {
          snapped = moveVertex(entry, i, anchor.point);
          break;
        }
      }
      if (!snapped) {
        vertexAnchors.push({ point: { x: entry.ring[i].x, y: entry.ring[i].y }, polyIdx: entry.polyIdx });
      }
    }
  }

  // 2) Örtüşen neredeyse paralel kenarlarda sonraki kenarın uçlarını referans doğruya dik izdüşür.
  //    Böylece kaydırılmış (T-bağlantılı) iki parsel arasında 0.1–0.25 m'lik şerit boşluk eğilmeden kapanır.
  const minOverlapLen = Math.max(tolerance, 1e-4);
  for (let rA = 0; rA < allRings.length; rA++) {
    const entryA = allRings[rA];
    const ringA = entryA.ring;

    for (let rB = rA + 1; rB < allRings.length; rB++) {
      const entryB = allRings[rB];
      if (entryA.polyIdx === entryB.polyIdx) {
        continue;
      }
      const ringB = entryB.ring;

      for (let i = 0; i < ringA.length; i++) {
        const a1 = ringA[i];
        const a2 = ringA[(i + 1) % ringA.length];
        const vaX = a2.x - a1.x;
        const vaY = a2.y - a1.y;
        const lenA = Math.hypot(vaX, vaY);
        if (lenA <= EPSILON) {
          continue;
        }
        const ua = { x: vaX / lenA, y: vaY / lenA };

        for (let j = 0; j < ringB.length; j++) {
          const jNext = (j + 1) % ringB.length;
          const b1 = ringB[j];
          const b2 = ringB[jNext];
          if (parallelSegmentsOverlapLength(a1, a2, b1, b2, tolerance) <= minOverlapLen) {
            continue;
          }

          // b1 ve b2 noktalarını a1-a2 doğrultusu üzerine dik olarak hizala.
          const projB1 = dot({ x: b1.x - a1.x, y: b1.y - a1.y }, ua);
          const projB2 = dot({ x: b2.x - a1.x, y: b2.y - a1.y }, ua);
          const targetB1 = { x: a1.x + ua.x * projB1, y: a1.y + ua.y * projB1 };
          const targetB2 = { x: a1.x + ua.x * projB2, y: a1.y + ua.y * projB2 };

          moveVertex(entryB, j, targetB1);
          moveVertex(entryB, jNext, targetB2);
        }
      }
    }
  }

  // 3) Hâlâ başka bir poligon kenarına `tolerance` kadar yakın kalmış tekil köşeleri o kenara yapıştır.
  for (let rA = 0; rA < allRings.length; rA++) {
    const entryA = allRings[rA];
    for (let i = 0; i < entryA.ring.length; i++) {
      const pt = entryA.ring[i];
      let bestTarget: LocalPoint | null = null;
      let bestDist = tolerance;

      for (let rB = 0; rB < allRings.length; rB++) {
        const entryB = allRings[rB];
        if (entryB.polyIdx === entryA.polyIdx) {
          continue;
        }
        const ringB = entryB.ring;
        for (let j = 0; j < ringB.length; j++) {
          const b1 = ringB[j];
          const b2 = ringB[(j + 1) % ringB.length];
          const proj = projectPointToSegment(pt, b1, b2);
          if (proj.distance <= bestDist && proj.distance > VERTEX_SNAP_EPS) {
            bestDist = proj.distance;
            bestTarget = proj.point;
          }
        }
      }

      if (bestTarget) {
        moveVertex(entryA, i, bestTarget);
      }
    }
  }

  // Hizalama sonrası oluşabilecek çok kısa tekrarlı köşeleri temizle.
  return polygons.map((poly) => ({
    outer: ensureOrientation(cleanLocalRing(poly.outer), true),
    holes: poly.holes
      .map((hole) => ensureOrientation(cleanLocalRing(hole), false))
      .filter((hole) => hole.length >= 3 && Math.abs(signedRingArea(hole)) > MIN_AREA_M2),
  }));
}

/** Noktaları sabit bir sayısal hassasiyetle tekil tamsayı kimliklere eşler. */
class VertexRegistry {
  private readonly cellSize: number;
  private readonly grid = new Map<string, number[]>();
  public readonly points: LocalPoint[] = [];

  constructor(snapEps = VERTEX_SNAP_EPS) {
    this.cellSize = snapEps;
  }

  private cellKey(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  public getOrCreate(pt: LocalPoint): number {
    const cx = Math.floor(pt.x / this.cellSize);
    const cy = Math.floor(pt.y / this.cellSize);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = this.grid.get(this.cellKey(cx + dx, cy + dy));
        if (!bucket) {
          continue;
        }
        for (const id of bucket) {
          const existing = this.points[id];
          if (Math.hypot(pt.x - existing.x, pt.y - existing.y) <= this.cellSize) {
            return id;
          }
        }
      }
    }

    const id = this.points.length;
    this.points.push({ x: pt.x, y: pt.y });
    const key = this.cellKey(cx, cy);
    const bucket = this.grid.get(key);
    if (bucket) {
      bucket.push(id);
    } else {
      this.grid.set(key, [id]);
    }
    return id;
  }
}

/**
 * Tüm poligon kenarlarını birbirleriyle kesişim ve ortak uç noktalarından bölerek
 * tekil, birbiriyle içten kesişmeyen temel doğru parçaları kümesi üretir.
 */
function buildElementarySegments(polygons: LocalPolygon[]): {
  vertices: LocalPoint[];
  segments: IndexedSegment[];
} {
  const rawSegments: Segment2D[] = [];
  for (const poly of polygons) {
    rawSegments.push(...getAllRingSegments(poly));
  }

  const splitParams: number[][] = rawSegments.map(() => [0, 1]);

  for (let i = 0; i < rawSegments.length; i++) {
    const s1 = rawSegments[i];
    const v1 = { x: s1.b.x - s1.a.x, y: s1.b.y - s1.a.y };
    const len1Sq = dot(v1, v1);
    if (len1Sq <= EPSILON * EPSILON) {
      continue;
    }

    for (let j = i + 1; j < rawSegments.length; j++) {
      const s2 = rawSegments[j];
      const v2 = { x: s2.b.x - s2.a.x, y: s2.b.y - s2.a.y };
      const len2Sq = dot(v2, v2);
      if (len2Sq <= EPSILON * EPSILON) {
        continue;
      }

      const denom = cross(v1, v2);
      if (Math.abs(denom) > EPSILON) {
        // Kesişen veya uçtan değen iki doğru parçası.
        const diff = { x: s2.a.x - s1.a.x, y: s2.a.y - s1.a.y };
        const t = cross(diff, v2) / denom;
        const u = cross(diff, v1) / denom;

        const len1 = Math.sqrt(len1Sq);
        const len2 = Math.sqrt(len2Sq);
        const tolT = VERTEX_SNAP_EPS / len1;
        const tolU = VERTEX_SNAP_EPS / len2;

        if (t >= -tolT && t <= 1 + tolT && u >= -tolU && u <= 1 + tolU) {
          const clampedT = Math.max(0, Math.min(1, t));
          const clampedU = Math.max(0, Math.min(1, u));
          if (clampedT > tolT && clampedT < 1 - tolT) {
            splitParams[i].push(clampedT);
          }
          if (clampedU > tolU && clampedU < 1 - tolU) {
            splitParams[j].push(clampedU);
          }
        }
      } else {
        // Paralel ve aynı doğrultuda örtüşen kenarlar (T-bağlantıları ve kısmi ortak kenarlar).
        const p2a = projectPointToSegment(s2.a, s1.a, s1.b);
        if (p2a.distance <= VERTEX_SNAP_EPS && p2a.t > 0 && p2a.t < 1) {
          splitParams[i].push(p2a.t);
        }
        const p2b = projectPointToSegment(s2.b, s1.a, s1.b);
        if (p2b.distance <= VERTEX_SNAP_EPS && p2b.t > 0 && p2b.t < 1) {
          splitParams[i].push(p2b.t);
        }

        const p1a = projectPointToSegment(s1.a, s2.a, s2.b);
        if (p1a.distance <= VERTEX_SNAP_EPS && p1a.t > 0 && p1a.t < 1) {
          splitParams[j].push(p1a.t);
        }
        const p1b = projectPointToSegment(s1.b, s2.a, s2.b);
        if (p1b.distance <= VERTEX_SNAP_EPS && p1b.t > 0 && p1b.t < 1) {
          splitParams[j].push(p1b.t);
        }
      }
    }
  }

  const registry = new VertexRegistry(VERTEX_SNAP_EPS);
  const seenEdges = new Set<string>();
  const segments: IndexedSegment[] = [];

  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i];
    const params = splitParams[i].sort((a, b) => a - b);

    for (let k = 0; k < params.length - 1; k++) {
      const t0 = params[k];
      const t1 = params[k + 1];
      if (t1 - t0 <= EPSILON) {
        continue;
      }

      const ptA = { x: seg.a.x + (seg.b.x - seg.a.x) * t0, y: seg.a.y + (seg.b.y - seg.a.y) * t0 };
      const ptB = { x: seg.a.x + (seg.b.x - seg.a.x) * t1, y: seg.a.y + (seg.b.y - seg.a.y) * t1 };

      const idA = registry.getOrCreate(ptA);
      const idB = registry.getOrCreate(ptB);
      if (idA === idB) {
        continue;
      }

      const edgeKey = idA < idB ? `${idA}:${idB}` : `${idB}:${idA}`;
      if (seenEdges.has(edgeKey)) {
        continue;
      }
      seenEdges.add(edgeKey);

      segments.push({
        idA,
        idB,
        a: registry.points[idA],
        b: registry.points[idB],
      });
    }
  }

  return { vertices: registry.points, segments };
}

/**
 * Ortak iç kenarları atıp yalnızca birleşik alanın gerçek dış ve delik sınır kenarlarını
 * (içi sol tarafta kalacak yönde) tutar.
 */
function extractUnionBoundaryEdges(
  polygons: LocalPolygon[],
  segments: IndexedSegment[]
): DirectedEdge[] {
  const boundaryEdges: DirectedEdge[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const dx = seg.b.x - seg.a.x;
    const dy = seg.b.y - seg.a.y;
    const len = Math.hypot(dx, dy);
    if (len <= VERTEX_SNAP_EPS) {
      continue;
    }

    const mid: LocalPoint = { x: (seg.a.x + seg.b.x) * 0.5, y: (seg.a.y + seg.b.y) * 0.5 };
    const normal: LocalPoint = { x: -dy / len, y: dx / len };

    // Örnekleme ofsetini diğer en yakın kenarı aşmayacak şekilde küçük tut.
    let minDist = Infinity;
    for (let j = 0; j < segments.length; j++) {
      if (i === j) {
        continue;
      }
      const other = segments[j];
      const dist = projectPointToSegment(mid, other.a, other.b).distance;
      if (dist < minDist) {
        minDist = dist;
      }
    }

    const sampleEps = Math.max(1e-8, Math.min(MAX_SAMPLE_EPS, len * 0.1, minDist * 0.25));
    const leftPoint: LocalPoint = { x: mid.x + normal.x * sampleEps, y: mid.y + normal.y * sampleEps };
    const rightPoint: LocalPoint = { x: mid.x - normal.x * sampleEps, y: mid.y - normal.y * sampleEps };

    const insideLeft = polygons.some((poly) => isPointInLocalPolygon(leftPoint, poly));
    const insideRight = polygons.some((poly) => isPointInLocalPolygon(rightPoint, poly));

    // İki taraf da içerideyse paylaşılan iç kenardır -> çıkarılır.
    // İki taraf da dışarıdaysa artık kenardır -> çıkarılır.
    if (insideLeft === insideRight) {
      continue;
    }

    if (insideLeft) {
      boundaryEdges.push({ from: seg.idA, to: seg.idB, used: false });
    } else {
      boundaryEdges.push({ from: seg.idB, to: seg.idA, used: false });
    }
  }

  return boundaryEdges;
}

/**
 * Yönlendirilmiş sınır kenarlarını kapalı halkalara (CCW dış sınır, CW iç boşluk) dizer.
 * Tek noktada kesişen iki lob durumunda iç alanı solda tutacak en dar dönüş seçilir.
 */
function traceBoundaryRings(vertices: LocalPoint[], edges: DirectedEdge[]): LocalRing[] {
  const outgoing = new Map<number, DirectedEdge[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge.from);
    if (list) {
      list.push(edge);
    } else {
      outgoing.set(edge.from, [edge]);
    }
  }

  const rings: LocalRing[] = [];
  const maxSteps = edges.length + 1;

  for (const startEdge of edges) {
    if (startEdge.used) {
      continue;
    }

    const ring: LocalRing = [];
    let currentEdge: DirectedEdge | null = startEdge;
    let steps = 0;

    while (currentEdge && !currentEdge.used && steps < maxSteps) {
      currentEdge.used = true;
      ring.push(vertices[currentEdge.from]);
      steps++;

      const nextVertexId: number = currentEdge.to;
      if (nextVertexId === startEdge.from) {
        break;
      }

      const candidates: DirectedEdge[] = (outgoing.get(nextVertexId) ?? []).filter((e) => !e.used);
      if (candidates.length === 0) {
        break;
      }

      if (candidates.length === 1) {
        currentEdge = candidates[0];
        continue;
      }

      // Geri yön vektöründen saat yönünde (CW) en küçük açıyı veren kenar iç alanı solda tutar.
      const prevPt = vertices[currentEdge.from];
      const currPt = vertices[nextVertexId];
      const backAngle = Math.atan2(prevPt.y - currPt.y, prevPt.x - currPt.x);

      let bestEdge = candidates[0];
      let bestCwAngle = Infinity;

      for (const candidate of candidates) {
        const nextPt = vertices[candidate.to];
        const outAngle = Math.atan2(nextPt.y - currPt.y, nextPt.x - currPt.x);
        let cwAngle = backAngle - outAngle;
        while (cwAngle <= 0) cwAngle += 2 * Math.PI;
        while (cwAngle > 2 * Math.PI) cwAngle -= 2 * Math.PI;

        if (cwAngle < bestCwAngle) {
          bestCwAngle = cwAngle;
          bestEdge = candidate;
        }
      }

      currentEdge = bestEdge;
    }

    const simplified = simplifyCollinearRing(ring);
    if (simplified.length >= 3 && Math.abs(signedRingArea(simplified)) > MIN_AREA_M2) {
      rings.push(simplified);
    }
  }

  return rings;
}

/** CW delik halkasının iç tarafında kalan güvenli bir test noktası üretir. */
function pickHoleTestPoint(hole: LocalRing): LocalPoint {
  if (hole.length < 3) {
    return hole[0];
  }
  const a = hole[0];
  const b = hole[1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= EPSILON) {
    return a;
  }
  // CW delik halkasında iç boşluk kenarın sağ tarafındadır.
  const rightNormal = { x: dy / len, y: -dx / len };
  const eps = Math.min(1e-3, len * 0.05);
  return { x: (a.x + b.x) * 0.5 + rightNormal.x * eps, y: (a.y + b.y) * 0.5 + rightNormal.y * eps };
}

/** Dış sınır (CCW) ve iç boşluk (CW) halkalarını eşleştirip yerel poligon listesi oluşturur. */
function assembleLocalPolygons(rings: LocalRing[]): LocalPolygon[] {
  const outerEntries: Array<{ ring: LocalRing; area: number; holes: LocalRing[] }> = [];
  const holes: LocalRing[] = [];

  for (const ring of rings) {
    const area = signedRingArea(ring);
    if (area > MIN_AREA_M2) {
      outerEntries.push({ ring, area, holes: [] });
    } else if (area < -MIN_AREA_M2) {
      holes.push(ring);
    }
  }

  // Birden fazla dış halka varsa (ör. tek noktada birleşen loblar), delikleri en küçük kapsayan halkaya bağla.
  outerEntries.sort((a, b) => a.area - b.area);

  for (const hole of holes) {
    const testPoint = pickHoleTestPoint(hole);
    const parent =
      outerEntries.find((entry) => isPointInRing(testPoint, entry.ring)) ??
      outerEntries[outerEntries.length - 1];
    if (parent) {
      parent.holes.push(hole);
    }
  }

  // En büyük dış halkayı başa koy (yaslanma hattı varsayılan `polygonIndex: 0` için en anlamlı sonuç).
  outerEntries.sort((a, b) => b.area - a.area);
  return outerEntries.map((entry) => ({
    outer: entry.ring,
    holes: entry.holes,
  }));
}

/** Tek bir girdiyi (dosya metni, FeatureCollection, Feature, Geometry veya Parcel) parsel birimlerine açar. */
function parseInputToUnits(input: unknown, startIndex: number): ParsedParcelUnit[] {
  if (isParsedParcel(input)) {
    const baseLabel = formatParcelLabel(input.properties, startIndex);
    return input.polygons.map((polygon, polyIdx) => ({
      index: startIndex + polyIdx,
      label: input.polygons.length > 1 ? `${baseLabel} (${polyIdx + 1}. parça)` : baseLabel,
      properties: { ...input.properties },
      polygon,
    }));
  }

  let root: unknown = input;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.length === 0) {
      throw new Error('GeoJSON verisi boş. Lütfen geçerli bir TKGM GeoJSON dosyası girin.');
    }
    try {
      root = JSON.parse(trimmed);
    } catch {
      throw new Error('JSON biçimi hatalı. Veri geçerli bir JSON olarak ayrıştırılamadı.');
    }
  }

  if (isRecord(root) && root.type === 'FeatureCollection' && Array.isArray(root.features)) {
    if (root.features.length === 0) {
      throw new Error('GeoJSON FeatureCollection içinde hiç parsel (feature) bulunamadı.');
    }

    const units: ParsedParcelUnit[] = [];
    let currentIndex = startIndex;

    for (const rawFeature of root.features) {
      // Her feature'ı ayrı ayrıştırarak ada/parsel özniteliklerini ve uyarı etiketlerini koruruz.
      const parsedFeature = parseParcelGeoJson(rawFeature);
      const baseLabel = formatParcelLabel(parsedFeature.properties, currentIndex);

      parsedFeature.polygons.forEach((polygon, polyIdx) => {
        units.push({
          index: currentIndex + polyIdx,
          label:
            parsedFeature.polygons.length > 1 ? `${baseLabel} (${polyIdx + 1}. parça)` : baseLabel,
          properties: { ...parsedFeature.properties },
          polygon,
        });
      });

      currentIndex += parsedFeature.polygons.length;
    }

    return units;
  }

  // Feature, Polygon veya MultiPolygon için mevcut ayrıştırıcıyı doğrudan kullan.
  const parsed = parseParcelGeoJson(root);
  const baseLabel = formatParcelLabel(parsed.properties, startIndex);
  return parsed.polygons.map((polygon, polyIdx) => ({
    index: startIndex + polyIdx,
    label: parsed.polygons.length > 1 ? `${baseLabel} (${polyIdx + 1}. parça)` : baseLabel,
    properties: { ...parsed.properties },
    polygon,
  }));
}

/** Tüm parsellerin ortak coğrafi sınırlayıcı kutu merkezini hesaplar. */
function computeCommonCenter(units: ParsedParcelUnit[]): GeoPoint {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;

  for (const unit of units) {
    for (const point of unit.polygon.outer) {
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

/** Birleşik parsel için anlamlı öznitelik özeti oluşturur. */
function buildMergedProperties(
  units: ParsedParcelUnit[],
  mergedLocalPolygons: LocalPolygon[]
): ParcelProperties {
  const first = units[0].properties;
  const labels = units.map((u) => u.label);

  const uniqueAda = new Set(
    units
      .map((u) => (u.properties.ada !== undefined && u.properties.ada !== null ? String(u.properties.ada).trim() : ''))
      .filter(Boolean)
  );
  const parselNumbers = units
    .map((u) =>
      u.properties.parsel !== undefined && u.properties.parsel !== null ? String(u.properties.parsel).trim() : ''
    )
    .filter(Boolean);

  const totalArea = mergedLocalPolygons.reduce((sum, poly) => sum + getNetPolygonArea(poly), 0);

  const properties: ParcelProperties = {
    ...first,
    alan: Math.round(totalArea),
    birlesikParselSayisi: units.length,
    birlesikParseller: labels,
  };

  if (units.length > 1) {
    if (uniqueAda.size === 1 && parselNumbers.length === units.length) {
      properties.parsel = parselNumbers.join(' + ');
    } else if (labels.length > 0) {
      properties.parsel = labels.join(' + ');
    }
  }

  return properties;
}

/**
 * Birden fazla bitişik TKGM GeoJSON parselini tek bir ortak coğrafi merkeze göre yerel metre
 * `(x, y)` koordinatlarına çevirip paylaşılan iç kenarları çıkararak birleşik tarla sınırına dönüştürür.
 *
 * - Ortak iç kenarlar silindiği için `utils/layout.ts` çekme payını yalnızca dış sınıra ve varsa
 *   gerçek iç boşluklara (deliklere) uygular.
 * - Bitişik olmayan (veya yalnızca tek köşeden değen) parsel varsa sessizce birleştirmez;
 *   açık bir Türkçe uyarı mesajıyla başarısız sonuç döndürür.
 */
export function mergeAdjacentParcels(
  inputs: MergeParcelInput | readonly MergeParcelInput[],
  options?: MergeParcelsOptions
): MergeParcelsResult {
  const toleranceMeters = options?.toleranceMeters ?? DEFAULT_MERGE_TOLERANCE_METERS;
  if (typeof toleranceMeters !== 'number' || !Number.isFinite(toleranceMeters) || toleranceMeters < 0) {
    throw new Error('Bitişiklik toleransı sıfır veya pozitif sonlu bir sayı olmalıdır.');
  }

  const inputList = Array.isArray(inputs) ? inputs : [inputs];
  if (inputList.length === 0) {
    return {
      ok: false,
      warning: 'Birleştirilecek en az bir parsel verisi seçilmelidir.',
      disconnectedIndices: [],
      disconnectedLabels: [],
      components: [],
    };
  }

  // 1) Tüm girdileri tek tek parsel birimlerine dönüştür.
  const units: ParsedParcelUnit[] = [];
  for (const item of inputList) {
    units.push(...parseInputToUnits(item, units.length));
  }

  if (units.length === 0) {
    return {
      ok: false,
      warning: 'Geçerli bir parsel geometrisi bulunamadı.',
      disconnectedIndices: [],
      disconnectedLabels: [],
      components: [],
    };
  }

  // 2) Tüm parseller için tek ortak coğrafi merkez hesapla ve yerel metreye çevir.
  const center = computeCommonCenter(units);
  const localPolygons: LocalPolygon[] = units.map((unit) => {
    const outer = ensureOrientation(
      cleanLocalRing(unit.polygon.outer.map((pt) => geoToLocal([pt.lon, pt.lat], center))),
      true
    );
    const holes = unit.polygon.holes
      .map((hole) =>
        ensureOrientation(
          cleanLocalRing(hole.map((pt) => geoToLocal([pt.lon, pt.lat], center))),
          false
        )
      )
      .filter((hole) => hole.length >= 3 && Math.abs(signedRingArea(hole)) > MIN_AREA_M2);

    if (outer.length < 3 || Math.abs(signedRingArea(outer)) <= MIN_AREA_M2) {
      throw new Error(`${unit.label} geçerli bir alan oluşturmuyor (en az 3 farklı köşe gerekli).`);
    }

    return { outer, holes };
  });

  // Tek parsel verildiyse birleştirmeye gerek kalmadan ortak merkezli Parcel döndür.
  if (units.length === 1) {
    const singleProperties = buildMergedProperties(units, localPolygons);
    const geoPolygons: GeoPolygon[] = localPolygons.map((poly) => ({
      outer: poly.outer.map((pt) => {
        const [lon, lat] = localToGeo(pt, center);
        return { lat, lon };
      }),
      holes: poly.holes.map((hole) =>
        hole.map((pt) => {
          const [lon, lat] = localToGeo(pt, center);
          return { lat, lon };
        })
      ),
    }));

    return {
      ok: true,
      parcel: {
        properties: singleProperties,
        center,
        polygons: geoPolygons,
        localPolygons,
      },
      mergedCount: 1,
      parcelLabels: [units[0].label],
      toleranceMeters,
    };
  }

  // 3) Parsellerin birbirine kenar bazında bitişik olduğunu doğrula.
  const components = findConnectedComponents(localPolygons, toleranceMeters);
  if (components.length > 1) {
    const mainCompIdx = pickMainComponentIndex(components, localPolygons);
    const mainSet = new Set(components[mainCompIdx]);
    const disconnectedIndices = units
      .map((u) => u.index)
      .filter((idx) => !mainSet.has(idx));
    const disconnectedLabels = disconnectedIndices.map((idx) => units[idx].label);
    const labelText = disconnectedLabels.map((l) => `"${l}"`).join(', ');
    const tolText = formatMetersTr(toleranceMeters);

    const warning =
      `Seçilen parsellerden ${labelText} diğer parsellere bitişik değil ` +
      `(tolerans: ${tolText} m). Bitişik olmayan parseller birleştirilmedi.`;

    return {
      ok: false,
      warning,
      disconnectedIndices,
      disconnectedLabels,
      components,
    };
  }

  // 4) Tolerans dahilindeki küçük sayısal boşluk/kaymaları hizala, kenarları böl ve iç kenarları çıkar.
  const snappedPolygons = snapAdjacentPolygons(localPolygons, toleranceMeters);
  const { vertices, segments } = buildElementarySegments(snappedPolygons);
  const boundaryEdges = extractUnionBoundaryEdges(snappedPolygons, segments);
  const tracedRings = traceBoundaryRings(vertices, boundaryEdges);
  const mergedLocalPolygons = assembleLocalPolygons(tracedRings);

  if (mergedLocalPolygons.length === 0) {
    return {
      ok: false,
      warning: 'Parseller birleştirilirken geçerli bir dış sınır oluşturulamadı. Lütfen parsel geometrilerini kontrol edin.',
      disconnectedIndices: [],
      disconnectedLabels: [],
      components,
    };
  }

  // 5) Birleşik yerel koordinatları ortak merkeze göre tekrar coğrafi koordinatlara dönüştür.
  const mergedGeoPolygons: GeoPolygon[] = mergedLocalPolygons.map((poly) => ({
    outer: poly.outer.map((pt) => {
      const [lon, lat] = localToGeo(pt, center);
      return { lat, lon };
    }),
    holes: poly.holes.map((hole) =>
      hole.map((pt) => {
        const [lon, lat] = localToGeo(pt, center);
        return { lat, lon };
      })
    ),
  }));

  const parcel: Parcel = {
    properties: buildMergedProperties(units, mergedLocalPolygons),
    center,
    polygons: mergedGeoPolygons,
    localPolygons: mergedLocalPolygons,
  };

  return {
    ok: true,
    parcel,
    mergedCount: units.length,
    parcelLabels: units.map((u) => u.label),
    toleranceMeters,
  };
}
