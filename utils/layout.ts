import type {
  EdgeSetbacks,
  GridOffset,
  LayoutResult,
  LayoutSettings,
  Obstacle,
  OffsetSearchOptions,
  PlantingLineSegment,
  RectangleObstacle,
  ReferenceLine,
  TreePoint,
} from '../types/layout';
import type { LocalPoint, LocalPolygon, LocalRing, Parcel } from '../types/parcel';
import { localToGeo } from './geojson';

const EPSILON = 1e-9;
const PARALLEL_SIN_EPSILON = 1e-6;
const DEG_TO_RAD = Math.PI / 180;
const MAX_DEFAULT_STEPS_PER_AXIS = 40;
const MIN_DEFAULT_STEPS_PER_AXIS = 12;

interface PreparedRectangle {
  type: 'rectangle';
  center: LocalPoint;
  halfWidth: number;
  halfHeight: number;
  rotationRad: number;
  cosNeg: number;
  sinNeg: number;
  corners: LocalRing;
  setback: number;
}

interface PreparedCircle {
  type: 'circle';
  center: LocalPoint;
  radius: number;
  setback: number;
}

interface PreparedPolygon {
  type: 'polygon';
  vertices: LocalRing;
  setback: number;
}

type PreparedObstacle = PreparedCircle | PreparedRectangle | PreparedPolygon;

interface GridBasis {
  /** 1. yaslanma hattının birim yön vektörü (sıra doğrultusu). */
  u: LocalPoint;
  /** 2. yaslanma hattının birim yön vektörü (`cross(u, v) > 0` olacak şekilde). */
  v: LocalPoint;
  /** `u`'ya dik birim normal vektörü (`dot(v, nRow) = sinTheta`). */
  nRow: LocalPoint;
  /** `v`'ye dik birim normal vektörü (`dot(u, nCol) = sinTheta`). */
  nCol: LocalPoint;
  /** İki doğrultu arasındaki açının sinüsü (`> 0`). */
  sinTheta: number;
  /** 1. yaslanma hattından alınan referans başlangıç noktası. */
  anchor: LocalPoint;
  /** Ardışık sıralar arasında `v` doğrultusundaki adım vektörü. */
  rowStepVec: LocalPoint;
  /** Aynı sıra üzerinde `u` doğrultusundaki adım vektörü. */
  treeStepVec: LocalPoint;
}

interface GridIndexBounds {
  minRow: number;
  maxRow: number;
  minCol: number;
  maxCol: number;
}

function dot(a: LocalPoint, b: LocalPoint): number {
  return a.x * b.x + a.y * b.y;
}

function cross(a: LocalPoint, b: LocalPoint): number {
  return a.x * b.y - a.y * b.x;
}

function subtract(a: LocalPoint, b: LocalPoint): LocalPoint {
  return { x: a.x - b.x, y: a.y - b.y };
}

function add(a: LocalPoint, b: LocalPoint): LocalPoint {
  return { x: a.x + b.x, y: a.y + b.y };
}

function scale(v: LocalPoint, factor: number): LocalPoint {
  return { x: v.x * factor, y: v.y * factor };
}

function rotateVector(v: LocalPoint, angleRad: number): LocalPoint {
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  return {
    x: v.x * cosA - v.y * sinA,
    y: v.x * sinA + v.y * cosA,
  };
}

function normalize(v: LocalPoint, label: string): LocalPoint {
  const length = Math.hypot(v.x, v.y);
  if (length <= EPSILON) {
    throw new Error(`${label} sıfır uzunluklu olamaz.`);
  }
  return { x: v.x / length, y: v.y / length };
}

