import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import {
  BACKGROUND_COLOR_OPTIONS,
  ROW_LINE_COLOR_OPTIONS,
  TREE_COLOR_OPTIONS,
  VISIBILITY_TOGGLE_ITEMS,
  resetAppearanceSettings,
  type AppearanceSettings,
  type VisibilitySettings,
} from '../types/appearance';
import type { LayoutResult, LayoutSettings } from '../types/layout';
import type { LocalRing, Parcel } from '../types/parcel';
import type { SavedPlan } from '../types/savedPlan';
import {
  buildPlanPdfHtml,
  exportTreesToCsv,
  exportTreesToGeoJson,
} from '../utils/export';

/** Kaydedilen denemelerin cihazda saklandığı AsyncStorage anahtarı. */
export const SAVED_PLANS_STORAGE_KEY = 'tarla-dikim-sim:saved-plans:v1';

export type SidePanelView = 'menu' | 'export' | 'appearance' | 'saved';

export interface ShareSidePanelProps {
  visible: boolean;
  initialView?: SidePanelView;
  parcel: Parcel;
  parcelTitle: string;
  parcelLabels: string[];
  settings: LayoutSettings;
  layout: LayoutResult;
  appearance: AppearanceSettings;
  onAppearanceChange: (next: AppearanceSettings) => void;
  onLoadSavedPlan?: (plan: SavedPlan) => void;
  onClose: () => void;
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

function computeParcelAreaM2(parcel: Parcel): number {
  let total = 0;
  for (const poly of parcel.localPolygons) {
    let area = Math.abs(signedRingArea(poly.outer));
    for (const hole of poly.holes) {
      area -= Math.abs(signedRingArea(hole));
    }
    total += Math.max(0, area);
  }
  return total;
}

function formatDateShortTr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function sanitizeFileSlug(raw: string): string {
  const ascii = raw
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii.length > 0 ? ascii.slice(0, 32) : 'dikim-plani';
}

export async function loadSavedPlans(): Promise<SavedPlan[]> {
  try {
    const raw = await AsyncStorage.getItem(SAVED_PLANS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedPlan[]) : [];
  } catch {
    return [];
  }
}

async function persistSavedPlans(plans: SavedPlan[]): Promise<void> {
  await AsyncStorage.setItem(SAVED_PLANS_STORAGE_KEY, JSON.stringify(plans));
}

function buildPlanTitle(settings: LayoutSettings): string {
  const patternName =
    settings.pattern === 'triangular' ? 'Üçgen' : 'Dikdörtgen';
  return `${patternName} ${settings.rowSpacing}×${settings.treeSpacing} m`;
}

/**
 * Ekranın sağından açılan yüksek kontrastlı kayıt, paylaşım ve görünüm ayarları yan paneli.
 * Panel açıkken sol tarafta parsel tuvali görünmeye devam eder.
 */
export function ShareSidePanel({
  visible,
  initialView = 'menu',
  parcel,
  parcelTitle,
  parcelLabels,
  settings,
  layout,
  appearance,
  onAppearanceChange,
  onLoadSavedPlan,
  onClose,
}: ShareSidePanelProps) {
  const screenWidth = Dimensions.get('window').width;
  const panelWidth = Math.min(Math.max(screenWidth * 0.78, 280), 380);

  const slideAnim = useRef(new Animated.Value(panelWidth)).current;
  const backdropAnim = useRef(new Animated.Value(0)).current;
  const [rendered, setRendered] = useState(visible);

  const [view, setView] = useState<SidePanelView>(initialView);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [savedPlans, setSavedPlans] = useState<SavedPlan[]>([]);

  useEffect(() => {
    if (visible) {
      setRendered(true);
      setView(initialView);
      setStatusMessage(null);
      slideAnim.setValue(panelWidth);
      backdropAnim.setValue(0);

      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: 240,
          useNativeDriver: true,
        }),
        Animated.timing(backdropAnim, {
          toValue: 1,
          duration: 220,
          useNativeDriver: true,
        }),
      ]).start();

