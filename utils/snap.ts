import type { LocalPoint, Parcel } from '../types/parcel';

/** Mıknatıs için parsel dış kenar bilgisi. */
export interface OuterEdgeInfo {
  index: number;
  label: string;
  start: LocalPoint;
  end: LocalPoint;
  mid: LocalPoint;
  lengthM: number;
}

/** Mıknatıs yapışma sonucu. */
export interface SnapResult {
  point: LocalPoint;
  kind: 'none' | 'vertex' | 'edge';
  edgeIndex?: number;
}

/** Sayıyı Türkçe ondalık virgülle metre metnine çevirir (ör. `6,5 m`). */
export function formatMeterTr(value: number): string {
  return Number.isInteger(value)
    ? `${value} m`
    : `${value.toFixed(1).replace('.', ',')} m`;
}

/** Açıyı işaretli tam derece olarak biçimlendirir (ör. `+2°`, `0°`, `-1°`). */
export function formatAngleTr(deg: number): string {
  const rounded = Math.round(deg);
  if (rounded > 0) return `+${rounded}°`;
  return `${rounded}°`;
}

/** Açıyı -180 ile +180 derece arasında tam sayıya normalleştirir. */
export function normalizeAngleOffset(deg: number): number {
  let wrapped = Math.round(deg) % 360;
  if (wrapped > 180) wrapped -= 360;
  if (wrapped <= -180) wrapped += 360;
  return wrapped === 0 ? 0 : wrapped;
}

/**
 * Ana parsel poligonunun dış kenarlarını (`K1`, `K2`, ...) uzunluk ve orta noktalarıyla listeler.
 */
export function getOuterEdges(parcel: Parcel, polygonIndex = 0): OuterEdgeInfo[] {
  const outer = parcel.localPolygons[polygonIndex]?.outer ?? [];
  const count = outer.length;
  const edges: OuterEdgeInfo[] = [];

  for (let i = 0; i < count; i++) {
    const start = outer[i];
    const end = outer[(i + 1) % count];
    const lengthM = Math.hypot(end.x - start.x, end.y - start.y);
    edges.push({
      index: i,
      label: `K${i + 1}`,
      start,
      end,
      mid: {
        x: (start.x + end.x) * 0.5,
        y: (start.y + end.y) * 0.5,
      },
      lengthM,
    });
  }

  return edges;
}

/** Noktanın `[a, b]` doğru parçası üzerindeki en yakın noktasını ve mesafesini bulur. */
function closestPointOnSegment(
  p: LocalPoint,
  a: LocalPoint,
  b: LocalPoint
): { point: LocalPoint; distance: number } {
  const abX = b.x - a.x;
  const abY = b.y - a.y;
  const lenSq = abX * abX + abY * abY;
  if (lenSq <= 1e-9) {
    return { point: { x: a.x, y: a.y }, distance: Math.hypot(p.x - a.x, p.y - a.y) };
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abX + (p.y - a.y) * abY) / lenSq));
  const closest = { x: a.x + t * abX, y: a.y + t * abY };
  return {
    point: closest,
    distance: Math.hypot(p.x - closest.x, p.y - closest.y),
  };
}

/**
 * Verilen nişangâh noktasını yakınındaki parsel köşesine veya kenarına yapıştırır.
 * Köşe yapışması her zaman kenar yapışmasına göre önceliklidir.
 */
export function snapToParcelGeometry(
  point: LocalPoint,
  parcel: Parcel,
  thresholdMeters = 3.5
): SnapResult {
  let bestVertex: LocalPoint | null = null;
  let bestVertexDist = thresholdMeters;

  for (const poly of parcel.localPolygons) {
    for (const ring of [poly.outer, ...poly.holes]) {
      for (const v of ring) {
        const d = Math.hypot(point.x - v.x, point.y - v.y);
        if (d <= bestVertexDist) {
          bestVertexDist = d;
          bestVertex = v;
        }
      }
    }
  }

  if (bestVertex) {
    return {
      point: { x: bestVertex.x, y: bestVertex.y },
      kind: 'vertex',
    };
  }

  let bestEdgePoint: LocalPoint | null = null;
  let bestEdgeDist = thresholdMeters;
  let bestEdgeIndex: number | undefined;

  parcel.localPolygons.forEach((poly, polyIdx) => {
    const outer = poly.outer;
    for (let i = 0; i < outer.length; i++) {
      const res = closestPointOnSegment(point, outer[i], outer[(i + 1) % outer.length]);
      if (res.distance <= bestEdgeDist) {
        bestEdgeDist = res.distance;
        bestEdgePoint = res.point;
        bestEdgeIndex = polyIdx === 0 ? i : undefined;
      }
    }
    for (const hole of poly.holes) {
      for (let i = 0; i < hole.length; i++) {
        const res = closestPointOnSegment(point, hole[i], hole[(i + 1) % hole.length]);
        if (res.distance <= bestEdgeDist) {
          bestEdgeDist = res.distance;
          bestEdgePoint = res.point;
          bestEdgeIndex = undefined;
        }
      }
    }
  });

  if (bestEdgePoint) {
    return {
      point: bestEdgePoint,
      kind: 'edge',
      edgeIndex: bestEdgeIndex,
    };
  }

  return { point, kind: 'none' };
}

/** Parsel alanını yerel metre poligonlarından hesaplar (m²). */
export function computeParcelAreaM2(parcel: Parcel): number {
  let total = 0;
  for (const poly of parcel.localPolygons) {
    let area = 0;
    for (let i = 0; i < poly.outer.length; i++) {
      const a = poly.outer[i];
      const b = poly.outer[(i + 1) % poly.outer.length];
      area += a.x * b.y - b.x * a.y;
    }
    let net = Math.abs(area * 0.5);
    for (const hole of poly.holes) {
      let hArea = 0;
      for (let i = 0; i < hole.length; i++) {
        const a = hole[i];
        const b = hole[(i + 1) % hole.length];
        hArea += a.x * b.y - b.x * a.y;
      }
      net -= Math.abs(hArea * 0.5);
    }
    total += Math.max(0, net);
  }
  return total;
}