function isFiniteNonNegative(value: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isFinitePositive(value: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Pozitif kalan üreten modulo (`-1 % 2 === 1`). */
function positiveMod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

/** Sondaki kapanış tekrarı varsa kaldırır. */
function cleanRing(ring: LocalRing): LocalRing {
  if (ring.length > 1) {
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= EPSILON) {
      return ring.slice(0, -1);
    }
  }
  return ring;
}

/** Noktanın `[a, b]` doğru parçasına olan en kısa Öklid uzaklığını hesaplar. */
function distancePointToSegment(p: LocalPoint, a: LocalPoint, b: LocalPoint): number {
  const abX = b.x - a.x;
  const abY = b.y - a.y;
  const lenSq = abX * abX + abY * abY;

  if (lenSq <= EPSILON * EPSILON) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }

  // İzdüşüm parametresi [0, 1] aralığına sıkıştırılır.
  const tRaw = ((p.x - a.x) * abX + (p.y - a.y) * abY) / lenSq;
  const t = Math.max(0, Math.min(1, tRaw));
  const closestX = a.x + t * abX;
  const closestY = a.y + t * abY;

  return Math.hypot(p.x - closestX, p.y - closestY);
}

/**
 * Işın atma (ray-casting) yöntemiyle noktanın poligon halkası içinde olup olmadığını kontrol eder.
 */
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

function getEdgeMargin(setbacks: EdgeSetbacks, edgeIndex: number): number {
  const override = setbacks.byEdge?.[edgeIndex];
  return override !== undefined ? override : setbacks.defaultMargin;
}

function validateSetbacks(setbacks: EdgeSetbacks): void {
  if (!isFiniteNonNegative(setbacks.defaultMargin)) {
    throw new Error('Varsayılan çekme payı sıfır veya pozitif sonlu bir sayı olmalıdır.');
  }

  if (setbacks.byEdge) {
    for (const [edgeKey, margin] of Object.entries(setbacks.byEdge)) {
      if (!isFiniteNonNegative(margin)) {
        throw new Error(
          `${edgeKey}. kenar için çekme payı sıfır veya pozitif sonlu bir sayı olmalıdır.`
        );
      }
    }
  }
}

function getRectangleCorners(obstacle: RectangleObstacle): {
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

  const corners = localCorners.map((corner) => add(center, rotateVector(corner, rotationRad)));

  return { center, halfWidth, halfHeight, rotationRad, corners };
}

function prepareObstacles(obstacles: Obstacle[] = []): PreparedObstacle[] {
  return obstacles.map((obstacle, index) => {
    const label = obstacle.label ?? `${index + 1}. engel`;

    if (!isFiniteNonNegative(obstacle.setback)) {
      throw new Error(`${label} için çekme payı sıfır veya pozitif sonlu bir sayı olmalıdır.`);
    }

    if (obstacle.type === 'circle') {
      if (!isFiniteNonNegative(obstacle.radius)) {
        throw new Error(`${label} yarıçapı sıfır veya pozitif sonlu bir sayı olmalıdır.`);
      }
      return {
        type: 'circle',
        center: obstacle.center,
        radius: obstacle.radius,
        setback: obstacle.setback,
      };
    }

    if (obstacle.type === 'rectangle') {
      const { center, halfWidth, halfHeight, rotationRad, corners } =
        getRectangleCorners(obstacle);
      return {
        type: 'rectangle',
        center,
        halfWidth,
        halfHeight,
        rotationRad,
        cosNeg: Math.cos(-rotationRad),
        sinNeg: Math.sin(-rotationRad),
        corners,
        setback: obstacle.setback,
      };
    }

    const cleaned = cleanRing(obstacle.vertices);
    if (cleaned.length < 3) {
      throw new Error(`${label} en az 3 farklı köşe noktası içermelidir.`);
    }

    return {
      type: 'polygon',
      vertices: cleaned,
      setback: obstacle.setback,
    };
  });
}

