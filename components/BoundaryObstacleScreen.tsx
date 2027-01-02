import React, { useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { AppearanceSettings } from '../types/appearance';
import type {
  CircleObstacle,
  LayoutResult,
  LayoutSettings,
  Obstacle,
  PolygonObstacle,
  RectangleObstacle,
} from '../types/layout';
import type { LocalPoint, Parcel } from '../types/parcel';
import {
  formatAngleTr,
  formatMeterTr,
  getOuterEdges,
  normalizeAngleOffset,
  snapToParcelGeometry,
} from '../utils/snap';
import { ParcelCanvas } from './ParcelCanvas';

type EditorTab = 'setbacks' | 'obstacles';
type ObstacleShape = 'circle' | 'rectangle' | 'polygon';

export interface BoundaryObstacleScreenProps {
  parcel: Parcel;
  settings: LayoutSettings;
  layout: LayoutResult;
  appearance: AppearanceSettings;
  canUndo: boolean;
  onUndo: () => void;
  onUpdateSettings: (updater: (prev: LayoutSettings) => LayoutSettings) => void;
  onBack: () => void;
  fitKey: string;
}

const MIN_SETBACK_M = 0;
const MAX_SETBACK_M = 30;
const SETBACK_STEP_M = 0.5;
const MIN_RADIUS_M = 0.5;
const MAX_RADIUS_M = 30;
const RADIUS_STEP_M = 0.5;
const SNAP_THRESHOLD_M = 3.5;

function roundHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function makeObstacleId(): string {
  return `obs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function shapeLabelTr(type: Obstacle['type']): string {
  if (type === 'circle') return 'Daire';
  if (type === 'rectangle') return 'Dikdörtgen';
  return 'Çok Köşeli';
}

function ensureObstacleIds(obstacles: Obstacle[]): Obstacle[] {
  return obstacles.map((obs, idx) =>
    obs.id ? obs : { ...obs, id: `obs-existing-${idx}` }
  );
}

/**
 * "1. Sınır ve Engel" ekranı.
 * Üstte kenar çekme payları ve engel ekleme/düzenleme kontrolleri,
 * altta sabit orta nişangâhlı (+) 2D parsel tuvali bulunur.
 */
export function BoundaryObstacleScreen({
  parcel,
  settings,
  layout,
  appearance,
  canUndo,
  onUndo,
  onUpdateSettings,
  onBack,
  fitKey,
}: BoundaryObstacleScreenProps) {
  const [tab, setTab] = useState<EditorTab>('setbacks');
  const [selectedEdgeIndex, setSelectedEdgeIndex] = useState<number>(0);

  // Engel çizim durumu
  const [shape, setShape] = useState<ObstacleShape>('circle');
  const [magnetEnabled, setMagnetEnabled] = useState<boolean>(true);
  const [crosshairCenter, setCrosshairCenter] = useState<LocalPoint>({ x: 0, y: 0 });
  const [draftPoints, setDraftPoints] = useState<LocalPoint[]>([]);
  const [selectedObstacleId, setSelectedObstacleId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const outerEdges = useMemo(() => getOuterEdges(parcel), [parcel]);
  const safeEdgeIndex =
    selectedEdgeIndex >= 0 && selectedEdgeIndex < outerEdges.length
      ? selectedEdgeIndex
      : 0;

  const obstacles = useMemo(
    () => ensureObstacleIds(settings.obstacles ?? []),
    [settings.obstacles]
  );

  const selectedObstacle = useMemo(
    () => obstacles.find((obs) => obs.id === selectedObstacleId) ?? null,
    [obstacles, selectedObstacleId]
  );

  // Mıknatıs açıksa nişangâhı yakınındaki parsel köşesine/kenarına yapıştır.
  const snapResult = useMemo(() => {
    if (tab !== 'obstacles' || !magnetEnabled) {
      return { point: crosshairCenter, kind: 'none' as const };
    }
    return snapToParcelGeometry(crosshairCenter, parcel, SNAP_THRESHOLD_M);
  }, [tab, magnetEnabled, crosshairCenter, parcel]);

  const effectivePoint = snapResult.point;

  const currentEdgeOverride = settings.setbacks.byEdge?.[safeEdgeIndex];
  const currentEdgeMargin =
    currentEdgeOverride !== undefined
      ? currentEdgeOverride
      : settings.setbacks.defaultMargin;

  // --- Kenar Çekme Payı İşlemleri ---
  const handleAdjustDefaultSetback = (delta: number) => {
    onUpdateSettings((prev) => ({
      ...prev,
      setbacks: {
        ...prev.setbacks,
        defaultMargin: clamp(
          roundHalf(prev.setbacks.defaultMargin + delta),
          MIN_SETBACK_M,
          MAX_SETBACK_M
        ),
      },
    }));
  };

  const handleAdjustSelectedEdgeSetback = (delta: number) => {
    onUpdateSettings((prev) => {
      const currentVal =
        prev.setbacks.byEdge?.[safeEdgeIndex] ?? prev.setbacks.defaultMargin;
      const nextVal = clamp(
        roundHalf(currentVal + delta),
        MIN_SETBACK_M,
        MAX_SETBACK_M
      );
      return {
        ...prev,
        setbacks: {
          ...prev.setbacks,
          byEdge: {
            ...(prev.setbacks.byEdge ?? {}),
            [safeEdgeIndex]: nextVal,
          },
        },
      };
    });
  };

  const handleResetSelectedEdgeSetback = () => {
    onUpdateSettings((prev) => {
      const nextByEdge = { ...(prev.setbacks.byEdge ?? {}) };
      delete nextByEdge[safeEdgeIndex];
      return {
        ...prev,
        setbacks: {
          ...prev.setbacks,
          byEdge: Object.keys(nextByEdge).length > 0 ? nextByEdge : undefined,
        },
      };
    });
    setNotice(`K${safeEdgeIndex + 1} kenarı genel değere döndürüldü.`);
  };

  // --- Engel Çizim İşlemleri ---
  const handleChangeShape = (nextShape: ObstacleShape) => {
    setShape(nextShape);
    setDraftPoints([]);
    setNotice(null);
  };

  const handlePlaceCircleCenter = () => {
    const newId = makeObstacleId();
    const indexNum = obstacles.length + 1;
    const newObs: CircleObstacle = {
      id: newId,
      label: `E${indexNum}`,
      type: 'circle',
      center: { x: effectivePoint.x, y: effectivePoint.y },
      radius: 2,
      setback: 1,
    };
    onUpdateSettings((prev) => ({
      ...prev,
      obstacles: [...ensureObstacleIds(prev.obstacles ?? []), newObs],
    }));
    setSelectedObstacleId(newId);
    setNotice(`Daire engel (E${indexNum}) eklendi. Yarıçap ve çekme payını ayarlayabilirsiniz.`);
  };

  const handlePlaceRectangleCorner = () => {
    if (draftPoints.length === 0) {
      setDraftPoints([{ x: effectivePoint.x, y: effectivePoint.y }]);
      setNotice('1. köşe kondu. Haritayı kaydırıp 2. köşeyi koyun.');
      return;
    }

    const cornerA = draftPoints[0];
    const cornerB = effectivePoint;
    if (Math.abs(cornerB.x - cornerA.x) < 0.5 || Math.abs(cornerB.y - cornerA.y) < 0.5) {
      setNotice('2. köşe çok yakın. Genişlik ve yükseklik için haritayı biraz daha kaydırın.');
      return;
    }

    const newId = makeObstacleId();
    const indexNum = obstacles.length + 1;
    const newObs: RectangleObstacle = {
      id: newId,
      label: `E${indexNum}`,
      type: 'rectangle',
      cornerA: { x: cornerA.x, y: cornerA.y },
      cornerB: { x: cornerB.x, y: cornerB.y },
      rotationDeg: 0,
      setback: 1,
    };
    onUpdateSettings((prev) => ({
      ...prev,
      obstacles: [...ensureObstacleIds(prev.obstacles ?? []), newObs],
    }));
    setDraftPoints([]);
    setSelectedObstacleId(newId);
    setNotice(
      `Dikdörtgen engel (E${indexNum}) eklendi. [- 1°] / [+ 1°] ile açı ince ayarı yapabilirsiniz.`
    );
  };

  const handleAddPolygonVertex = () => {
    const last = draftPoints[draftPoints.length - 1];
    if (last && Math.hypot(effectivePoint.x - last.x, effectivePoint.y - last.y) < 0.25) {
      setNotice('Aynı noktayı tekrar eklememek için haritayı biraz kaydırın.');
      return;
    }
    const next = [...draftPoints, { x: effectivePoint.x, y: effectivePoint.y }];
    setDraftPoints(next);
    setNotice(
      next.length < 3
        ? `${next.length}. köşe eklendi. Kapatmak için en az 3 köşe gerekli.`
        : `${next.length}. köşe eklendi. İsterseniz "Engeli Kapat" düğmesine basın.`
    );
  };

  const handleClosePolygon = () => {
    if (draftPoints.length < 3) {
      setNotice('Çok köşeli engel için en az 3 köşe eklemelisiniz.');
      return;
    }
    const newId = makeObstacleId();
    const indexNum = obstacles.length + 1;
    const newObs: PolygonObstacle = {
      id: newId,
      label: `E${indexNum}`,
      type: 'polygon',
      vertices: draftPoints.map((pt) => ({ x: pt.x, y: pt.y })),
      setback: 1,
    };
    onUpdateSettings((prev) => ({
      ...prev,
      obstacles: [...ensureObstacleIds(prev.obstacles ?? []), newObs],
    }));
    setDraftPoints([]);
    setSelectedObstacleId(newId);
    setNotice(`Çok köşeli engel (E${indexNum}) eklendi.`);
  };

  const handleUpdateObstacleById = (
    targetId: string,
    updater: (obs: Obstacle) => Obstacle
  ) => {
    onUpdateSettings((prev) => ({
      ...prev,
      obstacles: ensureObstacleIds(prev.obstacles ?? []).map((obs) =>
        obs.id === targetId ? updater(obs) : obs
      ),
    }));
  };

  const handleDeleteObstacle = (targetId: string) => {
    onUpdateSettings((prev) => ({
      ...prev,
      obstacles: ensureObstacleIds(prev.obstacles ?? []).filter(
        (obs) => obs.id !== targetId
      ),
    }));
    if (selectedObstacleId === targetId) {
      setSelectedObstacleId(null);
    }
    setNotice('Engel silindi.');
  };

  const handleAdjustSelectedRadius = (delta: number) => {
    if (!selectedObstacle || selectedObstacle.type !== 'circle' || !selectedObstacle.id) {
      return;
    }
    handleUpdateObstacleById(selectedObstacle.id, (obs) =>
      obs.type === 'circle'
        ? {
            ...obs,
            radius: clamp(roundHalf(obs.radius + delta), MIN_RADIUS_M, MAX_RADIUS_M),
          }
        : obs
    );
  };

  const handleAdjustSelectedObstacleSetback = (delta: number) => {
    if (!selectedObstacle || !selectedObstacle.id) return;
    handleUpdateObstacleById(selectedObstacle.id, (obs) => ({
      ...obs,
      setback: clamp(roundHalf(obs.setback + delta), MIN_SETBACK_M, MAX_SETBACK_M),
    }));
  };

  const handleAdjustSelectedRotation = (deltaDeg: number) => {
    if (!selectedObstacle || selectedObstacle.type !== 'rectangle' || !selectedObstacle.id) {
      return;
    }
    handleUpdateObstacleById(selectedObstacle.id, (obs) =>
      obs.type === 'rectangle'
        ? {
            ...obs,
            rotationDeg: normalizeAngleOffset((obs.rotationDeg ?? 0) + deltaDeg),
          }
        : obs
    );
  };

  const draftShapeForCanvas =
    tab === 'obstacles' && shape !== 'circle' ? shape : null;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="dark-content" />

      {/* ÜST BAR */}
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Plana Dön"
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          onPress={onBack}
        >
          <Text style={styles.backBtnText}>← Plana Dön</Text>
        </Pressable>

        <Text style={styles.headerTitle} numberOfLines={1}>
          1. Sınır ve Engel
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Geri Al"
          disabled={!canUndo}
          style={({ pressed }) => [
            styles.undoBtn,
            !canUndo && styles.undoBtnDisabled,
            pressed && canUndo && styles.pressed,
          ]}
          onPress={onUndo}
        >
          <Text style={[styles.undoBtnText, !canUndo && styles.undoBtnTextDisabled]}>
            ↩ Geri Al
          </Text>
        </Pressable>
      </View>

      {/* SEKME SEÇİCİ */}
      <View style={styles.tabRow}>
        <Pressable
          style={[styles.tabBtn, tab === 'setbacks' && styles.tabBtnActive]}
          onPress={() => {
            setTab('setbacks');
            setNotice(null);
          }}
        >
          <Text style={[styles.tabText, tab === 'setbacks' && styles.tabTextActive]}>
            📐 Çekme Payları
          </Text>
        </Pressable>
        <Pressable
          style={[styles.tabBtn, tab === 'obstacles' && styles.tabBtnActive]}
          onPress={() => {
            setTab('obstacles');
            setNotice(null);
          }}
        >
          <Text style={[styles.tabText, tab === 'obstacles' && styles.tabTextActive]}>
            ⛔ Engeller ({obstacles.length})
          </Text>
        </Pressable>
      </View>

      {/* ÜST KONTROL ALANI */}
      <View style={styles.controlPanel}>
        {tab === 'setbacks' ? (
          <View style={styles.sectionStack}>
            {/* Genel Çekme Payı */}
            <View style={styles.rowCard}>
              <Text style={styles.cardLabel}>Genel Çekme Payı</Text>
              <View style={styles.stepperRow}>
                <Pressable
                  accessibilityLabel="Genel çekme payını azalt"
                  style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
                  onPress={() => handleAdjustDefaultSetback(-SETBACK_STEP_M)}
                >
                  <Text style={styles.stepBtnText}>−</Text>
                </Pressable>
                <Text style={styles.stepValue}>
                  {formatMeterTr(settings.setbacks.defaultMargin)}
                </Text>
                <Pressable
                  accessibilityLabel="Genel çekme payını artır"
                  style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
                  onPress={() => handleAdjustDefaultSetback(SETBACK_STEP_M)}
                >
                  <Text style={styles.stepBtnText}>＋</Text>
                </Pressable>
              </View>
            </View>

            {/* Kenar Seçici */}
            <Text style={styles.smallHeading}>
              Ayrı Ayarlanacak Kenarı Seçin:
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipScroll}
            >
              {outerEdges.map((edge) => {
                const isSelected = edge.index === safeEdgeIndex;
                const hasCustom = settings.setbacks.byEdge?.[edge.index] !== undefined;
                return (
                  <Pressable
                    key={edge.label}
                    style={[
                      styles.edgeChip,
                      isSelected && styles.edgeChipSelected,
                    ]}
                    onPress={() => setSelectedEdgeIndex(edge.index)}
                  >
                    <Text
                      style={[
                        styles.edgeChipText,
                        isSelected && styles.edgeChipTextSelected,
                      ]}
                    >
                      {edge.label} ({formatMeterTr(Math.round(edge.lengthM * 2) / 2)})
                      {hasCustom ? ' ★' : ''}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Seçili Kenar Çekme Payı */}
            <View style={styles.selectedEdgeCard}>
              <View style={styles.selectedEdgeTop}>
                <Text style={styles.selectedEdgeTitle}>
                  K{safeEdgeIndex + 1} Kenarı Çekme Payı
                </Text>
                {currentEdgeOverride !== undefined && (
                  <Pressable
                    style={({ pressed }) => [styles.resetChipBtn, pressed && styles.pressed]}
                    onPress={handleResetSelectedEdgeSetback}
                  >
                    <Text style={styles.resetChipText}>Genel Değere Dön</Text>
                  </Pressable>
                )}
              </View>
              <View style={styles.stepperRow}>
                <Pressable
                  accessibilityLabel="Seçili kenar çekme payını azalt"
                  style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
                  onPress={() => handleAdjustSelectedEdgeSetback(-SETBACK_STEP_M)}
                >
                  <Text style={styles.stepBtnText}>−</Text>
                </Pressable>
                <Text style={styles.stepValue}>{formatMeterTr(currentEdgeMargin)}</Text>
                <Pressable
                  accessibilityLabel="Seçili kenar çekme payını artır"
                  style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
                  onPress={() => handleAdjustSelectedEdgeSetback(SETBACK_STEP_M)}
                >
                  <Text style={styles.stepBtnText}>＋</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.sectionStack}>
            {/* Engel Şekli + Mıknatıs */}
            <View style={styles.shapeRow}>
              {(
                [
                  { id: 'circle', label: '◯ Daire' },
                  { id: 'rectangle', label: '▭ Dikdörtgen' },
                  { id: 'polygon', label: '⬠ Çok Köşeli' },
                ] as const
              ).map((item) => {
                const active = shape === item.id;
                return (
                  <Pressable
                    key={item.id}
                    style={[styles.shapeBtn, active && styles.shapeBtnActive]}
                    onPress={() => handleChangeShape(item.id)}
                  >
                    <Text
                      style={[
                        styles.shapeBtnText,
                        active && styles.shapeBtnTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Nişangâh Eylem Satırı + Mıknatıs */}
            <View style={styles.actionRow}>
              {shape === 'circle' && (
                <Pressable
                  style={({ pressed }) => [
                    styles.confirmPointBtn,
                    pressed && styles.pressed,
                  ]}
                  onPress={handlePlaceCircleCenter}
                >
                  <Text style={styles.confirmPointBtnText}>＋ Merkezi Koy</Text>
                </Pressable>
              )}

              {shape === 'rectangle' && (
                <Pressable
                  style={({ pressed }) => [
                    styles.confirmPointBtn,
                    pressed && styles.pressed,
                  ]}
                  onPress={handlePlaceRectangleCorner}
                >
                  <Text style={styles.confirmPointBtnText}>
                    {draftPoints.length === 0 ? '＋ 1. Köşeyi Koy' : '＋ 2. Köşeyi Koy'}
                  </Text>
                </Pressable>
              )}

              {shape === 'polygon' && (
                <>
                  <Pressable
                    style={({ pressed }) => [
                      styles.confirmPointBtn,
                      pressed && styles.pressed,
                    ]}
                    onPress={handleAddPolygonVertex}
                  >
                    <Text style={styles.confirmPointBtnText}>
                      ＋ Köşe Ekle ({draftPoints.length})
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={draftPoints.length < 3}
                    style={({ pressed }) => [
                      styles.closePolyBtn,
                      draftPoints.length < 3 && styles.btnDisabled,
                      pressed && draftPoints.length >= 3 && styles.pressed,
                    ]}
                    onPress={handleClosePolygon}
                  >
                    <Text style={styles.closePolyBtnText}>✓ Engeli Kapat</Text>
                  </Pressable>
                </>
              )}

              <Pressable
                style={[
                  styles.magnetBtn,
                  magnetEnabled ? styles.magnetBtnOn : styles.magnetBtnOff,
                ]}
                onPress={() => setMagnetEnabled((prev) => !prev)}
              >
                <Text
                  style={[
                    styles.magnetBtnText,
                    magnetEnabled ? styles.magnetTextOn : styles.magnetTextOff,
                  ]}
                >
                  🧲 {magnetEnabled ? 'Mıknatıs: Açık' : 'Mıknatıs: Kapalı'}
                </Text>
              </Pressable>
            </View>

            {/* Çizim iptali (taslak nokta varken) */}
            {draftPoints.length > 0 && (
              <View style={styles.draftRow}>
                <Text style={styles.draftInfoText}>
                  Çizim devam ediyor ({draftPoints.length} nokta). Haritayı kaydırın.
                </Text>
                <Pressable
                  style={({ pressed }) => [styles.cancelDraftBtn, pressed && styles.pressed]}
                  onPress={() => {
                    setDraftPoints([]);
                    setNotice('Taslak çizim iptal edildi.');
                  }}
                >
                  <Text style={styles.cancelDraftText}>İptal</Text>
                </Pressable>
              </View>
            )}

            {/* Ekli Engeller Listesi */}
            {obstacles.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipScroll}
              >
                {obstacles.map((obs, idx) => {
                  const obsId = obs.id ?? `obs-existing-${idx}`;
                  const active = selectedObstacleId === obsId;
                  return (
                    <View
                      key={obsId}
                      style={[styles.obsChip, active && styles.obsChipActive]}
                    >
                      <Pressable
                        style={styles.obsChipSelect}
                        onPress={() => setSelectedObstacleId(obsId)}
                      >
                        <Text
                          style={[
                            styles.obsChipText,
                            active && styles.obsChipTextActive,
                          ]}
                        >
                          {obs.label || `E${idx + 1}`} • {shapeLabelTr(obs.type)}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityLabel={`${obs.label || `E${idx + 1}`} engelini sil`}
                        style={styles.obsDeleteBtn}
                        onPress={() => handleDeleteObstacle(obsId)}
                      >
                        <Text style={styles.obsDeleteText}>Sil</Text>
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>
            )}

            {/* Seçili Engel Ayarları (Yarıçap, Çekme Payı, Dikdörtgen Açı İnce Ayarı) */}
            {selectedObstacle && (
              <View style={styles.selectedObsCard}>
                <View style={styles.obsControlsGrid}>
                  {selectedObstacle.type === 'circle' && (
                    <View style={styles.miniStepper}>
                      <Text style={styles.miniLabel}>
                        {selectedObstacle.label || 'Daire'} Yarıçap
                      </Text>
                      <View style={styles.miniStepperRow}>
                        <Pressable
                          style={({ pressed }) => [styles.miniBtn, pressed && styles.pressed]}
                          onPress={() => handleAdjustSelectedRadius(-RADIUS_STEP_M)}
                        >
                          <Text style={styles.miniBtnText}>−</Text>
                        </Pressable>
                        <Text style={styles.miniValue}>
                          {formatMeterTr(selectedObstacle.radius)}
                        </Text>
                        <Pressable
                          style={({ pressed }) => [styles.miniBtn, pressed && styles.pressed]}
                          onPress={() => handleAdjustSelectedRadius(RADIUS_STEP_M)}
                        >
                          <Text style={styles.miniBtnText}>＋</Text>
                        </Pressable>
                      </View>
                    </View>
                  )}

                  {selectedObstacle.type === 'rectangle' && (
                    <View style={styles.miniStepper}>
                      <Text style={styles.miniLabel}>
                        {selectedObstacle.label || 'Dikdörtgen'} Açı
                      </Text>
                      <View style={styles.miniStepperRow}>
                        <Pressable
                          style={({ pressed }) => [styles.angleBtn, pressed && styles.pressed]}
                          onPress={() => handleAdjustSelectedRotation(-1)}
                        >
                          <Text style={styles.angleBtnText}>− 1°</Text>
                        </Pressable>
                        <Text style={styles.miniValue}>
                          {formatAngleTr(selectedObstacle.rotationDeg ?? 0)}
                        </Text>
                        <Pressable
                          style={({ pressed }) => [styles.angleBtn, pressed && styles.pressed]}
                          onPress={() => handleAdjustSelectedRotation(1)}
                        >
                          <Text style={styles.angleBtnText}>＋ 1°</Text>
                        </Pressable>
                      </View>
                    </View>
                  )}

                  <View style={styles.miniStepper}>
                    <Text style={styles.miniLabel}>Engel Çekme Payı</Text>
                    <View style={styles.miniStepperRow}>
                      <Pressable
                        style={({ pressed }) => [styles.miniBtn, pressed && styles.pressed]}
                        onPress={() => handleAdjustSelectedObstacleSetback(-SETBACK_STEP_M)}
                      >
                        <Text style={styles.miniBtnText}>−</Text>
                      </Pressable>
                      <Text style={styles.miniValue}>
                        {formatMeterTr(selectedObstacle.setback)}
                      </Text>
                      <Pressable
                        style={({ pressed }) => [styles.miniBtn, pressed && styles.pressed]}
                        onPress={() => handleAdjustSelectedObstacleSetback(SETBACK_STEP_M)}
                      >
                        <Text style={styles.miniBtnText}>＋</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
              </View>
            )}
          </View>
        )}

        {/* Bildirim + Toplam Ağaç Özeti */}
        <View style={styles.summaryBar}>
          <Text style={styles.summaryCount}>Ağaç: {layout.totalTrees}</Text>
          <Text style={styles.summaryNotice} numberOfLines={1}>
            {notice ??
              (tab === 'obstacles' && snapResult.kind !== 'none'
                ? snapResult.kind === 'vertex'
                  ? 'Mıknatıs: Köşeye yapıştı'
                  : 'Mıknatıs: Kenara yapıştı'
                : tab === 'obstacles'
                  ? 'Haritayı kaydırıp nişangâhla nokta koyun.'
                  : 'Kırmızı-turuncu kesikli çizgi çekme payını gösterir.')}
          </Text>
        </View>
      </View>

      {/* ALTTA 2D TUVAL */}
      <View style={styles.canvasWrap}>
        <ParcelCanvas
          parcel={parcel}
          settings={settings}
          layout={layout}
          appearance={appearance}
          fitKey={fitKey}
          showCrosshair={tab === 'obstacles'}
          onCenterChange={setCrosshairCenter}
          highlightedEdgeIndex={tab === 'setbacks' ? safeEdgeIndex : null}
          showEdgeLabels={tab === 'setbacks'}
          snappedPoint={
            tab === 'obstacles' && magnetEnabled && snapResult.kind !== 'none'
              ? snapResult.point
              : null
          }
          draftPoints={tab === 'obstacles' ? draftPoints : undefined}
          draftShape={draftShapeForCanvas}
          draftCursorPoint={tab === 'obstacles' ? effectivePoint : null}
          highlightedObstacleId={tab === 'obstacles' ? selectedObstacleId : null}
        />
      </View>
    </View>
  );
}

const TOP_INSET =
  Platform.OS === 'android' ? (StatusBar.currentHeight ?? 24) + 6 : 48;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#F3F4F6',
    paddingTop: TOP_INSET,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingBottom: 8,
    borderBottomWidth: 2,
    borderBottomColor: '#111827',
    backgroundColor: '#FFFFFF',
  },
  backBtn: {
    minHeight: 42,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtnText: {
    fontSize: 14.5,
    fontWeight: '900',
    color: '#1E3A8A',
  },
  headerTitle: {
    flex: 1,
    fontSize: 17.5,
    fontWeight: '900',
    color: '#111827',
    textAlign: 'center',
  },
  undoBtn: {
    minHeight: 42,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  undoBtnDisabled: {
    borderColor: '#9CA3AF',
    backgroundColor: '#F3F4F6',
  },
  undoBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
  },
  undoBtnTextDisabled: {
    color: '#9CA3AF',
  },
  tabRow: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 4,
  },
  tabBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#374151',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#111827',
    borderColor: '#111827',
  },
  tabText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#111827',
  },
  tabTextActive: {
    color: '#FFFFFF',
  },
  controlPanel: {
    paddingHorizontal: 10,
    paddingTop: 4,
    paddingBottom: 6,
    gap: 6,
  },
  sectionStack: {
    gap: 6,
  },
  rowCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.8,
    borderColor: '#111827',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardLabel: {
    fontSize: 15.5,
    fontWeight: '900',
    color: '#111827',
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepBtn: {
    width: 42,
    height: 38,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: 22,
    fontWeight: '900',
    color: '#111827',
    lineHeight: 24,
  },
  stepValue: {
    minWidth: 64,
    fontSize: 17,
    fontWeight: '900',
    color: '#111827',
    textAlign: 'center',
  },
  smallHeading: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#374151',
    marginTop: 2,
  },
  chipScroll: {
    gap: 6,
    paddingVertical: 2,
  },
  edgeChip: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#374151',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  edgeChipSelected: {
    backgroundColor: '#D97706',
    borderColor: '#78350F',
  },
  edgeChipText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#111827',
  },
  edgeChipTextSelected: {
    color: '#FFFFFF',
  },
  selectedEdgeCard: {
    backgroundColor: '#FFFBEB',
    borderWidth: 2,
    borderColor: '#B45309',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 6,
  },
  selectedEdgeTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  selectedEdgeTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: '#78350F',
  },
  resetChipBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: '#92400E',
    backgroundColor: '#FFFFFF',
  },
  resetChipText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#92400E',
  },
  shapeRow: {
    flexDirection: 'row',
    gap: 6,
  },
  shapeBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#374151',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  shapeBtnActive: {
    backgroundColor: '#1E3A8A',
    borderColor: '#172554',
  },
  shapeBtnText: {
    fontSize: 13.5,
    fontWeight: '900',
    color: '#111827',
  },
  shapeBtnTextActive: {
    color: '#FFFFFF',
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  confirmPointBtn: {
    flex: 1,
    minWidth: 130,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#052E16',
    backgroundColor: '#166534',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  confirmPointBtnText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  closePolyBtn: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#172554',
    backgroundColor: '#1E3A8A',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  closePolyBtnText: {
    fontSize: 14.5,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.45,
  },
  magnetBtn: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  magnetBtnOn: {
    backgroundColor: '#DBEAFE',
    borderColor: '#1D4ED8',
  },
  magnetBtnOff: {
    backgroundColor: '#FFFFFF',
    borderColor: '#6B7280',
  },
  magnetBtnText: {
    fontSize: 13.5,
    fontWeight: '900',
  },
  magnetTextOn: {
    color: '#1E3A8A',
  },
  magnetTextOff: {
    color: '#374151',
  },
  draftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderColor: '#B45309',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    gap: 8,
  },
  draftInfoText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '800',
    color: '#92400E',
  },
  cancelDraftBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: '#B91C1C',
    backgroundColor: '#FEF2F2',
  },
  cancelDraftText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#991B1B',
  },
  obsChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#374151',
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
  },
  obsChipActive: {
    borderColor: '#D97706',
    backgroundColor: '#FFFBEB',
  },
  obsChipSelect: {
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  obsChipText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#111827',
  },
  obsChipTextActive: {
    color: '#78350F',
    fontWeight: '900',
  },
  obsDeleteBtn: {
    backgroundColor: '#FEF2F2',
    borderLeftWidth: 1.5,
    borderLeftColor: '#B91C1C',
    paddingHorizontal: 9,
    paddingVertical: 7,
  },
  obsDeleteText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#991B1B',
  },
  selectedObsCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#D97706',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  obsControlsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  miniStepper: {
    flex: 1,
    gap: 3,
  },
  miniLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: '#374151',
    textAlign: 'center',
  },
  miniStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  miniBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniBtnText: {
    fontSize: 19,
    fontWeight: '900',
    color: '#111827',
    lineHeight: 21,
  },
  angleBtn: {
    paddingHorizontal: 8,
    height: 34,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#1D4ED8',
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  angleBtnText: {
    fontSize: 13.5,
    fontWeight: '900',
    color: '#1E3A8A',
  },
  miniValue: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '900',
    color: '#111827',
    textAlign: 'center',
  },
  summaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#DCFCE7',
    borderWidth: 1.5,
    borderColor: '#166534',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  summaryCount: {
    fontSize: 14,
    fontWeight: '900',
    color: '#14532D',
  },
  summaryNotice: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '700',
    color: '#14532D',
  },
  canvasWrap: {
    flex: 1,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.985 }],
  },
});
