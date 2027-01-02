import React, { useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { AppearanceSettings } from '../types/appearance';
import type {
  LayoutResult,
  LayoutSettings,
  ReferenceLine,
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

type ActiveLineTarget = 'primary' | 'secondary';
type LineInputMode = 'edge' | 'draw';

export interface DirectionSpacingScreenProps {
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

const MIN_SPACING_M = 1;
const MAX_SPACING_M = 30;
const SPACING_STEP_M = 0.5;
const SNAP_THRESHOLD_M = 3.5;

function roundHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatInputNumber(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : value.toFixed(1).replace('.', ',');
}

function parseTurkishNumber(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!normalized) return null;
  const num = Number(normalized);
  if (!Number.isFinite(num)) return null;
  return num;
}

/**
 * "2. Yön ve Aralık" ekranı.
 * Üstte 1. ve 2. yaslanma hattı (kenar seçme veya sabit nişangâhlı çizgi çizme),
 * açı ince ayarı, dikim düzeni ve elle giriş destekli aralık kontrolleri bulunur.
 */
export function DirectionSpacingScreen({
  parcel,
  settings,
  layout,
  appearance,
  canUndo,
  onUndo,
  onUpdateSettings,
  onBack,
  fitKey,
}: DirectionSpacingScreenProps) {
  const [targetLine, setTargetLine] = useState<ActiveLineTarget>('primary');
  const [mode, setMode] = useState<LineInputMode>(() =>
    settings.primaryLine.type === 'line' ? 'draw' : 'edge'
  );
  const [magnetEnabled, setMagnetEnabled] = useState<boolean>(true);
  const [crosshairCenter, setCrosshairCenter] = useState<LocalPoint>({ x: 0, y: 0 });

  // Serbest doğru çizimi için geçici noktalar (1. nokta, 2. nokta)
  const [point1, setPoint1] = useState<LocalPoint | null>(null);
  const [point2, setPoint2] = useState<LocalPoint | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Elle yazılabilen aralık metin kutuları
  const [rowText, setRowText] = useState<string>(
    formatInputNumber(settings.rowSpacing)
  );
  const [treeText, setTreeText] = useState<string>(
    formatInputNumber(settings.treeSpacing)
  );

  useEffect(() => {
    setRowText(formatInputNumber(settings.rowSpacing));
  }, [settings.rowSpacing]);

  useEffect(() => {
    setTreeText(formatInputNumber(settings.treeSpacing));
  }, [settings.treeSpacing]);

  const outerEdges = useMemo(() => getOuterEdges(parcel), [parcel]);

  const activeLine: ReferenceLine =
    targetLine === 'primary' ? settings.primaryLine : settings.secondaryLine;

  const activeAngleDeg = activeLine.angleOffsetDeg ?? 0;

  // Mıknatıs açıksa nişangâh noktasını yakınındaki parsel köşesine/kenarına yapıştır.
  const snapResult = useMemo(() => {
    if (mode !== 'draw' || !magnetEnabled) {
      return { point: crosshairCenter, kind: 'none' as const };
    }
    return snapToParcelGeometry(crosshairCenter, parcel, SNAP_THRESHOLD_M);
  }, [mode, magnetEnabled, crosshairCenter, parcel]);

  const effectivePoint = snapResult.point;

  const switchTargetLine = (nextTarget: ActiveLineTarget) => {
    setTargetLine(nextTarget);
    const nextLine =
      nextTarget === 'primary' ? settings.primaryLine : settings.secondaryLine;
    setMode(nextLine.type === 'line' ? 'draw' : 'edge');
    setPoint1(null);
    setPoint2(null);
    setNotice(null);
  };

  const switchMode = (nextMode: LineInputMode) => {
    setMode(nextMode);
    setPoint1(null);
    setPoint2(null);
    setNotice(null);
  };

  const handleSelectEdge = (edgeIndex: number) => {
    onUpdateSettings((prev) => {
      const prevLine =
        targetLine === 'primary' ? prev.primaryLine : prev.secondaryLine;
      const updatedLine: ReferenceLine = {
        type: 'edge',
        edgeIndex,
        angleOffsetDeg: prevLine.angleOffsetDeg ?? 0,
      };
      return targetLine === 'primary'
        ? { ...prev, primaryLine: updatedLine }
        : { ...prev, secondaryLine: updatedLine };
    });
    setNotice(
      `${targetLine === 'primary' ? '1.' : '2.'} hat K${edgeIndex + 1} kenarına yaslandı.`
    );
  };

  const handleAdjustAngle = (deltaDeg: number) => {
    onUpdateSettings((prev) => {
      const prevLine =
        targetLine === 'primary' ? prev.primaryLine : prev.secondaryLine;
      const nextAngle = normalizeAngleOffset((prevLine.angleOffsetDeg ?? 0) + deltaDeg);
      const updatedLine: ReferenceLine = {
        ...prevLine,
        angleOffsetDeg: nextAngle,
      };
      return targetLine === 'primary'
        ? { ...prev, primaryLine: updatedLine }
        : { ...prev, secondaryLine: updatedLine };
    });
    setNotice(null);
  };

  const handleResetAngle = () => {
    onUpdateSettings((prev) => {
      const prevLine =
        targetLine === 'primary' ? prev.primaryLine : prev.secondaryLine;
      const updatedLine: ReferenceLine = { ...prevLine, angleOffsetDeg: 0 };
      return targetLine === 'primary'
        ? { ...prev, primaryLine: updatedLine }
        : { ...prev, secondaryLine: updatedLine };
    });
    setNotice('Açı ince ayarı sıfırlandı (0°).');
  };

  const handleSetPoint1 = () => {
    setPoint1({ x: effectivePoint.x, y: effectivePoint.y });
    setPoint2(null);
    setNotice('1. nokta kondu. Haritayı kaydırıp "2. Noktayı Koy" düğmesine basın.');
  };

  const handleSetPoint2 = () => {
    if (!point1) return;
    if (Math.hypot(effectivePoint.x - point1.x, effectivePoint.y - point1.y) < 0.5) {
      setNotice('2. nokta 1. noktaya çok yakın. Haritayı biraz daha kaydırın.');
      return;
    }
    setPoint2({ x: effectivePoint.x, y: effectivePoint.y });
    setNotice('2. nokta kondu. Hattı uygulamak için "Bu Hattı Kullan" düğmesine basın.');
  };

  const handleApplyDrawnLine = () => {
    if (!point1 || !point2) return;
    onUpdateSettings((prev) => {
      const prevLine =
        targetLine === 'primary' ? prev.primaryLine : prev.secondaryLine;
      const nextLine: ReferenceLine = {
        type: 'line',
        start: { x: point1.x, y: point1.y },
        end: { x: point2.x, y: point2.y },
        angleOffsetDeg: prevLine.angleOffsetDeg ?? 0,
      };
      return targetLine === 'primary'
        ? { ...prev, primaryLine: nextLine }
        : { ...prev, secondaryLine: nextLine };
    });
    setNotice(
      `${targetLine === 'primary' ? '1.' : '2.'} yaslanma hattı çizilen doğruya ayarlandı.`
    );
    setPoint1(null);
    setPoint2(null);
  };

  const commitRowSpacing = (raw: string) => {
    const parsed = parseTurkishNumber(raw);
    if (parsed === null || parsed <= 0) {
      setRowText(formatInputNumber(settings.rowSpacing));
      return;
    }
    const clamped = clamp(Math.round(parsed * 10) / 10, MIN_SPACING_M, MAX_SPACING_M);
    onUpdateSettings((prev) => ({ ...prev, rowSpacing: clamped }));
    setRowText(formatInputNumber(clamped));
  };

  const commitTreeSpacing = (raw: string) => {
    const parsed = parseTurkishNumber(raw);
    if (parsed === null || parsed <= 0) {
      setTreeText(formatInputNumber(settings.treeSpacing));
      return;
    }
    const clamped = clamp(Math.round(parsed * 10) / 10, MIN_SPACING_M, MAX_SPACING_M);
    onUpdateSettings((prev) => ({ ...prev, treeSpacing: clamped }));
    setTreeText(formatInputNumber(clamped));
  };

  const adjustRowSpacing = (delta: number) => {
    onUpdateSettings((prev) => ({
      ...prev,
      rowSpacing: clamp(roundHalf(prev.rowSpacing + delta), MIN_SPACING_M, MAX_SPACING_M),
    }));
  };

  const adjustTreeSpacing = (delta: number) => {
    onUpdateSettings((prev) => ({
      ...prev,
      treeSpacing: clamp(
        roundHalf(prev.treeSpacing + delta),
        MIN_SPACING_M,
        MAX_SPACING_M
      ),
    }));
  };

  const draftPoints: LocalPoint[] = [];
  if (point1) draftPoints.push(point1);
  if (point2) draftPoints.push(point2);

  const highlightedEdgeIndex =
    mode === 'edge' && activeLine.type === 'edge' ? activeLine.edgeIndex : null;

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
          2. Yön ve Aralık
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

      {/* ÜST KONTROL PANELİ (klavye açıldığında kapanmaması için üst yarıda) */}
      <View style={styles.controlsArea}>
        {/* 1) DİKİM DÜZENİ VE ARALIKLAR (elle giriş + [-]/[+]) */}
        <View style={styles.patternRow}>
          <Pressable
            style={[
              styles.patternBtn,
              settings.pattern === 'rectangular' && styles.patternBtnActive,
            ]}
            onPress={() =>
              onUpdateSettings((prev) => ({ ...prev, pattern: 'rectangular' }))
            }
          >
            <Text
              style={[
                styles.patternBtnText,
                settings.pattern === 'rectangular' && styles.patternBtnTextActive,
              ]}
            >
              ▦ Kare / Dikdörtgen
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.patternBtn,
              settings.pattern === 'triangular' && styles.patternBtnActive,
            ]}
            onPress={() =>
              onUpdateSettings((prev) => ({ ...prev, pattern: 'triangular' }))
            }
          >
            <Text
              style={[
                styles.patternBtnText,
                settings.pattern === 'triangular' && styles.patternBtnTextActive,
              ]}
            >
              △ Üçgen / Şaşırtmalı
            </Text>
          </Pressable>
        </View>

        <View style={styles.spacingRow}>
          {/* Sıra Arası */}
          <View style={styles.spacingCard}>
            <Text style={styles.spacingLabel}>Sıra Arası (m)</Text>
            <View style={styles.spacingControls}>
              <Pressable
                accessibilityLabel="Sıra arasını azalt"
                style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
                onPress={() => adjustRowSpacing(-SPACING_STEP_M)}
              >
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <TextInput
                accessibilityLabel="Sıra arası mesafe girişi"
                style={styles.numberInput}
                value={rowText}
                onChangeText={setRowText}
                onBlur={() => commitRowSpacing(rowText)}
                onSubmitEditing={() => commitRowSpacing(rowText)}
                keyboardType="decimal-pad"
                returnKeyType="done"
                selectTextOnFocus
              />
              <Pressable
                accessibilityLabel="Sıra arasını artır"
                style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
                onPress={() => adjustRowSpacing(SPACING_STEP_M)}
              >
                <Text style={styles.stepBtnText}>＋</Text>
              </Pressable>
            </View>
          </View>

          {/* Sıra Üzeri */}
          <View style={styles.spacingCard}>
            <Text style={styles.spacingLabel}>Sıra Üzeri (m)</Text>
            <View style={styles.spacingControls}>
              <Pressable
                accessibilityLabel="Sıra üzerini azalt"
                style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
                onPress={() => adjustTreeSpacing(-SPACING_STEP_M)}
              >
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <TextInput
                accessibilityLabel="Sıra üzeri mesafe girişi"
                style={styles.numberInput}
                value={treeText}
                onChangeText={setTreeText}
                onBlur={() => commitTreeSpacing(treeText)}
                onSubmitEditing={() => commitTreeSpacing(treeText)}
                keyboardType="decimal-pad"
                returnKeyType="done"
                selectTextOnFocus
              />
              <Pressable
                accessibilityLabel="Sıra üzerini artır"
                style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
                onPress={() => adjustTreeSpacing(SPACING_STEP_M)}
              >
                <Text style={styles.stepBtnText}>＋</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* 2) 1. / 2. YASLANMA HATTI SEÇİCİ */}
        <View style={styles.lineTargetRow}>
          <Pressable
            style={[
              styles.lineTargetBtn,
              targetLine === 'primary' && styles.lineTargetBtnActive,
            ]}
            onPress={() => switchTargetLine('primary')}
          >
            <Text
              style={[
                styles.lineTargetText,
                targetLine === 'primary' && styles.lineTargetTextActive,
              ]}
            >
              1. Hat (Y1):{' '}
              {settings.primaryLine.type === 'edge'
                ? `K${settings.primaryLine.edgeIndex + 1}`
                : 'Çizgi'}
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.lineTargetBtn,
              targetLine === 'secondary' && styles.lineTargetBtnActive,
            ]}
            onPress={() => switchTargetLine('secondary')}
          >
            <Text
              style={[
                styles.lineTargetText,
                targetLine === 'secondary' && styles.lineTargetTextActive,
              ]}
            >
              2. Hat (Y2):{' '}
              {settings.secondaryLine.type === 'edge'
                ? `K${settings.secondaryLine.edgeIndex + 1}`
                : 'Çizgi'}
            </Text>
          </Pressable>
        </View>

        {/* Yöntem Seçici: Parsel Kenarı Seç / Çizgi Çiz */}
        <View style={styles.modeRow}>
          <Pressable
            style={[styles.modeBtn, mode === 'edge' && styles.modeBtnActive]}
            onPress={() => switchMode('edge')}
          >
            <Text
              style={[styles.modeText, mode === 'edge' && styles.modeTextActive]}
            >
              📏 Parsel Kenarı Seç
            </Text>
          </Pressable>
          <Pressable
            style={[styles.modeBtn, mode === 'draw' && styles.modeBtnActive]}
            onPress={() => switchMode('draw')}
          >
            <Text
              style={[styles.modeText, mode === 'draw' && styles.modeTextActive]}
            >
              ✚ Çizgi Çiz
            </Text>
          </Pressable>
        </View>

        {/* Kenar Seçim Çipleri */}
        {mode === 'edge' ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipScroll}
          >
            {outerEdges.map((edge) => {
              const isSelected =
                activeLine.type === 'edge' && activeLine.edgeIndex === edge.index;
              return (
                <Pressable
                  key={edge.label}
                  style={[styles.edgeChip, isSelected && styles.edgeChipSelected]}
                  onPress={() => handleSelectEdge(edge.index)}
                >
                  <Text
                    style={[
                      styles.edgeChipText,
                      isSelected && styles.edgeChipTextSelected,
                    ]}
                  >
                    {edge.label} ({formatMeterTr(Math.round(edge.lengthM * 2) / 2)})
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : (
          /* Serbest Çizgi Çizim Düğmeleri */
          <View style={styles.drawActionRow}>
            {!point1 ? (
              <Pressable
                style={({ pressed }) => [
                  styles.drawPrimaryBtn,
                  pressed && styles.pressed,
                ]}
                onPress={handleSetPoint1}
              >
                <Text style={styles.drawPrimaryText}>＋ 1. Noktayı Koy</Text>
              </Pressable>
            ) : !point2 ? (
              <Pressable
                style={({ pressed }) => [
                  styles.drawPrimaryBtn,
                  pressed && styles.pressed,
                ]}
                onPress={handleSetPoint2}
              >
                <Text style={styles.drawPrimaryText}>＋ 2. Noktayı Koy</Text>
              </Pressable>
            ) : (
              <Pressable
                style={({ pressed }) => [
                  styles.useLineBtn,
                  pressed && styles.pressed,
                ]}
                onPress={handleApplyDrawnLine}
              >
                <Text style={styles.useLineText}>✓ Bu Hattı Kullan</Text>
              </Pressable>
            )}

            {(point1 || point2) && (
              <Pressable
                style={({ pressed }) => [styles.cancelDrawBtn, pressed && styles.pressed]}
                onPress={() => {
                  setPoint1(null);
                  setPoint2(null);
                  setNotice('Çizgi sıfırlandı.');
                }}
              >
                <Text style={styles.cancelDrawText}>Sıfırla</Text>
              </Pressable>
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
        )}

        {/* Açı İnce Ayarı ([- 1°] / [+ 1°]) */}
        <View style={styles.angleBar}>
          <Text style={styles.angleBarLabel}>
            {targetLine === 'primary' ? '1. Hat' : '2. Hat'} Açı:
          </Text>
          <Pressable
            accessibilityLabel="Açıyı 1 derece azalt"
            style={({ pressed }) => [styles.angleBtn, pressed && styles.pressed]}
            onPress={() => handleAdjustAngle(-1)}
          >
            <Text style={styles.angleBtnText}>− 1°</Text>
          </Pressable>
          <Text style={styles.angleValue}>{formatAngleTr(activeAngleDeg)}</Text>
          <Pressable
            accessibilityLabel="Açıyı 1 derece artır"
            style={({ pressed }) => [styles.angleBtn, pressed && styles.pressed]}
            onPress={() => handleAdjustAngle(1)}
          >
            <Text style={styles.angleBtnText}>＋ 1°</Text>
          </Pressable>
          {activeAngleDeg !== 0 && (
            <Pressable
              style={({ pressed }) => [styles.angleResetBtn, pressed && styles.pressed]}
              onPress={handleResetAngle}
            >
              <Text style={styles.angleResetText}>0°</Text>
            </Pressable>
          )}
        </View>

        {/* Kısa Özet / Bilgi Şeridi */}
        <View style={styles.summaryBar}>
          <Text style={styles.summaryCount}>Ağaç: {layout.totalTrees}</Text>
          <Text style={styles.summaryNotice} numberOfLines={1}>
            {notice ??
              (mode === 'draw' && snapResult.kind !== 'none'
                ? snapResult.kind === 'vertex'
                  ? 'Mıknatıs: Köşeye yapıştı'
                  : 'Mıknatıs: Kenara yapıştı'
                : mode === 'draw'
                  ? 'Haritayı kaydırıp nişangâhla 2 nokta koyun.'
                  : 'Seçilen hat sadece doğrultuyu belirler.')}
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
          showCrosshair={mode === 'draw'}
          onCenterChange={setCrosshairCenter}
          highlightedEdgeIndex={highlightedEdgeIndex}
          showEdgeLabels={mode === 'edge'}
          snappedPoint={
            mode === 'draw' && magnetEnabled && snapResult.kind !== 'none'
              ? snapResult.point
              : null
          }
          draftPoints={mode === 'draw' ? draftPoints : undefined}
          draftShape={mode === 'draw' ? 'line' : null}
          draftCursorPoint={mode === 'draw' && point1 && !point2 ? effectivePoint : null}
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
  controlsArea: {
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 6,
    gap: 6,
  },
  patternRow: {
    flexDirection: 'row',
    gap: 6,
  },
  patternBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#B45309',
    backgroundColor: '#FFFBEB',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  patternBtnActive: {
    backgroundColor: '#B45309',
    borderColor: '#78350F',
  },
  patternBtnText: {
    fontSize: 13.5,
    fontWeight: '900',
    color: '#92400E',
  },
  patternBtnTextActive: {
    color: '#FFFFFF',
  },
  spacingRow: {
    flexDirection: 'row',
    gap: 6,
  },
  spacingCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.8,
    borderColor: '#111827',
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 5,
    gap: 3,
  },
  spacingLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: '#374151',
    textAlign: 'center',
  },
  spacingControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  stepBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: 20,
    fontWeight: '900',
    color: '#111827',
    lineHeight: 22,
  },
  numberInput: {
    flex: 1,
    minWidth: 44,
    height: 36,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#374151',
    backgroundColor: '#F9FAFB',
    fontSize: 16,
    fontWeight: '900',
    color: '#111827',
    textAlign: 'center',
    paddingVertical: 0,
    paddingHorizontal: 4,
  },
  lineTargetRow: {
    flexDirection: 'row',
    gap: 6,
  },
  lineTargetBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#1D4ED8',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  lineTargetBtnActive: {
    backgroundColor: '#1D4ED8',
    borderColor: '#1E3A8A',
  },
  lineTargetText: {
    fontSize: 13.5,
    fontWeight: '900',
    color: '#1E3A8A',
  },
  lineTargetTextActive: {
    color: '#FFFFFF',
  },
  modeRow: {
    flexDirection: 'row',
    gap: 6,
  },
  modeBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: '#374151',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeBtnActive: {
    backgroundColor: '#111827',
    borderColor: '#111827',
  },
  modeText: {
    fontSize: 13.5,
    fontWeight: '900',
    color: '#111827',
  },
  modeTextActive: {
    color: '#FFFFFF',
  },
  chipScroll: {
    gap: 6,
    paddingVertical: 2,
  },
  edgeChip: {
    minHeight: 38,
    paddingHorizontal: 11,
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
    fontSize: 13.5,
    fontWeight: '800',
    color: '#111827',
  },
  edgeChipTextSelected: {
    color: '#FFFFFF',
  },
  drawActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  drawPrimaryBtn: {
    flex: 1,
    minWidth: 135,
    minHeight: 42,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#052E16',
    backgroundColor: '#166534',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  drawPrimaryText: {
    fontSize: 14.5,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  useLineBtn: {
    flex: 1,
    minWidth: 135,
    minHeight: 42,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#172554',
    backgroundColor: '#1E3A8A',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  useLineText: {
    fontSize: 14.5,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  cancelDrawBtn: {
    minHeight: 42,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#B91C1C',
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelDrawText: {
    fontSize: 13.5,
    fontWeight: '900',
    color: '#991B1B',
  },
  magnetBtn: {
    minHeight: 42,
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
    fontSize: 13,
    fontWeight: '900',
  },
  magnetTextOn: {
    color: '#1E3A8A',
  },
  magnetTextOff: {
    color: '#374151',
  },
  angleBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.8,
    borderColor: '#1D4ED8',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    gap: 6,
  },
  angleBarLabel: {
    fontSize: 13.5,
    fontWeight: '900',
    color: '#1E3A8A',
  },
  angleBtn: {
    minWidth: 58,
    height: 36,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#1D4ED8',
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  angleBtnText: {
    fontSize: 14.5,
    fontWeight: '900',
    color: '#1E3A8A',
  },
  angleValue: {
    flex: 1,
    fontSize: 16,
    fontWeight: '900',
    color: '#111827',
    textAlign: 'center',
  },
  angleResetBtn: {
    height: 34,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#6B7280',
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  angleResetText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#374151',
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