function isPointBlockedByObstacle(point: LocalPoint, obstacle: PreparedObstacle): boolean {
  if (obstacle.type === 'circle') {
    const distance = Math.hypot(point.x - obstacle.center.x, point.y - obstacle.center.y);
    return distance < obstacle.radius + obstacle.setback - EPSILON;
  }

  if (obstacle.type === 'rectangle') {
    // Noktayı dikdörtgenin döndürülmemiş yerel koordinatlarına çevirerek kesin mesafe hesaplanır.
    const dx = point.x - obstacle.center.x;
    const dy = point.y - obstacle.center.y;
    const localX = dx * obstacle.cosNeg - dy * obstacle.sinNeg;
    const localY = dx * obstacle.sinNeg + dy * obstacle.cosNeg;

    const outsideX = Math.max(Math.abs(localX) - obstacle.halfWidth, 0);
    const outsideY = Math.max(Math.abs(localY) - obstacle.halfHeight, 0);

    // Dikdörtgenin içi (outsideX === 0 && outsideY === 0) veya çekme payı yarıçaplı çevresi yasaklıdır.
    if (outsideX <= EPSILON && outsideY <= EPSILON) {
      return true;
    }

    return Math.hypot(outsideX, outsideY) < obstacle.setback - EPSILON;
  }

  // Çok köşeli engel: içi ve her kenarına kendi çekme payından daha yakın olan bölge yasaklıdır.
  if (isPointInRing(point, obstacle.vertices)) {
    return true;
  }

  for (let i = 0; i < obstacle.vertices.length; i++) {
    const a = obstacle.vertices[i];
    const b = obstacle.vertices[(i + 1) % obstacle.vertices.length];
    if (distancePointToSegment(point, a, b) < obstacle.setback - EPSILON) {
      return true;
    }
  }

  return false;
}

function isPointInsideValidPolygon(
  point: LocalPoint,
  polygon: LocalPolygon,
  setbacks: EdgeSetbacks
): boolean {
  if (!isPointInRing(point, polygon.outer)) {
    return false;
  }

  // Her dış sınır kenarına, o kenara tanımlı çekme payı kadar mesafe bırakılmalıdır.
  for (let i = 0; i < polygon.outer.length; i++) {
    const a = polygon.outer[i];
    const b = polygon.outer[(i + 1) % polygon.outer.length];
    const margin = getEdgeMargin(setbacks, i);
    if (distancePointToSegment(point, a, b) < margin - EPSILON) {
      return false;
    }
  }

  // İç boşluk (delik) halkalarının dışında ve delik kenarlarından varsayılan çekme payı kadar uzakta olmalıdır.
  for (const hole of polygon.holes) {
    if (isPointInRing(point, hole)) {
      return false;
    }

    for (let i = 0; i < hole.length; i++) {
      const a = hole[i];
      const b = hole[(i + 1) % hole.length];
      if (distancePointToSegment(point, a, b) < setbacks.defaultMargin - EPSILON) {
        return false;
      }
    }
  }

  return true;
}

function isPointValidPrepared(
  point: LocalPoint,
  polygons: LocalPolygon[],
  setbacks: EdgeSetbacks,
  obstacles: PreparedObstacle[]
): boolean {
  const insideAnyPolygon = polygons.some((polygon) =>
    isPointInsideValidPolygon(point, polygon, setbacks)
  );
  if (!insideAnyPolygon) {
    return false;
  }

  for (const obstacle of obstacles) {
    if (isPointBlockedByObstacle(point, obstacle)) {
      return false;
    }
  }

  return true;
}

/**
 * Verilen yerel noktanın geçerli dikim alanı içinde olup olmadığını kontrol eder.
 * Koşullar: dış sınır içinde, GeoJSON iç boşluklarının (deliklerinin) dışında,
 * her parsel kenarına kenar çekme payından uzak ve her engelin çekme paylı alanının dışında.
 */
export function isPointValid(
  point: LocalPoint,
  parcel: Parcel,
  setbacks: EdgeSetbacks,
  obstacles: Obstacle[] = []
): boolean {
  if (parcel.localPolygons.length === 0) {
    return false;
  }

  validateSetbacks(setbacks);
  const preparedObstacles = prepareObstacles(obstacles);
  return isPointValidPrepared(point, parcel.localPolygons, setbacks, preparedObstacles);
}