      void loadSavedPlans().then(setSavedPlans);
    } else if (rendered) {
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: panelWidth,
          duration: 200,
          useNativeDriver: true,
        }),
        Animated.timing(backdropAnim, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) {
          setRendered(false);
        }
      });
    }
  }, [visible, initialView, panelWidth, slideAnim, backdropAnim, rendered]);

  if (!rendered) {
    return null;
  }

  const shareLocalFile = async (
    fileName: string,
    content: string,
    mimeType: string,
    dialogTitle: string
  ) => {
    const sharingAvailable = await Sharing.isAvailableAsync();
    if (!sharingAvailable) {
      throw new Error('Bu cihazda dosya paylaşım özelliği kullanılamıyor.');
    }

    const file = new File(Paths.cache, fileName);
    file.create({ overwrite: true });
    await file.write(content);

    await Sharing.shareAsync(file.uri, {
      mimeType,
      dialogTitle,
    });
  };

  const handleSendPdf = async () => {
    setBusyAction('pdf');
    setStatusMessage(null);
    try {
      const html = buildPlanPdfHtml({
        parcel,
        settings,
        layout,
        title: `${parcelTitle} - Dikim Planı`,
        parcelLabels,
      });

      if (Platform.OS === 'web') {
        await Print.printAsync({ html });
        setStatusMessage({
          type: 'success',
          text: 'PDF yazdırma penceresi açıldı.',
        });
        return;
      }

      const { uri } = await Print.printToFileAsync({ html });
      const canShare = await Sharing.isAvailableAsync();
      if (!canShare) {
        setStatusMessage({
          type: 'success',
          text: 'PDF dosyası oluşturuldu ancak bu cihazda paylaşım açılamıyor.',
        });
        return;
      }

      await Sharing.shareAsync(uri, {
        mimeType: 'application/pdf',
        UTI: 'com.adobe.pdf',
        dialogTitle: 'Dikim Planı PDF Gönder',
      });
      setStatusMessage({
        type: 'success',
        text: 'PDF paylaşım penceresi açıldı.',
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'PDF oluşturulurken bir hata oluştu.';
      setStatusMessage({ type: 'error', text: message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportGeoJson = async () => {
    setBusyAction('geojson');
    setStatusMessage(null);
    try {
      const content = exportTreesToGeoJson(layout.trees, { pretty: true });
      const fileName = `${sanitizeFileSlug(parcelTitle)}-agaclar.geojson`;
      await shareLocalFile(
        fileName,
        content,
        'application/geo+json',
        'Ağaç Noktalarını GeoJSON Olarak Gönder'
      );
      setStatusMessage({
        type: 'success',
        text: `${layout.totalTrees} ağaç noktası GeoJSON olarak hazırlandı.`,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'GeoJSON dışa aktarılırken hata oluştu.';
      setStatusMessage({ type: 'error', text: message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportCsv = async () => {
    setBusyAction('csv');
    setStatusMessage(null);
    try {
      // Excel'de Türkçe başlıkların düzgün görünmesi için UTF-8 BOM eklenir.
      const content = exportTreesToCsv(layout.trees, { includeBom: true });
      const fileName = `${sanitizeFileSlug(parcelTitle)}-agaclar.csv`;
      await shareLocalFile(
        fileName,
        content,
        'text/csv',
        'Ağaç Noktalarını CSV Olarak Gönder'
      );
      setStatusMessage({
        type: 'success',
        text: `${layout.totalTrees} ağaç noktası CSV olarak hazırlandı.`,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'CSV dışa aktarılırken hata oluştu.';
      setStatusMessage({ type: 'error', text: message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSavePlan = async () => {
    setBusyAction('save');
    setStatusMessage(null);
    try {
      const nowIso = new Date().toISOString();
      const newPlan: SavedPlan = {
        id: `plan-${Date.now()}`,
        title: buildPlanTitle(settings),
        savedAt: nowIso,
        parcel: {
          isMerged: parcelLabels.length > 1,
          parcelCount: Math.max(parcelLabels.length, 1),
          parcelLabels,
          totalAreaM2: Math.round(computeParcelAreaM2(parcel)),
          il: parcel.properties.il,
          ilce: parcel.properties.ilce,
          mahalle: parcel.properties.mahalle,
          properties: parcel.properties,
        },
        setbacks: {
          defaultMargin: settings.setbacks.defaultMargin,
          byEdge: settings.setbacks.byEdge
            ? { ...settings.setbacks.byEdge }
            : undefined,
        },
        obstacles: settings.obstacles ? [...settings.obstacles] : [],
        planting: {
          primaryLine: settings.primaryLine,
          secondaryLine: settings.secondaryLine,
          pattern: settings.pattern,
          rowSpacing: settings.rowSpacing,
          treeSpacing: settings.treeSpacing,
        },
        result: {
          totalTrees: layout.totalTrees,
          offset: {
            rowOffset: layout.offset.rowOffset,
            treeOffset: layout.offset.treeOffset,
          },
        },
      };

      const existing = await loadSavedPlans();
      const updated = [newPlan, ...existing];
      await persistSavedPlans(updated);
      setSavedPlans(updated);
      setStatusMessage({
        type: 'success',
        text: `Kaydedildi: ${newPlan.title} (${layout.totalTrees} ağaç).`,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Deneme kaydedilirken hata oluştu.';
      setStatusMessage({ type: 'error', text: message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteSavedPlan = (plan: SavedPlan) => {
    Alert.alert(
      'Kaydı Sil',
      `"${plan.title}" (${plan.result.totalTrees} ağaç) kaydı silinsin mi?`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Sil',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const updated = savedPlans.filter((item) => item.id !== plan.id);
              await persistSavedPlans(updated);
              setSavedPlans(updated);
              setStatusMessage({
                type: 'success',
                text: `"${plan.title}" silindi.`,
              });
            })();
          },
        },
      ]
    );
  };

  const handleToggleVisibility = (key: keyof VisibilitySettings) => {
    onAppearanceChange({
      ...appearance,
      visibility: {
        ...appearance.visibility,
        [key]: !appearance.visibility[key],
      },
    });
  };

  const handleResetAppearance = async () => {
    setBusyAction('resetAppearance');
    setStatusMessage(null);
    try {
      const defaults = await resetAppearanceSettings();
      onAppearanceChange(defaults);
      setStatusMessage({
        type: 'success',
        text: 'Görünüm ayarları varsayılana döndürüldü.',
      });
    } catch {
      setStatusMessage({
        type: 'error',
        text: 'Varsayılan görünüm kaydedilemedi.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const viewTitle =
    view === 'appearance'
      ? 'Görünüm Ayarları'
      : view === 'export'
        ? 'GeoJSON / CSV Al'
        : view === 'saved'
          ? 'Kayıtlı Denemeler'
          : 'Kayıt ve Paylaşım';

  return (
    <View pointerEvents="box-none" style={styles.root}>
      {/* Soldaki yarı saydam örtü: parsel arka planda görünmeye devam eder */}
      <Animated.View
        style={[styles.backdrop, { opacity: backdropAnim }]}
        pointerEvents={visible ? 'auto' : 'none'}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Paneli kapat"
          onPress={onClose}
        />
      </Animated.View>

      <Animated.View
        style={[
          styles.panel,
          {
            width: panelWidth,
            transform: [{ translateX: slideAnim }],
          },
        ]}
      >
        {/* Panel Başlığı */}
        <View style={styles.header}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {viewTitle}
          </Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            {parcelTitle} • {layout.totalTrees} ağaç
          </Text>
        </View>

        {/* İşlem Bildirimi */}
        {statusMessage && (
          <View
            style={[
              styles.statusBox,
              statusMessage.type === 'success'
                ? styles.statusSuccess
                : styles.statusError,
            ]}
          >
            <Text
              style={[
                styles.statusText,
                statusMessage.type === 'success'
                  ? styles.statusSuccessText
                  : styles.statusErrorText,
              ]}
            >
              {statusMessage.text}
            </Text>
          </View>
        )}

        <ScrollView
          style={styles.scrollArea}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator
        >
          {/* 1) ANA MENÜ */}
          {view === 'menu' && (
            <View style={styles.buttonGroup}>
              <Pressable
                style={({ pressed }) => [
                  styles.bigButton,
                  styles.primaryActionButton,
                  pressed && styles.buttonPressed,
                ]}
                disabled={busyAction !== null}
                onPress={handleSendPdf}
              >
                {busyAction === 'pdf' ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.primaryActionIcon}>📄</Text>
                )}
                <View style={styles.buttonTextWrap}>
                  <Text style={styles.primaryActionText}>PDF Gönder</Text>
                  <Text style={styles.primaryActionHint}>
                    2D plan, ölçek ve ölçü özeti
                  </Text>
                </View>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.bigButton,
                  pressed && styles.buttonPressed,
                ]}
                disabled={busyAction !== null}
                onPress={() => {
                  setStatusMessage(null);
                  setView('export');
                }}
              >
                <Text style={styles.buttonIcon}>📊</Text>
                <View style={styles.buttonTextWrap}>
                  <Text style={styles.buttonText}>GeoJSON / CSV Al</Text>
                  <Text style={styles.buttonHint}>
                    Ağaç koordinatlarını dışa aktar
                  </Text>
                </View>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.bigButton,
                  pressed && styles.buttonPressed,
                ]}
                disabled={busyAction !== null}
                onPress={handleSavePlan}
              >
                {busyAction === 'save' ? (
                  <ActivityIndicator color="#111827" size="small" />
                ) : (
                  <Text style={styles.buttonIcon}>💾</Text>
                )}
                <View style={styles.buttonTextWrap}>
                  <Text style={styles.buttonText}>Denemeyi Kaydet</Text>
                  <Text style={styles.buttonHint}>
                    Kayıtlı deneme sayısı: {savedPlans.length}
                  </Text>
                </View>
              </Pressable>

              {savedPlans.length > 0 && (
                <Pressable
                  style={({ pressed }) => [
                    styles.bigButton,
                    styles.savedShortcutButton,
                    pressed && styles.buttonPressed,
                  ]}
                  onPress={() => {
                    setStatusMessage(null);
                    setView('saved');
                  }}
                >
                  <Text style={styles.buttonIcon}>🗂️</Text>
                  <View style={styles.buttonTextWrap}>
                    <Text style={styles.buttonText}>Kayıtlı Denemeler</Text>
                    <Text style={styles.buttonHint}>
                      Önceki denemeleri kıyasla ve aç
                    </Text>
                  </View>
                </Pressable>
              )}

              <Pressable
                style={({ pressed }) => [
                  styles.bigButton,
                  pressed && styles.buttonPressed,
                ]}
                onPress={() => {
                  setStatusMessage(null);
                  setView('appearance');
                }}
              >
                <Text style={styles.buttonIcon}>🎨</Text>
                <View style={styles.buttonTextWrap}>
                  <Text style={styles.buttonText}>Görünüm Ayarları</Text>
                  <Text style={styles.buttonHint}>
                    Çizgiler, renkler ve semboller
                  </Text>
                </View>
              </Pressable>
            </View>
          )}

          {/* 2) GEOJSON / CSV DIŞA AKTARIM */}
          {view === 'export' && (
            <View style={styles.buttonGroup}>
              <Text style={styles.sectionLead}>
                Toplam {layout.totalTrees} ağaç noktasını hangi biçimde paylaşmak
                istersiniz?
              </Text>

              <Pressable
                style={({ pressed }) => [
                  styles.bigButton,
                  styles.primaryActionButton,
                  pressed && styles.buttonPressed,
                ]}
                disabled={busyAction !== null}
                onPress={handleExportGeoJson}
              >
                {busyAction === 'geojson' ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.primaryActionIcon}>📍</Text>
                )}
                <View style={styles.buttonTextWrap}>
                  <Text style={styles.primaryActionText}>GeoJSON Gönder</Text>
                  <Text style={styles.primaryActionHint}>
                    Harita ve CBS programları için
                  </Text>
                </View>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.bigButton,
                  pressed && styles.buttonPressed,
                ]}
                disabled={busyAction !== null}
                onPress={handleExportCsv}
              >
                {busyAction === 'csv' ? (
                  <ActivityIndicator color="#111827" size="small" />
                ) : (
                  <Text style={styles.buttonIcon}>📋</Text>
                )}
                <View style={styles.buttonTextWrap}>
                  <Text style={styles.buttonText}>CSV Gönder</Text>
                  <Text style={styles.buttonHint}>
                    Excel ve tablo listesi için
                  </Text>
                </View>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.backButton,
                  pressed && styles.buttonPressed,
                ]}
                onPress={() => {
                  setStatusMessage(null);
                  setView('menu');
                }}
              >
                <Text style={styles.backButtonText}>← Geri</Text>
              </Pressable>
            </View>
          )}

          {/* 3) GÖRÜNÜM VE RENK AYARLARI */}
          {view === 'appearance' && (
            <View style={styles.appearanceContainer}>
              <Text style={styles.sectionTitle}>Katmanlar (Açık / Kapalı)</Text>
              {VISIBILITY_TOGGLE_ITEMS.map((item) => {
                const isOn = appearance.visibility[item.key];
                return (
                  <Pressable
                    key={item.key}
                    style={styles.toggleRow}
                    onPress={() => handleToggleVisibility(item.key)}
                  >
                    <Text style={styles.toggleLabel}>{item.label}</Text>
                    <View style={styles.switchWrap}>
                      <Text
                        style={[
                          styles.switchStateText,
                          isOn ? styles.switchOnText : styles.switchOffText,
                        ]}
                      >
                        {isOn ? 'Açık' : 'Kapalı'}
                      </Text>
                      <Switch
                        value={isOn}
                        onValueChange={() => handleToggleVisibility(item.key)}
                        trackColor={{ false: '#CBD5E1', true: '#16A34A' }}
                        thumbColor="#FFFFFF"
                      />
                    </View>
                  </Pressable>
                );
              })}

              <Text style={styles.sectionTitle}>Arka Plan Rengi</Text>
              <View style={styles.swatchGrid}>
                {BACKGROUND_COLOR_OPTIONS.map((option) => {
                  const selected = appearance.backgroundId === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      style={[
                        styles.swatchOption,
                        selected && styles.swatchOptionSelected,
                      ]}
                      onPress={() =>
                        onAppearanceChange({
                          ...appearance,
                          backgroundId: option.id,
                        })
                      }
                    >
                      <View
                        style={[
                          styles.swatchDot,
                          { backgroundColor: option.color },
                        ]}
                      />
                      <Text
                        style={[
                          styles.swatchLabel,
                          selected && styles.swatchLabelSelected,
                        ]}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.sectionTitle}>Ağaç Sembolü Rengi</Text>
              <View style={styles.swatchGrid}>
                {TREE_COLOR_OPTIONS.map((option) => {
                  const selected = appearance.treeColorId === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      style={[
                        styles.swatchOption,
                        selected && styles.swatchOptionSelected,
                      ]}
                      onPress={() =>
                        onAppearanceChange({
                          ...appearance,
                          treeColorId: option.id,
                        })
                      }
                    >
                      <View
                        style={[
                          styles.swatchDot,
                          { backgroundColor: option.color },
                        ]}
                      />
                      <Text
                        style={[
                          styles.swatchLabel,
                          selected && styles.swatchLabelSelected,
                        ]}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.sectionTitle}>Sıra Çizgisi Rengi</Text>
              <View style={styles.swatchGrid}>
                {ROW_LINE_COLOR_OPTIONS.map((option) => {
                  const selected = appearance.rowLineColorId === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      style={[
                        styles.swatchOption,
                        selected && styles.swatchOptionSelected,
                      ]}
                      onPress={() =>
                        onAppearanceChange({
                          ...appearance,
                          rowLineColorId: option.id,
                        })
                      }
                    >
                      <View
                        style={[
                          styles.swatchDot,
                          { backgroundColor: option.color },
                        ]}
                      />
                      <Text
                        style={[
                          styles.swatchLabel,
                          selected && styles.swatchLabelSelected,
                        ]}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Pressable
                style={({ pressed }) => [
                  styles.resetButton,
                  pressed && styles.buttonPressed,
                ]}
                disabled={busyAction !== null}
                onPress={handleResetAppearance}
              >
                <Text style={styles.resetButtonText}>
                  ↺ Varsayılan Görünüme Dön
                </Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.backButton,
                  pressed && styles.buttonPressed,
                ]}
                onPress={() => {
                  setStatusMessage(null);
                  setView('menu');
                }}
              >
                <Text style={styles.backButtonText}>← Geri</Text>
              </Pressable>
            </View>
          )}

          {/* 4) KAYITLI DENEMELER */}
          {view === 'saved' && (
            <View style={styles.buttonGroup}>
              {savedPlans.length === 0 ? (
                <View style={styles.emptySavedBox}>
                  <Text style={styles.emptySavedText}>
                    Henüz kaydedilmiş bir deneme yok.
                  </Text>
                  <Text style={styles.buttonHint}>
                    Ana menüden "Denemeyi Kaydet" düğmesine basarak farklı
                    denemeleri karşılaştırabilirsiniz.
                  </Text>
                </View>
              ) : (
                savedPlans.map((plan) => (
                  <View key={plan.id} style={styles.savedCard}>
                    <View style={styles.savedCardTop}>
                      <Text style={styles.savedCardTitle}>{plan.title}</Text>
                      <View style={styles.savedTreeBadge}>
                        <Text style={styles.savedTreeBadgeText}>
                          {plan.result.totalTrees} ağaç
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.savedCardMeta}>
                      Parsel: {plan.parcel.parcelLabels.join(', ')} • Çekme:{' '}
                      {plan.setbacks.defaultMargin} m
                    </Text>
                    <Text style={styles.savedCardDate}>
                      {formatDateShortTr(plan.savedAt)}
                    </Text>
                    <View style={styles.savedCardActions}>
                      {onLoadSavedPlan && (
                        <Pressable
                          style={({ pressed }) => [
                            styles.savedLoadBtn,
                            pressed && styles.buttonPressed,
                          ]}
                          onPress={() => {
                            onLoadSavedPlan(plan);
                            onClose();
                          }}
                        >
                          <Text style={styles.savedLoadBtnText}>
                            Bu Planı Yükle
                          </Text>
                        </Pressable>
                      )}
                      <Pressable
                        style={({ pressed }) => [
                          styles.savedDeleteBtn,
                          pressed && styles.buttonPressed,
                        ]}
                        onPress={() => handleDeleteSavedPlan(plan)}
                      >
                        <Text style={styles.savedDeleteBtnText}>Sil</Text>
                      </Pressable>
                    </View>
                  </View>
                ))
              )}

              <Pressable
                style={({ pressed }) => [
                  styles.backButton,
                  pressed && styles.buttonPressed,
                ]}
                onPress={() => {
                  setStatusMessage(null);
                  setView('menu');
                }}
              >
                <Text style={styles.backButtonText}>← Geri</Text>
              </Pressable>
            </View>
          )}
        </ScrollView>

        {/* Alt sabit kapatma düğmesi */}
        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Paneli Kapat"
            style={({ pressed }) => [
              styles.closeButton,
              pressed && styles.buttonPressed,
            ]}
            onPress={onClose}
          >
            <Text style={styles.closeButtonText}>✕ Paneli Kapat</Text>
          </Pressable>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 50,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.35)',
  },
  panel: {
    height: '100%',
    backgroundColor: '#FFFFFF',
    borderLeftWidth: 3,
    borderLeftColor: '#111827',
    shadowColor: '#000000',
    shadowOffset: { width: -4, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 14,
  },
  header: {
    paddingTop: Platform.OS === 'android' ? 38 : 48,
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 2,
    borderBottomColor: '#111827',
    backgroundColor: '#F8FAFC',
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#111827',
  },
  headerSubtitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#374151',
    marginTop: 2,
  },
  statusBox: {
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 2,
  },
  statusSuccess: {
    backgroundColor: '#F0FDF4',
    borderColor: '#15803D',
  },
  statusError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#B91C1C',
  },
  statusText: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 21,
  },
  statusSuccessText: {
    color: '#14532D',
  },
  statusErrorText: {
    color: '#7F1D1D',
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: 14,
    paddingBottom: 24,
  },
  buttonGroup: {
    gap: 10,
  },
  bigButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 62,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#FFFFFF',
  },
  primaryActionButton: {
    backgroundColor: '#166534',
    borderColor: '#052E16',
  },
  savedShortcutButton: {
    backgroundColor: '#EFF6FF',
    borderColor: '#1D4ED8',
  },
  buttonPressed: {
    opacity: 0.78,
    transform: [{ scale: 0.985 }],
  },
  buttonIcon: {
    fontSize: 24,
    width: 30,
    textAlign: 'center',
  },
  primaryActionIcon: {
    fontSize: 24,
    width: 30,
    textAlign: 'center',
  },
  buttonTextWrap: {
    flex: 1,
  },
  buttonText: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
  },
  buttonHint: {
    fontSize: 13,
    fontWeight: '600',
    color: '#4B5563',
    marginTop: 2,
  },
  primaryActionText: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  primaryActionHint: {
    fontSize: 13,
    fontWeight: '600',
    color: '#DCFCE7',
    marginTop: 2,
  },
  sectionLead: {
    fontSize: 16,
    fontWeight: '700',
    color: '#111827',
    lineHeight: 22,
    marginBottom: 4,
  },
  appearanceContainer: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#111827',
    marginTop: 10,
    marginBottom: 4,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 50,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
  },
  toggleLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#111827',
    flex: 1,
    paddingRight: 8,
  },
  switchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  switchStateText: {
    fontSize: 13,
    fontWeight: '800',
    minWidth: 42,
    textAlign: 'right',
  },
  switchOnText: {
    color: '#15803D',
  },
  switchOffText: {
    color: '#64748B',
  },
  swatchGrid: {
    gap: 6,
  },
  swatchOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 46,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  swatchOptionSelected: {
    borderColor: '#1D4ED8',
    backgroundColor: '#EFF6FF',
  },
  swatchDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#111827',
  },
  swatchLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1F2937',
  },
  swatchLabelSelected: {
    color: '#1E3A8A',
    fontWeight: '900',
  },
  resetButton: {
    marginTop: 12,
    minHeight: 50,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#B45309',
    backgroundColor: '#FFFBEB',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  resetButtonText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#92400E',
  },
  backButton: {
    marginTop: 6,
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#475569',
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backButtonText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1E293B',
  },
  emptySavedBox: {
    padding: 16,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    gap: 6,
  },
  emptySavedText: {
    fontSize: 17,
    fontWeight: '800',
    color: '#111827',
  },
  savedCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#FFFFFF',
    gap: 4,
  },
  savedCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  savedCardTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#111827',
    flex: 1,
  },
  savedTreeBadge: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1.5,
    borderColor: '#166534',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  savedTreeBadgeText: {
    fontSize: 14,
    fontWeight: '900',
    color: '#14532D',
  },
  savedCardMeta: {
    fontSize: 14,
    fontWeight: '700',
    color: '#374151',
  },
  savedCardDate: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#6B7280',
  },
  savedCardActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
  savedLoadBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 8,
    backgroundColor: '#166534',
    alignItems: 'center',
    justifyContent: 'center',
  },
  savedLoadBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  savedDeleteBtn: {
    minWidth: 68,
    minHeight: 42,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#B91C1C',
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  savedDeleteBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#991B1B',
  },
  footer: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
    borderTopWidth: 2,
    borderTopColor: '#111827',
    backgroundColor: '#F8FAFC',
  },
  closeButton: {
    minHeight: 54,
    borderRadius: 12,
    backgroundColor: '#111827',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButtonText: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FFFFFF',
  },
});
