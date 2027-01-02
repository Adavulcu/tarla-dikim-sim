import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, {
  Circle,
  G,
  Line,
  Path,
  Polygon as SvgPolygon,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import {
  resolveCanvasPalette,
  type AppearanceSettings,
} from '../types/appearance';
import type {
  EdgeSetbacks,
  LayoutResult,
  LayoutSettings,
  Obstacle,
  RectangleObstacle,
  ReferenceLine,
} from '../types/layout';
import type { LocalPoint, LocalRing, Parcel } from '../types/parcel';

const EPSILON = 1e-9;
const DEG_TO_RAD = Math.PI / 180;
const MIN_ZOOM = 0.65;
const MAX_ZOOM = 8;
const ZOOM_BUTTON_FACTOR = 1.4;
const VIEW_PADDING_PX = 28;
const ROW_LABEL_MIN_ZOOM = 1.35;

interface Bounds2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface ViewState {
  centerX: number;
  centerY: number;
  zoom: number;
}

interface RowLabelPoint {
  key: string;
  label: string;
  x: number;
  y: number;
}

export interface ParcelCanvasProps {
  parcel: Parcel;
  settings: LayoutSettings;
  layout: LayoutResult;
  appearance: AppearanceSettings;
  /** İsteğe bağlı sabit orta nişangâh (+) katmanı (nokta seçimi için). */
  showCrosshair?: boolean;
  /** Harita kaydırıldığında merkez yerel metre koordinatını bildirir. */
  onCenterChange?: (point: LocalPoint) => void;
  /** Üst parsel/düzen değiştiğinde otomatik "Tümünü Gör" yapmak için anahtar. */
  fitKey?: string;
  /** Vurgulanacak parsel dış kenar indeksi (0 tabanlı). */
  highlightedEdgeIndex?: number | null;
  /** Parsel dış kenar etiketlerini (K1, K2...) göster. */
  showEdgeLabels?: boolean;
  /** Mıknatıs yapışma hedef noktası (varsa tuvalde halka ile gösterilir). */
  snappedPoint?: LocalPoint | null;
  /** Çizim sırasındaki geçici noktalar (engel veya serbest hat önizlemesi). */
  draftPoints?: LocalPoint[];
  /** Geçici çizim önizleme şekli. */
  draftShape?: 'line' | 'polygon' | 'circle' | 'rectangle' | null;
  /** Canlı önizlemede ikinci nokta olarak kullanılacak hedef nokta (genelde nişangâh). */
  draftCursorPoint?: LocalPoint | null;
  /** Listedeki seçili engeli vurgulamak için kimlik. */
  highlightedObstacleId?: string | null;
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

function rotateVector(v: LocalPoint, angleRad: number): LocalPoint {
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  return {
    x: v.x * cosA - v.y * sinA,
    y: v.x * sinA + v.y * cosA,
  };
}

function getEdgeMargin(setbacks: EdgeSetbacks, edgeIndex: number): number {
  const override = setbacks.byEdge?.[edgeIndex];
  return override !== undefined ? override : setbacks.defaultMargin;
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

  const corners = localCorners.map((c) => {
    const r = rotateVector(c, rotationRad);
    return { x: center.x + r.x, y: center.y + r.y };
  });

  return { center, halfWidth, halfHeight, rotationRad, corners };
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

  for (const obs of obstacles) {
    const pad = Math.max(0, obs.setback);
    if (obs.type === 'circle') {
      const r = Math.max(0, obs.radius) + pad;
      include({ x: obs.center.x - r, y: obs.center.y - r });
      include({ x: obs.center.x + r, y: obs.center.y + r });
    } else if (obs.type === 'rectangle') {
      const { corners } = getRectangleCorners(obs);
      for (const pt of corners) {
        include({ x: pt.x - pad, y: pt.y - pad });
        include({ x: pt.x + pad, y: pt.y + pad });
      }
    } else {
      for (const pt of obs.vertices) {
        include({ x: pt.x - pad, y: pt.y - pad });
        include({ x: pt.x + pad, y: pt.y + pad });
      }
    }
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

/** Yerel (y kuzey+) halkasını SVG (y aşağı+) path komutuna çevirir. */
function ringToSvgPath(ring: LocalRing): string {
  if (ring.length === 0) return '';
  return (
    ring
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(2)},${(-pt.y).toFixed(2)}`)
      .join(' ') + ' Z'
  );
}

/** Poligon halkasına kenar bazlı çekme payı uygulayarak içe (delikte dışa) kaydırılmış halka üretir. */
function buildOffsetRing(
  ring: LocalRing,
  getMargin: (edgeIndex: number) => number,
  isHole: boolean
): LocalRing | null {
  const n = ring.length;
  if (n < 3) return null;

  const area = signedRingArea(ring);
  if (Math.abs(area) <= EPSILON) return null;
  const isCCW = area > 0;
  const normalSign = (isCCW ? 1 : -1) * (isHole ? -1 : 1);

  interface OffsetEdge {
    a: LocalPoint;
    b: LocalPoint;
    dir: LocalPoint;
  }

  const edges: OffsetEdge[] = [];
  let maxMargin = 0;

  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len <= EPSILON) continue;

    const dir: LocalPoint = { x: dx / len, y: dy / len };
    const normal: LocalPoint = { x: -dir.y * normalSign, y: dir.x * normalSign };
    const margin = Math.max(0, getMargin(i));
    if (margin > maxMargin) maxMargin = margin;

    edges.push({
      a: { x: a.x + normal.x * margin, y: a.y + normal.y * margin },
      b: { x: b.x + normal.x * margin, y: b.y + normal.y * margin },
      dir,
    });
  }

  if (edges.length < 3 || maxMargin <= EPSILON) return null;

  const miterLimit = Math.max(maxMargin * 4, 5);
  const result: LocalRing = [];

  for (let i = 0; i < edges.length; i++) {
    const prev = edges[(i - 1 + edges.length) % edges.length];
    const curr = edges[i];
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
    const hit: LocalPoint = {
      x: prev.a.x + prev.dir.x * t,
      y: prev.a.y + prev.dir.y * t,
    };

    if (Math.hypot(hit.x - fallback.x, hit.y - fallback.y) > miterLimit) {
      result.push(fallback);
    } else {
      result.push(hit);
    }
  }

  const offsetArea = signedRingArea(result);
  if (!isHole && (offsetArea * area <= 0 || Math.abs(offsetArea) <= EPSILON)) {
    return null;
  }

  return result;
}

/** Yaslanma hattını parsel sınır kutusu dışına kadar uzatır. */
function resolveReferenceSegment(
  parcel: Parcel,
  line: ReferenceLine,
  bounds: Bounds2D
): { start: LocalPoint; end: LocalPoint } | null {
  let rawStart: LocalPoint;
  let rawEnd: LocalPoint;

  if (line.type === 'edge') {
    const polygon = parcel.localPolygons[line.polygonIndex ?? 0];
    if (!polygon) return null;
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
  if (len <= EPSILON) return null;

  let dir: LocalPoint = { x: dx / len, y: dy / len };
  const angleOffsetDeg = line.angleOffsetDeg ?? 0;
  if (Number.isFinite(angleOffsetDeg) && angleOffsetDeg !== 0) {
    dir = rotateVector(dir, angleOffsetDeg * DEG_TO_RAD);
  }

  const diag = Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
  const pad = Math.max(diag * 0.08, 4);
  const centerProj =
    ((bounds.minX + bounds.maxX) * 0.5 - rawStart.x) * dir.x +
    ((bounds.minY + bounds.maxY) * 0.5 - rawStart.y) * dir.y;
  const halfSpan = diag * 0.5 + pad;

  let lo = Math.min(0, centerProj - halfSpan);
  let hi = Math.max(len, centerProj + halfSpan);

  const clipMinX = bounds.minX - pad;
  const clipMaxX = bounds.maxX + pad;
  const clipMinY = bounds.minY - pad;
  const clipMaxY = bounds.maxY + pad;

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

/** 1. yaslanma hattının birim yön vektörünü döndürür (S1, S2... etiket hizası için). */
function getPrimaryDirection(parcel: Parcel, line: ReferenceLine): LocalPoint {
  let rawStart: LocalPoint;
  let rawEnd: LocalPoint;

  if (line.type === 'edge') {
    const polygon = parcel.localPolygons[line.polygonIndex ?? 0];
    if (!polygon || polygon.outer.length === 0) return { x: 1, y: 0 };
    const count = polygon.outer.length;
    const idx = ((line.edgeIndex % count) + count) % count;
    rawStart = polygon.outer[idx];
    rawEnd = polygon.outer[(idx + 1) % count];
  } else {
    rawStart = line.start;
    rawEnd = line.end;
  }

  const dx = rawEnd.x - rawStart.x;
  const dy = rawEnd.y - rawStart.y;
  const len = Math.hypot(dx, dy);
  if (len <= EPSILON) return { x: 1, y: 0 };

  let dir: LocalPoint = { x: dx / len, y: dy / len };
  const angleOffsetDeg = line.angleOffsetDeg ?? 0;
  if (Number.isFinite(angleOffsetDeg) && angleOffsetDeg !== 0) {
    dir = rotateVector(dir, angleOffsetDeg * DEG_TO_RAD);
  }
  return dir;
}

function getObstacleCenter(obstacle: Obstacle): LocalPoint {
  if (obstacle.type === 'circle') return obstacle.center;
  if (obstacle.type === 'rectangle') {
    return {
      x: (obstacle.cornerA.x + obstacle.cornerB.x) / 2,
      y: (obstacle.cornerA.y + obstacle.cornerB.y) / 2,
    };
  }
  if (obstacle.vertices.length === 0) return { x: 0, y: 0 };
  const sum = obstacle.vertices.reduce(
    (acc, pt) => ({ x: acc.x + pt.x, y: acc.y + pt.y }),
    { x: 0, y: 0 }
  );
  return { x: sum.x / obstacle.vertices.length, y: sum.y / obstacle.vertices.length };
}

/** Ekranda okunabilir yuvarlak ölçek çubuğu uzunluğunu (metre) seçer. */
function chooseScaleBarMeters(pixelsPerMeter: number): number {
  const candidates = [1, 2, 5, 10, 20, 25, 50, 100];
  const targetPx = 76;
  let best = candidates[0];
  let bestDiff = Infinity;

  for (const meters of candidates) {
    const px = meters * pixelsPerMeter;
    const diff = Math.abs(px - targetPx);
    if (diff < bestDiff && px >= 36 && px <= 130) {
      bestDiff = diff;
      best = meters;
    }
  }
  return best;
}

function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

function touchDistance(
  t1: { pageX: number; pageY: number },
  t2: { pageX: number; pageY: number }
): number {
  return Math.hypot(t2.pageX - t1.pageX, t2.pageY - t1.pageY);
}

/**
 * Yaşlı kullanıcı dostu, etkileşimli 2D SVG parsel ve dikim planı tuvali.
 * Tek parmakla kaydırma, iki parmakla yakınlaştırma ve alttaki büyük düğmeleri destekler.
 */
export function ParcelCanvas({
  parcel,
  settings,
  layout,
  appearance,
  showCrosshair = false,
  onCenterChange,
  fitKey,
  highlightedEdgeIndex = null,
  showEdgeLabels = false,
  snappedPoint = null,
  draftPoints,
  draftShape = null,
  draftCursorPoint = null,
  highlightedObstacleId = null,
}: ParcelCanvasProps) {
  const palette = useMemo(() => resolveCanvasPalette(appearance), [appearance]);
  const obstacles = settings.obstacles ?? [];

  const bounds = useMemo(
    () => computeSceneBounds(parcel, obstacles),
    [parcel, obstacles]
  );

  const defaultCenter = useMemo(
    () => ({
      x: (bounds.minX + bounds.maxX) * 0.5,
      y: (bounds.minY + bounds.maxY) * 0.5,
    }),
    [bounds]
  );

  const [viewport, setViewport] = useState({ width: 320, height: 260 });
  const [view, setView] = useState<ViewState>({
    centerX: defaultCenter.x,
    centerY: defaultCenter.y,
    zoom: 1,
  });

  // Jest işleyicilerinin her zaman güncel state değerlerine erişmesi için ref'ler.
  const viewRef = useRef(view);
  const fitScaleRef = useRef(1);
  const onCenterChangeRef = useRef(onCenterChange);
  viewRef.current = view;
  onCenterChangeRef.current = onCenterChange;

  const gestureRef = useRef<{
    mode: 'none' | 'pan' | 'pinch';
    startView: ViewState;
    startDx: number;
    startDy: number;
    startPinchDist: number;
    startMidX: number;
    startMidY: number;
  }>({
    mode: 'none',
    startView: view,
    startDx: 0,
    startDy: 0,
    startPinchDist: 1,
    startMidX: 0,
    startMidY: 0,
  });

  const worldWidth = Math.max(bounds.maxX - bounds.minX, 1);
  const worldHeight = Math.max(bounds.maxY - bounds.minY, 1);
  const fitScale = Math.min(
    Math.max(viewport.width - VIEW_PADDING_PX * 2, 40) / worldWidth,
    Math.max(viewport.height - VIEW_PADDING_PX * 2, 40) / worldHeight
  );
  fitScaleRef.current = fitScale;

  const effectiveScale = Math.max(fitScale * view.zoom, EPSILON);

  // Parsel değiştiğinde tüm parseli ekrana sığdır.
  const resetView = useCallback(() => {
    const next: ViewState = {
      centerX: defaultCenter.x,
      centerY: defaultCenter.y,
      zoom: 1,
    };
    setView(next);
    onCenterChangeRef.current?.({ x: next.centerX, y: next.centerY });
  }, [defaultCenter.x, defaultCenter.y]);

  useEffect(() => {
    resetView();
  }, [fitKey, resetView]);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 10 && height > 10) {
      setViewport({ width, height });
    }
  }, []);

  const handleZoomBy = useCallback((factor: number) => {
    setView((prev) => ({
      ...prev,
      zoom: clampZoom(prev.zoom * factor),
    }));
  }, []);

  // Tek parmak kaydırma + iki parmak yakınlaştırma (ekstra kütüphane kullanmadan).
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, gestureState) =>
          Math.abs(gestureState.dx) > 2 ||
          Math.abs(gestureState.dy) > 2 ||
          gestureState.numberActiveTouches >= 2,
        onPanResponderGrant: (evt, gestureState) => {
          const touches = evt.nativeEvent.touches;
          if (touches.length >= 2) {
            gestureRef.current = {
              mode: 'pinch',
              startView: viewRef.current,
              startDx: gestureState.dx,
              startDy: gestureState.dy,
              startPinchDist: Math.max(touchDistance(touches[0], touches[1]), 1),
              startMidX: (touches[0].pageX + touches[1].pageX) * 0.5,
              startMidY: (touches[0].pageY + touches[1].pageY) * 0.5,
            };
          } else {
            gestureRef.current = {
              mode: 'pan',
              startView: viewRef.current,
              startDx: gestureState.dx,
              startDy: gestureState.dy,
              startPinchDist: 1,
              startMidX: 0,
              startMidY: 0,
            };
          }
        },
        onPanResponderMove: (evt, gestureState) => {
          const touches = evt.nativeEvent.touches;
          const baseScale = Math.max(fitScaleRef.current, EPSILON);

          if (touches.length >= 2) {
            const dist = Math.max(touchDistance(touches[0], touches[1]), 1);
            const midX = (touches[0].pageX + touches[1].pageX) * 0.5;
            const midY = (touches[0].pageY + touches[1].pageY) * 0.5;

            if (gestureRef.current.mode !== 'pinch') {
              // Tek parmaktan iki parmağa geçerken sıçramayı önlemek için başlangıç referansını yenile.
              gestureRef.current = {
                mode: 'pinch',
                startView: viewRef.current,
                startDx: gestureState.dx,
                startDy: gestureState.dy,
                startPinchDist: dist,
                startMidX: midX,
                startMidY: midY,
              };
              return;
            }

            const ratio = dist / gestureRef.current.startPinchDist;
            const nextZoom = clampZoom(gestureRef.current.startView.zoom * ratio);
            const avgScale = baseScale * nextZoom;
            const deltaMidX = midX - gestureRef.current.startMidX;
            const deltaMidY = midY - gestureRef.current.startMidY;

            const nextCenterX =
              gestureRef.current.startView.centerX - deltaMidX / avgScale;
            const nextCenterY =
              gestureRef.current.startView.centerY + deltaMidY / avgScale;

            setView({
              centerX: nextCenterX,
              centerY: nextCenterY,
              zoom: nextZoom,
            });
            onCenterChangeRef.current?.({ x: nextCenterX, y: nextCenterY });
            return;
          }

          if (gestureRef.current.mode !== 'pan') {
            gestureRef.current = {
              mode: 'pan',
              startView: viewRef.current,
              startDx: gestureState.dx,
              startDy: gestureState.dy,
              startPinchDist: 1,
              startMidX: 0,
              startMidY: 0,
            };
            return;
          }

          const currentScale = baseScale * gestureRef.current.startView.zoom;
          const dx = gestureState.dx - gestureRef.current.startDx;
          const dy = gestureState.dy - gestureRef.current.startDy;
          const nextCenterX =
            gestureRef.current.startView.centerX - dx / currentScale;
          const nextCenterY =
            gestureRef.current.startView.centerY + dy / currentScale;

          setView({
            centerX: nextCenterX,
            centerY: nextCenterY,
            zoom: gestureRef.current.startView.zoom,
          });
          onCenterChangeRef.current?.({ x: nextCenterX, y: nextCenterY });
        },
        onPanResponderRelease: () => {
          gestureRef.current.mode = 'none';
        },
        onPanResponderTerminate: () => {
          gestureRef.current.mode = 'none';
        },
      }),
    []
  );

  // SVG viewBox'ı gerçek yerel metre cinsinden kurulur (Y ekseni kuzey yukarı olacak şekilde ters çevrilir).
  const visibleWorldW = viewport.width / effectiveScale;
  const visibleWorldH = viewport.height / effectiveScale;
  const viewBox = `${(view.centerX - visibleWorldW * 0.5).toFixed(3)} ${(-view.centerY - visibleWorldH * 0.5).toFixed(3)} ${visibleWorldW.toFixed(3)} ${visibleWorldH.toFixed(3)}`;

  // Ekran pikseli kalınlığını yerel metre birimine çeviren yardımcı fonksiyon.
  const px = (pixels: number) => pixels / effectiveScale;

  // Ağaç sembolü yakınlaştırmaya göre okunaklı biçimde ölçeklenir.
  const minSpacingMeters = Math.min(settings.rowSpacing, settings.treeSpacing);
  const spacingPx = minSpacingMeters * effectiveScale;
  const treeRadiusPx = Math.max(4.4, Math.min(12, spacingPx * 0.22));
  const treeOuterRingPx = Math.max(1.2, Math.min(2.2, treeRadiusPx * 0.22));
  const treeCenterDotPx = Math.max(1.4, Math.min(3.2, treeRadiusPx * 0.28));

  const parcelPaths = useMemo(() => {
    return parcel.localPolygons.map((poly, polyIdx) => {
      const outerPath = ringToSvgPath(poly.outer);
      const holePaths = poly.holes.map((hole) => ringToSvgPath(hole));
      const fullPath = [outerPath, ...holePaths].filter(Boolean).join(' ');

      const setbackOuter = buildOffsetRing(
        poly.outer,
        (edgeIdx) => getEdgeMargin(settings.setbacks, edgeIdx),
        false
      );
      const setbackHoleRings = poly.holes
        .map((hole) => buildOffsetRing(hole, () => settings.setbacks.defaultMargin, true))
        .filter((ring): ring is LocalRing => ring !== null);

      return {
        key: `poly-${polyIdx}`,
        fullPath,
        outerPath,
        holePaths,
        setbackOuterPath: setbackOuter ? ringToSvgPath(setbackOuter) : null,
        setbackHolePaths: setbackHoleRings.map((ring) => ringToSvgPath(ring)),
      };
    });
  }, [parcel, settings.setbacks]);

  const refPrimarySeg = useMemo(
    () => resolveReferenceSegment(parcel, settings.primaryLine, bounds),
    [parcel, settings.primaryLine, bounds]
  );
  const refSecondarySeg = useMemo(
    () => resolveReferenceSegment(parcel, settings.secondaryLine, bounds),
    [parcel, settings.secondaryLine, bounds]
  );

  // Sıra başı etiketleri (S1, S2...): 1. hat yönünün başına hizalanarak sıralanır.
  const rowLabels = useMemo<RowLabelPoint[]>(() => {
    if (layout.trees.length === 0) return [];
    const u = getPrimaryDirection(parcel, settings.primaryLine);
    const byRow = new Map<number, { x: number; y: number; proj: number }>();

    for (const tree of layout.trees) {
      const proj = tree.x * u.x + tree.y * u.y;
      const existing = byRow.get(tree.rowIndex);
      if (!existing || proj < existing.proj) {
        byRow.set(tree.rowIndex, { x: tree.x, y: tree.y, proj });
      }
    }

    const sortedRows = Array.from(byRow.entries()).sort((a, b) => a[0] - b[0]);
    const backOffset = Math.max(settings.treeSpacing * 0.48, 2.2);

    return sortedRows.map(([rowIndex, firstTree], i) => ({
      key: `row-label-${rowIndex}`,
      label: `S${i + 1}`,
      x: firstTree.x - u.x * backOffset,
      y: firstTree.y - u.y * backOffset,
    }));
  }, [layout.trees, parcel, settings.primaryLine, settings.treeSpacing]);

  const showRowLabels =
    appearance.visibility.rowLabels &&
    (view.zoom >= ROW_LABEL_MIN_ZOOM || settings.rowSpacing * effectiveScale >= 34);

  const scaleBarMeters = chooseScaleBarMeters(effectiveScale);
  const scaleBarWidthPx = scaleBarMeters * effectiveScale;

  const primaryLines = useMemo(
    () => layout.lines.filter((line) => line.axis === 'primary'),
    [layout.lines]
  );
  const secondaryLines = useMemo(
    () => layout.lines.filter((line) => line.axis === 'secondary'),
    [layout.lines]
  );

  // Dış kenar orta noktaları ve K1, K2... etiket verisi.
  const outerEdgeItems = useMemo(() => {
    const outer = parcel.localPolygons[0]?.outer ?? [];
    return outer.map((start, idx) => {
      const end = outer[(idx + 1) % outer.length];
      return {
        index: idx,
        label: `K${idx + 1}`,
        start,
        end,
        mid: {
          x: (start.x + end.x) * 0.5,
          y: (start.y + end.y) * 0.5,
        },
      };
    });
  }, [parcel]);

  // Çizim sırasındaki geçici çokgen veya dikdörtgen önizleme halkası.
  const draftPreviewPoints = useMemo<LocalPoint[]>(() => {
    if (!draftPoints || draftPoints.length === 0) return [];
    if (draftShape === 'rectangle' && draftPoints.length === 1 && draftCursorPoint) {
      const a = draftPoints[0];
      const b = draftCursorPoint;
      return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
    }
    if (draftShape === 'line' && draftPoints.length === 1 && draftCursorPoint) {
      return [draftPoints[0], draftCursorPoint];
    }
    if (draftShape === 'polygon' && draftCursorPoint) {
      return [...draftPoints, draftCursorPoint];
    }
    return draftPoints;
  }, [draftPoints, draftShape, draftCursorPoint]);

  return (
    <View style={styles.wrapper}>
      <View
        style={[styles.canvasFrame, { backgroundColor: palette.background }]}
        onLayout={handleLayout}
        {...panResponder.panHandlers}
      >
        <Svg
          width={viewport.width}
          height={viewport.height}
          viewBox={viewBox}
        >
          {/* Parsel dolgusu ve delikler */}
          {parcelPaths.map((poly) => (
            <G key={poly.key}>
              <Path
                d={poly.fullPath}
                fill={palette.parcelFill}
                fillRule="evenodd"
                stroke="none"
              />
              {poly.holePaths.map((holePath, idx) => (
                <Path
                  key={`hole-${idx}`}
                  d={holePath}
                  fill={palette.holeFill}
                  stroke={palette.parcelStroke}
                  strokeWidth={px(1.6)}
                  strokeDasharray={`${px(5)},${px(4)}`}
                />
              ))}
            </G>
          ))}

          {/* Çekme payı sınırları (kesikli kırmızı-turuncu) */}
          {appearance.visibility.setbacks &&
            parcelPaths.map((poly) => (
              <G key={`setback-${poly.key}`}>
                {poly.setbackOuterPath && (
                  <Path
                    d={poly.setbackOuterPath}
                    fill="none"
                    stroke={palette.setbackStroke}
                    strokeWidth={px(2.1)}
                    strokeDasharray={`${px(7)},${px(5)}`}
                    strokeLinejoin="round"
                  />
                )}
                {poly.setbackHolePaths.map((holeSetbackPath, idx) => (
                  <Path
                    key={`hole-sb-${idx}`}
                    d={holeSetbackPath}
                    fill="none"
                    stroke={palette.setbackStroke}
                    strokeWidth={px(1.8)}
                    strokeDasharray={`${px(6)},${px(4)}`}
                  />
                ))}
              </G>
            ))}

          {/* Parsel içi engeller ve engel çekme payları */}
          {appearance.visibility.obstacles &&
            obstacles.map((obstacle, idx) => {
              const center = getObstacleCenter(obstacle);
              const label = obstacle.label?.trim() || `E${idx + 1}`;
              const key = obstacle.id ?? `obs-${idx}`;

              if (obstacle.type === 'circle') {
                const outerR =
                  Math.max(0, obstacle.radius) + Math.max(0, obstacle.setback);
                return (
                  <G key={key}>
                    {obstacle.setback > EPSILON && (
                      <Circle
                        cx={obstacle.center.x}
                        cy={-obstacle.center.y}
                        r={outerR}
                        fill={palette.obstacleSetbackFill}
                        stroke={palette.obstacleSetbackStroke}
                        strokeWidth={px(1.6)}
                        strokeDasharray={`${px(5)},${px(4)}`}
                      />
                    )}
                    <Circle
                      cx={obstacle.center.x}
                      cy={-obstacle.center.y}
                      r={Math.max(obstacle.radius, px(3))}
                      fill={palette.obstacleFill}
                      stroke={
                        highlightedObstacleId && obstacle.id === highlightedObstacleId
                          ? '#D97706'
                          : palette.obstacleStroke
                      }
                      strokeWidth={
                        highlightedObstacleId && obstacle.id === highlightedObstacleId
                          ? px(3.4)
                          : px(1.8)
                      }
                    />
                    <SvgText
                      x={center.x}
                      y={-center.y + px(4)}
                      fill={palette.obstacleStroke}
                      fontSize={px(11)}
                      fontWeight="800"
                      textAnchor="middle"
                    >
                      {label}
                    </SvgText>
                  </G>
                );
              }

              if (obstacle.type === 'rectangle') {
                const { corners } = getRectangleCorners(obstacle);
                const innerPath = ringToSvgPath(corners);
                const outerRing =
                  obstacle.setback > EPSILON
                    ? buildOffsetRing(corners, () => obstacle.setback, true)
                    : null;
                return (
                  <G key={key}>
                    {outerRing && (
                      <Path
                        d={ringToSvgPath(outerRing)}
                        fill={palette.obstacleSetbackFill}
                        stroke={palette.obstacleSetbackStroke}
                        strokeWidth={px(1.6)}
                        strokeDasharray={`${px(5)},${px(4)}`}
                      />
                    )}
                    <Path
                      d={innerPath}
                      fill={palette.obstacleFill}
                      stroke={
                        highlightedObstacleId && obstacle.id === highlightedObstacleId
                          ? '#D97706'
                          : palette.obstacleStroke
                      }
                      strokeWidth={
                        highlightedObstacleId && obstacle.id === highlightedObstacleId
                          ? px(3.4)
                          : px(1.8)
                      }
                    />
                    <SvgText
                      x={center.x}
                      y={-center.y + px(4)}
                      fill={palette.obstacleStroke}
                      fontSize={px(11)}
                      fontWeight="800"
                      textAnchor="middle"
                    >
                      {label}
                    </SvgText>
                  </G>
                );
              }

              if (obstacle.vertices.length < 3) return null;
              const innerPath = ringToSvgPath(obstacle.vertices);
              const outerRing =
                obstacle.setback > EPSILON
                  ? buildOffsetRing(obstacle.vertices, () => obstacle.setback, true)
                  : null;
              return (
                <G key={key}>
                  {outerRing && (
                    <Path
                      d={ringToSvgPath(outerRing)}
                      fill={palette.obstacleSetbackFill}
                      stroke={palette.obstacleSetbackStroke}
                      strokeWidth={px(1.6)}
                      strokeDasharray={`${px(5)},${px(4)}`}
                    />
                  )}
                  <Path
                    d={innerPath}
                    fill={palette.obstacleFill}
                    stroke={
                      highlightedObstacleId && obstacle.id === highlightedObstacleId
                        ? '#D97706'
                        : palette.obstacleStroke
                    }
                    strokeWidth={
                      highlightedObstacleId && obstacle.id === highlightedObstacleId
                        ? px(3.4)
                        : px(1.8)
                    }
                  />
                  <SvgText
                    x={center.x}
                    y={-center.y + px(4)}
                    fill={palette.obstacleStroke}
                    fontSize={px(11)}
                    fontWeight="800"
                    textAnchor="middle"
                  >
                    {label}
                  </SvgText>
                </G>
              );
            })}

          {/* Dikim sıra çizgileri (ince düz çizgi) */}
          {appearance.visibility.rowLines && (
            <G>
              {secondaryLines.map((seg, i) => (
                <Line
                  key={`sec-${seg.index}-${i}`}
                  x1={seg.start.x}
                  y1={-seg.start.y}
                  x2={seg.end.x}
                  y2={-seg.end.y}
                  stroke={palette.secondaryLineStroke}
                  strokeWidth={px(0.9)}
                  strokeOpacity={0.65}
                />
              ))}
              {primaryLines.map((seg, i) => (
                <Line
                  key={`pri-${seg.index}-${i}`}
                  x1={seg.start.x}
                  y1={-seg.start.y}
                  x2={seg.end.x}
                  y2={-seg.end.y}
                  stroke={palette.rowLineStroke}
                  strokeWidth={px(1.25)}
                />
              ))}
            </G>
          )}

          {/* 1. ve 2. yaslanma hatları (orta kalınlıkta mavi) */}
          {appearance.visibility.referenceLines && (
            <G>
              {refSecondarySeg && (
                <G>
                  <Line
                    x1={refSecondarySeg.start.x}
                    y1={-refSecondarySeg.start.y}
                    x2={refSecondarySeg.end.x}
                    y2={-refSecondarySeg.end.y}
                    stroke={palette.referenceSecondaryStroke}
                    strokeWidth={px(2.4)}
                    strokeDasharray={`${px(4)},${px(4)}`}
                  />
                  <Rect
                    x={refSecondarySeg.end.x - px(12)}
                    y={-refSecondarySeg.end.y - px(9)}
                    width={px(24)}
                    height={px(18)}
                    rx={px(4)}
                    fill={palette.labelBg}
                    stroke={palette.referenceSecondaryStroke}
                    strokeWidth={px(1.4)}
                  />
                  <SvgText
                    x={refSecondarySeg.end.x}
                    y={-refSecondarySeg.end.y + px(3.5)}
                    fill={palette.referenceSecondaryStroke}
                    fontSize={px(10.5)}
                    fontWeight="800"
                    textAnchor="middle"
                  >
                    Y2
                  </SvgText>
                </G>
              )}
              {refPrimarySeg && (
                <G>
                  <Line
                    x1={refPrimarySeg.start.x}
                    y1={-refPrimarySeg.start.y}
                    x2={refPrimarySeg.end.x}
                    y2={-refPrimarySeg.end.y}
                    stroke={palette.referencePrimaryStroke}
                    strokeWidth={px(2.8)}
                  />
                  <Rect
                    x={refPrimarySeg.end.x - px(12)}
                    y={-refPrimarySeg.end.y - px(9)}
                    width={px(24)}
                    height={px(18)}
                    rx={px(4)}
                    fill={palette.labelBg}
                    stroke={palette.referencePrimaryStroke}
                    strokeWidth={px(1.6)}
                  />
                  <SvgText
                    x={refPrimarySeg.end.x}
                    y={-refPrimarySeg.end.y + px(3.5)}
                    fill={palette.referencePrimaryStroke}
                    fontSize={px(10.5)}
                    fontWeight="800"
                    textAnchor="middle"
                  >
                    Y1
                  </SvgText>
                </G>
              )}
            </G>
          )}

          {/* Dış parsel sınırı (en üstte, kalın düz siyah / koyu temada açık kontrast) */}
          {parcelPaths.map((poly) => (
            <Path
              key={`border-${poly.key}`}
              d={poly.outerPath}
              fill="none"
              stroke={palette.parcelStroke}
              strokeWidth={px(3.2)}
              strokeLinejoin="round"
            />
          ))}

          {/* Seçili kenar vurgusu ve K1, K2... kenar etiketleri */}
          {highlightedEdgeIndex !== null &&
            outerEdgeItems[highlightedEdgeIndex] && (
              <Line
                x1={outerEdgeItems[highlightedEdgeIndex].start.x}
                y1={-outerEdgeItems[highlightedEdgeIndex].start.y}
                x2={outerEdgeItems[highlightedEdgeIndex].end.x}
                y2={-outerEdgeItems[highlightedEdgeIndex].end.y}
                stroke="#D97706"
                strokeWidth={px(5.4)}
                strokeLinecap="round"
              />
            )}

          {showEdgeLabels &&
            outerEdgeItems.map((edge) => {
              const isSelected = highlightedEdgeIndex === edge.index;
              return (
                <G key={`edge-lbl-${edge.index}`}>
                  <Rect
                    x={edge.mid.x - px(13)}
                    y={-edge.mid.y - px(9)}
                    width={px(26)}
                    height={px(18)}
                    rx={px(5)}
                    fill={isSelected ? '#D97706' : palette.labelBg}
                    stroke={isSelected ? '#78350F' : palette.labelBorder}
                    strokeWidth={px(isSelected ? 2 : 1.3)}
                  />
                  <SvgText
                    x={edge.mid.x}
                    y={-edge.mid.y + px(3.5)}
                    fill={isSelected ? '#FFFFFF' : palette.labelText}
                    fontSize={px(10.5)}
                    fontWeight="900"
                    textAnchor="middle"
                  >
                    {edge.label}
                  </SvgText>
                </G>
              );
            })}

          {/* Geçici çizim önizlemesi (serbest hat veya engel köşeleri) */}
          {draftPreviewPoints.length >= 2 && (
            <Path
              d={
                draftShape === 'line'
                  ? `M${draftPreviewPoints[0].x.toFixed(2)},${(-draftPreviewPoints[0].y).toFixed(2)} L${draftPreviewPoints[1].x.toFixed(2)},${(-draftPreviewPoints[1].y).toFixed(2)}`
                  : ringToSvgPath(draftPreviewPoints)
              }
              fill={draftShape === 'line' ? 'none' : 'rgba(217, 119, 6, 0.22)'}
              stroke="#D97706"
              strokeWidth={px(2.6)}
              strokeDasharray={`${px(6)},${px(4)}`}
              strokeLinejoin="round"
            />
          )}

          {draftPoints &&
            draftPoints.map((pt, idx) => (
              <G key={`draft-pt-${idx}`}>
                <Circle
                  cx={pt.x}
                  cy={-pt.y}
                  r={px(6)}
                  fill="#D97706"
                  stroke="#FFFFFF"
                  strokeWidth={px(2)}
                />
                <SvgText
                  x={pt.x}
                  y={-pt.y - px(9)}
                  fill="#92400E"
                  fontSize={px(10)}
                  fontWeight="900"
                  textAnchor="middle"
                >
                  {idx + 1}
                </SvgText>
              </G>
            ))}

          {/* Mıknatıs yapışma halkası */}
          {snappedPoint && (
            <G>
              <Circle
                cx={snappedPoint.x}
                cy={-snappedPoint.y}
                r={px(11)}
                fill="rgba(29, 78, 216, 0.16)"
                stroke="#1D4ED8"
                strokeWidth={px(2.2)}
              />
              <Circle
                cx={snappedPoint.x}
                cy={-snappedPoint.y}
                r={px(3.5)}
                fill="#1D4ED8"
              />
            </G>
          )}

          {/* Ağaç sembolleri: ince beyaz dış halka + seçili renk daire + küçük merkez nokta */}
          {appearance.visibility.treeSymbols &&
            layout.trees.map((tree, idx) => (
              <G key={`t-${tree.rowIndex}-${tree.colIndex}-${idx}`}>
                <Circle
                  cx={tree.x}
                  cy={-tree.y}
                  r={px(treeRadiusPx + treeOuterRingPx)}
                  fill={palette.treeOuterRing}
                />
                <Circle
                  cx={tree.x}
                  cy={-tree.y}
                  r={px(treeRadiusPx)}
                  fill={palette.treeFill}
                />
                <Circle
                  cx={tree.x}
                  cy={-tree.y}
                  r={px(treeCenterDotPx)}
                  fill={palette.treeCenterDot}
                />
              </G>
            ))}

          {/* Yakınlaştırıldığında sıra başı numaraları (S1, S2...) */}
          {showRowLabels &&
            rowLabels.map((item) => (
              <G key={item.key}>
                <Rect
                  x={item.x - px(13)}
                  y={-item.y - px(9)}
                  width={px(26)}
                  height={px(18)}
                  rx={px(4)}
                  fill={palette.labelBg}
                  stroke={palette.labelBorder}
                  strokeWidth={px(1.2)}
                />
                <SvgText
                  x={item.x}
                  y={-item.y + px(4)}
                  fill={palette.labelText}
                  fontSize={px(10.5)}
                  fontWeight="800"
                  textAnchor="middle"
                >
                  {item.label}
                </SvgText>
              </G>
            ))}
        </Svg>

        {/* Kuzey oku rozeti (sağ üst) */}
        <View
          pointerEvents="none"
          style={[
            styles.northBadge,
            {
              backgroundColor: palette.overlayBg,
              borderColor: palette.overlayBorder,
            },
          ]}
        >
          <Svg width={20} height={22} viewBox="0 0 20 22">
            <SvgPolygon points="10,1 16,13 10,10 4,13" fill={palette.overlayText} />
            <SvgText
              x="10"
              y="21"
              fill={palette.overlayText}
              fontSize="9"
              fontWeight="800"
              textAnchor="middle"
            >
              K
            </SvgText>
          </Svg>
        </View>

        {/* Dinamik ölçek çubuğu (sol alt) */}
        <View
          pointerEvents="none"
          style={[
            styles.scaleBadge,
            {
              backgroundColor: palette.overlayBg,
              borderColor: palette.overlayBorder,
            },
          ]}
        >
          <View
            style={[
              styles.scaleBar,
              {
                width: Math.max(scaleBarWidthPx, 28),
                borderColor: palette.overlayText,
              },
            ]}
          />
          <Text style={[styles.scaleText, { color: palette.overlayText }]}>
            {scaleBarMeters} m
          </Text>
        </View>

        {/* Sabit orta nişangâh (+) katmanı (6. adımda nokta seçimi için) */}
        {showCrosshair && (
          <View pointerEvents="none" style={styles.crosshairOverlay}>
            <Svg width={56} height={56} viewBox="0 0 56 56">
              <Circle
                cx="28"
                cy="28"
                r="10"
                fill="none"
                stroke={palette.crosshairHalo}
                strokeWidth="4.5"
              />
              <Line
                x1="28"
                y1="6"
                x2="28"
                y2="50"
                stroke={palette.crosshairHalo}
                strokeWidth="5"
                strokeLinecap="round"
              />
              <Line
                x1="6"
                y1="28"
                x2="50"
                y2="28"
                stroke={palette.crosshairHalo}
                strokeWidth="5"
                strokeLinecap="round"
              />
              <Circle
                cx="28"
                cy="28"
                r="10"
                fill="none"
                stroke={palette.crosshairStroke}
                strokeWidth="2.2"
              />
              <Line
                x1="28"
                y1="6"
                x2="28"
                y2="50"
                stroke={palette.crosshairStroke}
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <Line
                x1="6"
                y1="28"
                x2="50"
                y2="28"
                stroke={palette.crosshairStroke}
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </Svg>
          </View>
        )}
      </View>

      {/* Tuval altında büyük ve açık Türkçe etiketli görüntü düğmeleri */}
      <View style={styles.controlsBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Yakınlaştır"
          style={({ pressed }) => [
            styles.viewButton,
            pressed && styles.viewButtonPressed,
          ]}
          onPress={() => handleZoomBy(ZOOM_BUTTON_FACTOR)}
        >
          <Text style={styles.viewButtonText}>＋ Yakınlaştır</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Uzaklaştır"
          style={({ pressed }) => [
            styles.viewButton,
            pressed && styles.viewButtonPressed,
          ]}
          onPress={() => handleZoomBy(1 / ZOOM_BUTTON_FACTOR)}
        >
          <Text style={styles.viewButtonText}>－ Uzaklaştır</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tümünü Gör"
          style={({ pressed }) => [
            styles.viewButton,
            styles.viewButtonFit,
            pressed && styles.viewButtonPressed,
          ]}
          onPress={resetView}
        >
          <Text style={[styles.viewButtonText, styles.viewButtonFitText]}>
            ⊡ Tümünü Gör
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flex: 1,
    minHeight: 200,
  },
  canvasFrame: {
    flex: 1,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#111827',
    borderRadius: 10,
    marginHorizontal: 10,
    position: 'relative',
  },
  northBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    borderWidth: 1.5,
    borderRadius: 8,
    paddingHorizontal: 5,
    paddingVertical: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scaleBadge: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    borderWidth: 1.5,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    alignItems: 'center',
  },
  scaleBar: {
    height: 6,
    borderBottomWidth: 2.5,
    borderLeftWidth: 2,
    borderRightWidth: 2,
  },
  scaleText: {
    fontSize: 12,
    fontWeight: '800',
    marginTop: 2,
  },
  crosshairOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlsBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 10,
  },
  viewButton: {
    flex: 1,
    minHeight: 48,
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#111827',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  viewButtonFit: {
    backgroundColor: '#EFF6FF',
    borderColor: '#1D4ED8',
  },
  viewButtonPressed: {
    opacity: 0.72,
    transform: [{ scale: 0.98 }],
  },
  viewButtonText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#111827',
    textAlign: 'center',
  },
  viewButtonFitText: {
    color: '#1E3A8A',
  },
});