/** Yaslanma hattından birim doğrultu vektörü ve referans noktasını çıkarır. */
function resolveReferenceLine(
  parcel: Parcel,
  line: ReferenceLine,
  label: string
): { anchor: LocalPoint; direction: LocalPoint } {
  let start: LocalPoint;
  let end: LocalPoint;

  if (line.type === 'edge') {
    const polygonIndex = line.polygonIndex ?? 0;
    const polygon = parcel.localPolygons[polygonIndex];
    if (!polygon) {
      throw new Error(`${label} için geçersiz poligon indeksi: ${polygonIndex}.`);
    }

    const edgeCount = polygon.outer.length;
    if (!Number.isInteger(line.edgeIndex) || line.edgeIndex < 0 || line.edgeIndex >= edgeCount) {
      throw new Error(
        `${label} için geçersiz kenar indeksi: ${line.edgeIndex}. Beklenen aralık: 0-${edgeCount - 1}.`
      );
    }

    start = polygon.outer[line.edgeIndex];
    end = polygon.outer[(line.edgeIndex + 1) % edgeCount];
  } else {
    start = line.start;
    end = line.end;
  }

  const baseDir = normalize(subtract(end, start), label);
  const angleOffsetDeg = line.angleOffsetDeg ?? 0;
  if (!Number.isFinite(angleOffsetDeg)) {
    throw new Error(`${label} açı ince ayar ofseti sonlu bir sayı olmalıdır.`);
  }

  const direction =
    angleOffsetDeg !== 0
      ? normalize(rotateVector(baseDir, angleOffsetDeg * DEG_TO_RAD), label)
      : baseDir;

  return { anchor: start, direction };
}

/**
 * İki yaslanma hattının yön vektörlerinden eğik/dik ızgara bazını kurar.
 * Ardışık sıralar arası dik mesafe tam `rowSpacing`, aynı sıra üzerindeki ağaç aralığı tam `treeSpacing` olur.
 */
function buildGridBasis(
  parcel: Parcel,
  primaryLine: ReferenceLine,
  secondaryLine: ReferenceLine,
  rowSpacing: number,
  treeSpacing: number
): GridBasis {
  const primary = resolveReferenceLine(parcel, primaryLine, '1. yaslanma hattı');
  const secondary = resolveReferenceLine(parcel, secondaryLine, '2. yaslanma hattı');

  const u = primary.direction;
  let v = secondary.direction;
  let sinTheta = cross(u, v);

  if (Math.abs(sinTheta) < PARALLEL_SIN_EPSILON) {
    throw new Error(
      '1. ve 2. yaslanma hatları birbirine paralel olamaz. Kesişim oluşması için farklı doğrultular seçin.'
    );
  }

  // Sağ el yönelimini (cross(u, v) > 0) koruyarak indeks işaretlerini tutarlı tutarız.
  if (sinTheta < 0) {
    v = scale(v, -1);
    sinTheta = -sinTheta;
  }

  const nRow: LocalPoint = { x: -u.y, y: u.x };
  const nCol: LocalPoint = { x: v.y, y: -v.x };

  return {
    u,
    v,
    nRow,
    nCol,
    sinTheta,
    anchor: primary.anchor,
    rowStepVec: scale(v, rowSpacing / sinTheta),
    treeStepVec: scale(u, treeSpacing),
  };
}

function validateSpacingAndPolygons(
  parcel: Parcel,
  rowSpacing: number,
  treeSpacing: number,
  setbacks: EdgeSetbacks
): void {
  if (parcel.localPolygons.length === 0) {
    throw new Error('Parsel içinde geçerli bir poligon bulunamadı.');
  }

  if (!isFinitePositive(rowSpacing)) {
    throw new Error('Sıra arası mesafe sıfırdan büyük sonlu bir sayı olmalıdır.');
  }

  if (!isFinitePositive(treeSpacing)) {
    throw new Error('Sıra üzeri mesafe sıfırdan büyük sonlu bir sayı olmalıdır.');
  }

  validateSetbacks(setbacks);
}

function validateOffset(offset: GridOffset): void {
  if (!Number.isFinite(offset.rowOffset) || !Number.isFinite(offset.treeOffset)) {
    throw new Error('Kaydırma ofset değerleri sonlu sayılar olmalıdır.');
  }
}

/**
 * Verilen ofset için parsel dış köşelerinin ızgara indeks aralığını hesaplar.
 * Tüm poligon köşeleri tarandığından MultiPolygon dahil hiçbir kesişim aralığın dışında kalmaz.
 */
function computeIndexBounds(
  polygons: LocalPolygon[],
  basis: GridBasis,
  origin: LocalPoint,
  rowSpacing: number,
  treeSpacing: number
): GridIndexBounds {
  let minR = Infinity;
  let maxR = -Infinity;
  let minC = Infinity;
  let maxC = -Infinity;

  const colDenom = treeSpacing * basis.sinTheta;

  for (const polygon of polygons) {
    for (const vertex of polygon.outer) {
      const dp = subtract(vertex, origin);
      const r = dot(dp, basis.nRow) / rowSpacing;
      const c = dot(dp, basis.nCol) / colDenom;

      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      if (c < minC) minC = c;
      if (c > maxC) maxC = c;
    }
  }

  return {
    minRow: Math.floor(minR) - 1,
    maxRow: Math.ceil(maxR) + 1,
    minCol: Math.floor(minC) - 2,
    maxCol: Math.ceil(maxC) + 2,
  };
}

/** Ofset uygulanmış ızgara başlangıç noktasını hesaplar. */
function computeOrigin(basis: GridBasis, offset: GridOffset): LocalPoint {
  const rowShift = scale(basis.v, offset.rowOffset / basis.sinTheta);
  const treeShift = scale(basis.u, offset.treeOffset);
  return add(basis.anchor, add(rowShift, treeShift));
}

function countValidTreesForOffset(
  polygons: LocalPolygon[],
  basis: GridBasis,
  settings: {
    pattern: LayoutSettings['pattern'];
    rowSpacing: number;
    treeSpacing: number;
    setbacks: EdgeSetbacks;
  },
  obstacles: PreparedObstacle[],
  offset: GridOffset
): number {
  const origin = computeOrigin(basis, offset);
  const bounds = computeIndexBounds(polygons, basis, origin, settings.rowSpacing, settings.treeSpacing);
  const isTriangular = settings.pattern === 'triangular';
  const halfTreeShift = scale(basis.u, settings.treeSpacing * 0.5);

  let count = 0;

  for (let row = bounds.minRow; row <= bounds.maxRow; row++) {
    const rowBase = add(origin, scale(basis.rowStepVec, row));
    const staggerShift = isTriangular && positiveMod(row, 2) === 1 ? halfTreeShift : null;

    for (let col = bounds.minCol; col <= bounds.maxCol; col++) {
      let point = add(rowBase, scale(basis.treeStepVec, col));
      if (staggerShift) {
        point = add(point, staggerShift);
      }

      if (isPointValidPrepared(point, polygons, settings.setbacks, obstacles)) {
        count++;
      }
    }
  }

  return count;
}

/** `P0 + t * dir` doğrusunun `linePoint + s * lineDir` doğrusu ile kesişim parametresi `t`'yi ekler. */
function pushLineIntersectionT(
  target: number[],
  p0: LocalPoint,
  dir: LocalPoint,
  linePoint: LocalPoint,
  lineDir: LocalPoint
): void {
  const denom = cross(dir, lineDir);
  if (Math.abs(denom) <= EPSILON) {
    return;
  }

  const t = cross(subtract(linePoint, p0), lineDir) / denom;
  if (Number.isFinite(t)) {
    target.push(t);
  }
}

/** `P0 + t * dir` doğrusunun bir çemberle kesişim `t` değerlerini ekler. */
function pushCircleIntersectionTs(
  target: number[],
  p0: LocalPoint,
  dir: LocalPoint,
  center: LocalPoint,
  radius: number
): void {
  if (radius <= EPSILON) {
    return;
  }

  const oc = subtract(p0, center);
  const b = dot(oc, dir);
  const c = dot(oc, oc) - radius * radius;
  const discriminant = b * b - c;

  if (discriminant < 0) {
    return;
  }

  const sqrtD = Math.sqrt(discriminant);
  target.push(-b - sqrtD);
  if (sqrtD > EPSILON) {
    target.push(-b + sqrtD);
  }
}

/**
 * Bir doğrunun poligon kenarı, paralel çekme payı doğruları ve köşe yarıçap çemberleriyle
 * kesişim parametrelerini toplar; böylece konkav köşeler ve yuvarlatılmış çekme payları tam kırpılır.
 */
function pushRingBoundaryTs(
  target: number[],
  p0: LocalPoint,
  dir: LocalPoint,
  ring: LocalRing,
  getMargin: (edgeIndex: number) => number
): void {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const edgeVec = subtract(b, a);
    const edgeLen = Math.hypot(edgeVec.x, edgeVec.y);
    if (edgeLen <= EPSILON) {
      continue;
    }

    const edgeDir = { x: edgeVec.x / edgeLen, y: edgeVec.y / edgeLen };
    const normal = { x: -edgeDir.y, y: edgeDir.x };
    const margin = getMargin(i);

    pushLineIntersectionT(target, p0, dir, a, edgeDir);

    if (margin > EPSILON) {
      pushLineIntersectionT(target, p0, dir, add(a, scale(normal, margin)), edgeDir);
      pushLineIntersectionT(target, p0, dir, add(a, scale(normal, -margin)), edgeDir);
      pushCircleIntersectionTs(target, p0, dir, a, margin);
    }
  }
}

function pushObstacleBoundaryTs(
  target: number[],
  p0: LocalPoint,
  dir: LocalPoint,
  obstacle: PreparedObstacle
): void {
  if (obstacle.type === 'circle') {
    pushCircleIntersectionTs(target, p0, dir, obstacle.center, obstacle.radius + obstacle.setback);
    return;
  }

  const ring = obstacle.type === 'rectangle' ? obstacle.corners : obstacle.vertices;
  pushRingBoundaryTs(target, p0, dir, ring, () => obstacle.setback);
}

/**
 * Tek bir sonsuz doğruyu geçerli dikim alanına kırparak içte kalan doğru parçalarını döndürür.
 * Her aday kırpma aralığının orta noktası `isPointValidPrepared` ile doğrulanır.
 */
function clipLineToValidArea(
  p0: LocalPoint,
  dir: LocalPoint,
  polygons: LocalPolygon[],
  setbacks: EdgeSetbacks,
  obstacles: PreparedObstacle[],
  axis: PlantingLineSegment['axis'],
  index: number
): PlantingLineSegment[] {
  let minT = Infinity;
  let maxT = -Infinity;

  for (const polygon of polygons) {
    for (const vertex of polygon.outer) {
      const t = dot(subtract(vertex, p0), dir);
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
    }
  }

  if (!Number.isFinite(minT) || !Number.isFinite(maxT) || maxT - minT <= EPSILON) {
    return [];
  }

  const candidateTs: number[] = [minT - 1, maxT + 1];

  for (const polygon of polygons) {
    pushRingBoundaryTs(candidateTs, p0, dir, polygon.outer, (edgeIdx) =>
      getEdgeMargin(setbacks, edgeIdx)
    );
    for (const hole of polygon.holes) {
      pushRingBoundaryTs(candidateTs, p0, dir, hole, () => setbacks.defaultMargin);
    }
  }

  for (const obstacle of obstacles) {
    pushObstacleBoundaryTs(candidateTs, p0, dir, obstacle);
  }

  const rangeMin = minT - 1;
  const rangeMax = maxT + 1;
  const filtered = candidateTs
    .filter((t) => t >= rangeMin - EPSILON && t <= rangeMax + EPSILON)
    .sort((a, b) => a - b);

  // Çok yakın aday parametreleri tekilleştirilir.
  const uniqueTs: number[] = [];
  for (const t of filtered) {
    if (uniqueTs.length === 0 || t - uniqueTs[uniqueTs.length - 1] > EPSILON) {
      uniqueTs.push(t);
    }
  }

  const segments: PlantingLineSegment[] = [];
  let activeStart: number | null = null;
  let activeEnd: number | null = null;

  for (let i = 0; i < uniqueTs.length - 1; i++) {
    const tStart = uniqueTs[i];
    const tEnd = uniqueTs[i + 1];
    const midPoint = add(p0, scale(dir, (tStart + tEnd) * 0.5));

    if (isPointValidPrepared(midPoint, polygons, setbacks, obstacles)) {
      if (activeStart === null) {
        activeStart = tStart;
      }
      activeEnd = tEnd;
    } else if (activeStart !== null && activeEnd !== null) {
      if (activeEnd - activeStart > EPSILON) {
        segments.push({
          axis,
          index,
          start: add(p0, scale(dir, activeStart)),
          end: add(p0, scale(dir, activeEnd)),
        });
      }
      activeStart = null;
      activeEnd = null;
    }
  }

  if (activeStart !== null && activeEnd !== null && activeEnd - activeStart > EPSILON) {
    segments.push({
      axis,
      index,
      start: add(p0, scale(dir, activeStart)),
      end: add(p0, scale(dir, activeEnd)),
    });
  }

  return segments;
}

/**
 * Verilen parsel ve dikim ayarlarına göre kırpılmış dikim hatlarını ve
 * geçerli dikim alanı içinde kalan ağaç konumlarını hesaplar.
 */
export function calculateLayout(parcel: Parcel, settings: LayoutSettings): LayoutResult {
  validateSpacingAndPolygons(parcel, settings.rowSpacing, settings.treeSpacing, settings.setbacks);
  validateOffset(settings.offset);

  const obstacles = prepareObstacles(settings.obstacles);
  const basis = buildGridBasis(
    parcel,
    settings.primaryLine,
    settings.secondaryLine,
    settings.rowSpacing,
    settings.treeSpacing
  );
  const origin = computeOrigin(basis, settings.offset);
  const bounds = computeIndexBounds(
    parcel.localPolygons,
    basis,
    origin,
    settings.rowSpacing,
    settings.treeSpacing
  );
  const isTriangular = settings.pattern === 'triangular';

  // 1. hat ailesi: primary (sıra doğrultusu, u yönünde).
  const lines: PlantingLineSegment[] = [];
  for (let row = bounds.minRow; row <= bounds.maxRow; row++) {
    const linePoint = add(origin, scale(basis.rowStepVec, row));
    lines.push(
      ...clipLineToValidArea(
        linePoint,
        basis.u,
        parcel.localPolygons,
        settings.setbacks,
        obstacles,
        'primary',
        row
      )
    );
  }

  // 2. hat ailesi: secondary (v yönünde). Üçgen düzende yarım sıra üzeri kaydırılmış sıraların
  // ağaçları da kesişim üzerinde kalsın diye yarım adım aralıklı hatlar üretilir.
  const secondaryMinIndex = isTriangular ? bounds.minCol * 2 : bounds.minCol;
  const secondaryMaxIndex = isTriangular ? bounds.maxCol * 2 + 1 : bounds.maxCol;
  const secondaryStepVec = isTriangular ? scale(basis.treeStepVec, 0.5) : basis.treeStepVec;

  for (let secIndex = secondaryMinIndex; secIndex <= secondaryMaxIndex; secIndex++) {
    const linePoint = add(origin, scale(secondaryStepVec, secIndex));
    lines.push(
      ...clipLineToValidArea(
        linePoint,
        basis.v,
        parcel.localPolygons,
        settings.setbacks,
        obstacles,
        'secondary',
        secIndex
      )
    );
  }

  // Kesişim noktalarından yalnızca geçerli dikim alanı içinde kalanları ağaç olarak seç.
  const trees: TreePoint[] = [];
  const halfTreeShift = scale(basis.u, settings.treeSpacing * 0.5);

  for (let row = bounds.minRow; row <= bounds.maxRow; row++) {
    const rowBase = add(origin, scale(basis.rowStepVec, row));
    const staggerShift = isTriangular && positiveMod(row, 2) === 1 ? halfTreeShift : null;

    for (let col = bounds.minCol; col <= bounds.maxCol; col++) {
      let point = add(rowBase, scale(basis.treeStepVec, col));
      if (staggerShift) {
        point = add(point, staggerShift);
      }

      if (!isPointValidPrepared(point, parcel.localPolygons, settings.setbacks, obstacles)) {
        continue;
      }

      const coord = localToGeo(point, parcel.center);
      trees.push({
        x: point.x,
        y: point.y,
        lon: coord[0],
        lat: coord[1],
        coord,
        rowIndex: row,
        colIndex: col,
      });
    }
  }

  return {
    lines,
    trees,
    totalTrees: trees.length,
    offset: {
      rowOffset: settings.offset.rowOffset,
      treeOffset: settings.offset.treeOffset,
    },
  };
}

function resolveSearchStepCount(period: number, options?: OffsetSearchOptions): number {
  if (options?.stepsPerAxis !== undefined) {
    if (!Number.isFinite(options.stepsPerAxis) || options.stepsPerAxis < 1) {
      throw new Error('stepsPerAxis 1 veya daha büyük sonlu bir sayı olmalıdır.');
    }
    return Math.max(1, Math.round(options.stepsPerAxis));
  }

  if (options?.stepMeters !== undefined) {
    if (!isFinitePositive(options.stepMeters)) {
      throw new Error('stepMeters sıfırdan büyük sonlu bir sayı olmalıdır.');
    }
    return Math.max(1, Math.ceil(period / options.stepMeters));
  }

  // Varsayılan adımda ~0.5 m hassasiyet hedeflenir, büyük/küçük aralıklarda güvenli aralıkta tutulur.
  const estimated = Math.ceil(period / 0.5);
  return Math.max(MIN_DEFAULT_STEPS_PER_AXIS, Math.min(MAX_DEFAULT_STEPS_PER_AXIS, estimated));
}

/**
 * Doğrultuları sabit tutup bir sıra arası x bir sıra üzeri periyodu içinde ızgarayı küçük adımlarla tarar
 * ve en fazla ağaç sığdıran kaydırma ofsetini döndürür.
 */
export function findBestOffset(
  parcel: Parcel,
  settings: Omit<LayoutSettings, 'offset'> & { offset?: GridOffset },
  options?: OffsetSearchOptions
): GridOffset {
  validateSpacingAndPolygons(parcel, settings.rowSpacing, settings.treeSpacing, settings.setbacks);

  const obstacles = prepareObstacles(settings.obstacles);
  const basis = buildGridBasis(
    parcel,
    settings.primaryLine,
    settings.secondaryLine,
    settings.rowSpacing,
    settings.treeSpacing
  );

  const rowSteps = resolveSearchStepCount(settings.rowSpacing, options);
  const treeSteps = resolveSearchStepCount(settings.treeSpacing, options);

  let bestCount = -1;
  let bestOffset: GridOffset = { rowOffset: 0, treeOffset: 0 };

  for (let rowStep = 0; rowStep < rowSteps; rowStep++) {
    const rowOffset = (rowStep / rowSteps) * settings.rowSpacing;

    for (let treeStep = 0; treeStep < treeSteps; treeStep++) {
      const treeOffset = (treeStep / treeSteps) * settings.treeSpacing;
      const candidate: GridOffset = { rowOffset, treeOffset };

      const count = countValidTreesForOffset(
        parcel.localPolygons,
        basis,
        settings,
        obstacles,
        candidate
      );

      if (count > bestCount) {
        bestCount = count;
        bestOffset = candidate;
      }
    }
  }

  return bestOffset;
}
