import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { ParcelCanvas } from './components/ParcelCanvas';
import {
  ShareSidePanel,
  type SidePanelView,
} from './components/ShareSidePanel';
import {
  DEFAULT_APPEARANCE_SETTINGS,
  loadAppearanceSettings,
  saveAppearanceSettings,
  type AppearanceSettings,
} from './types/appearance';
import type { LayoutResult, LayoutSettings } from './types/layout';
import type { Parcel } from './types/parcel';
import type { SavedPlan } from './types/savedPlan';
import { parseParcelGeoJson } from './utils/geojson';
import { calculateLayout, findBestOffset } from './utils/layout';
import { mergeAdjacentParcels } from './utils/mergeParcels';
import { SAMPLE_PARCEL_GEOJSON } from './utils/sampleParcel';

type ActiveScreen = 'main' | 'boundary' | 'direction';

interface PlanSnapshot {
  parcel: Parcel;
  parcelLabels: string[];
  parcelKey: string;
  settings: LayoutSettings;
}

const MIN_SPACING_M = 1;
const MAX_SPACING_M = 30;
const SPACING_STEP_M = 0.5;
const MIN_SETBACK_M = 0;
const MAX_SETBACK_M = 30;
const SETBACK_STEP_M = 0.5;

function roundHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatMeterValue(value: number): string {
  return Number.isInteger(value)
    ? `${value} m`
    : `${value.toFixed(1).replace('.', ',')} m`;
}

function extractParcelLabels(parcel: Parcel): string[] {
  const merged = parcel.properties.birlesikParseller;
  if (Array.isArray(merged)) {
    const cleaned = merged
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
    if (cleaned.length > 0) return cleaned;
  }

  const ada =
    parcel.properties.ada !== undefined && parcel.properties.ada !== null
      ? String(parcel.properties.ada).trim()
      : '';
  const parsel =
    parcel.properties.parsel !== undefined && parcel.properties.parsel !== null
      ? String(parcel.properties.parsel).trim()
      : '';

  if (ada && parsel) return [`${ada}/${parsel}`];
  if (parsel) return [`Parsel ${parsel}`];
  return ['Örnek Parsel'];
}

function formatParcelTitle(parcel: Parcel, labels: string[]): string {
  if (labels.length > 1) {
    return `${labels.length} Parsel (${labels.slice(0, 2).join(', ')}${labels.length > 2 ? '…' : ''})`;
  }
  const ada =
    parcel.properties.ada !== undefined && parcel.properties.ada !== null
      ? String(parcel.properties.ada).trim()
      : '';
  const parsel =
    parcel.properties.parsel !== undefined && parcel.properties.parsel !== null
      ? String(parcel.properties.parsel).trim()
      : '';

  if (ada && parsel) return `Ada ${ada} / Parsel ${parsel}`;
  return labels[0] ?? 'Parsel';
}

/**
 * Verilen parselde birbirine paralel olmayan ilk iki dış kenar indeksini bulur.
 * Böylece yeni dosya yüklendiğinde yaslanma hatları daima geçerli kesişim üretir.
 */
function pickDefaultReferenceEdges(parcel: Parcel): [number, number] {
  const outer = parcel.localPolygons[0]?.outer ?? [];
  const count = outer.length;
  if (count < 3) return [0, 1];

  const edgeDir = (idx: number) => {
    const a = outer[idx];
    const b = outer[(idx + 1) % count];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    return len > 1e-6 ? { x: dx / len, y: dy / len } : { x: 0, y: 0 };
  };

  const d0 = edgeDir(0);
  for (let i = 1; i < count; i++) {
    const di = edgeDir(i);
    const crossVal = Math.abs(d0.x * di.y - d0.y * di.x);
    if (crossVal > 0.15) {
      return [0, i];
    }
  }
  return [0, 1];
}

function createInitialState(): PlanSnapshot {
  const parcel = parseParcelGeoJson(SAMPLE_PARCEL_GEOJSON);
  const [primaryEdge, secondaryEdge] = pickDefaultReferenceEdges(parcel);
  return {
    parcel,
    parcelLabels: extractParcelLabels(parcel),
    parcelKey: 'sample-142-8',
    settings: {
      primaryLine: { type: 'edge', edgeIndex: primaryEdge },
      secondaryLine: { type: 'edge', edgeIndex: secondaryEdge },
      pattern: 'rectangular',
      rowSpacing: 6,
      treeSpacing: 5,
      setbacks: { defaultMargin: 3 },
      obstacles: [],
      offset: { rowOffset: 0, treeOffset: 0 },
    },
  };
}

function cloneSettings(settings: LayoutSettings): LayoutSettings {
  return {
    ...settings,
    setbacks: {
      defaultMargin: settings.setbacks.defaultMargin,
      byEdge: settings.setbacks.byEdge
        ? { ...settings.setbacks.byEdge }
        : undefined,
    },
    obstacles: settings.obstacles ? [...settings.obstacles] : [],
    offset: { ...settings.offset },
  };
}

const EMPTY_LAYOUT: LayoutResult = {
  lines: [],
  trees: [],
  totalTrees: 0,
  offset: { rowOffset: 0, treeOffset: 0 },
};

/**
 * Ağaç Dikim Planlayıcı ana ekranı.
 * Kontroller ekranın üst yarısında, 2D parsel tuvali alt kısımda konumlanır;
 * sayısal ayarlar klavye açmadan [-] ve [+] düğmeleriyle yapılır.
 */
export default function App() {
  const [current, setCurrent] = useState<PlanSnapshot>(createInitialState);
  const [history, setHistory] = useState<PlanSnapshot[]>([]);
  const [appearance, setAppearance] = useState<AppearanceSettings>(
    DEFAULT_APPEARANCE_SETTINGS
  );
  const [activeScreen, setActiveScreen] = useState<ActiveScreen>('main');
  const [panelVisible, setPanelVisible] = useState(false);
  const [panelInitialView, setPanelInitialView] =
    useState<SidePanelView>('menu');
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [infoBanner, setInfoBanner] = useState<string | null>(null);

  // Kayıtlı görünüm ve renk ayarlarını başlangıçta cihazdan yükle.
  useEffect(() => {
    void loadAppearanceSettings().then(setAppearance);
  }, []);

  const handleAppearanceChange = useCallback((next: AppearanceSettings) => {
    setAppearance(next);
    void saveAppearanceSettings(next).catch(() => {
      // Depolama hatasında mevcut oturumdaki görünüm yine çalışmaya devam eder.
    });
  }, []);

  // Yerleşim motoru her parametre değişiminde anında yeniden hesaplar.
  const { layout, layoutError } = useMemo(() => {
    try {
      return {
        layout: calculateLayout(current.parcel, current.settings),
        layoutError: null as string | null,
      };
    } catch (err) {
      return {
        layout: EMPTY_LAYOUT,
        layoutError:
          err instanceof Error ? err.message : 'Yerleşim hesaplanamadı.',
      };
    }
  }, [current.parcel, current.settings]);

  const parcelTitle = useMemo(
    () => formatParcelTitle(current.parcel, current.parcelLabels),
    [current.parcel, current.parcelLabels]
  );

  // Her ayarı değiştirmeden önce "Geri Al" yığınına mevcut durumu ekler.
  const updateSettings = useCallback(
    (updater: (prev: LayoutSettings) => LayoutSettings) => {
      setCurrent((prev) => {
        setHistory((prevHistory) => [...prevHistory.slice(-24), prev]);
        return {
          ...prev,
          settings: updater(cloneSettings(prev.settings)),
        };
      });
      setInfoBanner(null);
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistory((prevHistory) => {
      if (prevHistory.length === 0) return prevHistory;
      const previous = prevHistory[prevHistory.length - 1];
      setCurrent(previous);
      setInfoBanner('Son değişiklik geri alındı.');
      return prevHistory.slice(0, -1);
    });
  }, []);

  const handleAdjustRowSpacing = (delta: number) => {
    updateSettings((prev) => ({
      ...prev,
      rowSpacing: clamp(
        roundHalf(prev.rowSpacing + delta),
        MIN_SPACING_M,
        MAX_SPACING_M
      ),
    }));
  };

  const handleAdjustTreeSpacing = (delta: number) => {
    updateSettings((prev) => ({
      ...prev,
      treeSpacing: clamp(
        roundHalf(prev.treeSpacing + delta),
        MIN_SPACING_M,
        MAX_SPACING_M
      ),
    }));
  };

  const handleTogglePattern = () => {
    updateSettings((prev) => ({
      ...prev,
      pattern: prev.pattern === 'rectangular' ? 'triangular' : 'rectangular',
    }));
  };

  const handleAdjustSetback = (delta: number) => {
    updateSettings((prev) => ({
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

  // Doğrultuları sabit tutarak en çok ağaç sığdıran kaydırma ofsetini bulur.
  const handleFindBestOffset = () => {
    if (isOptimizing) return;
    setIsOptimizing(true);
    setInfoBanner('En iyi konum aranıyor...');

    setTimeout(() => {
      try {
        const previousCount = layout.totalTrees;
        const bestOffset = findBestOffset(current.parcel, current.settings);
        const optimizedLayout = calculateLayout(current.parcel, {
          ...current.settings,
          offset: bestOffset,
        });

        setHistory((prevHistory) => [...prevHistory.slice(-24), current]);
        setCurrent((prev) => ({
          ...prev,
          settings: {
            ...cloneSettings(prev.settings),
            offset: bestOffset,
          },
        }));

        const diff = optimizedLayout.totalTrees - previousCount;
        if (diff > 0) {
          setInfoBanner(
            `En iyi konum bulundu: ${optimizedLayout.totalTrees} ağaç (+${diff} ağaç).`
          );
        } else {
          setInfoBanner(
            `Mevcut konum zaten en iyisi: ${optimizedLayout.totalTrees} ağaç.`
          );
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Otomatik kaydırma sırasında hata oluştu.';
        setInfoBanner(null);
        Alert.alert('Hesaplama Hatası', msg);
      } finally {
        setIsOptimizing(false);
      }
    }, 20);
  };

  // TKGM GeoJSON dosyası seçimi (çoklu bitişik parsel birleştirme destekli).
  const handlePickParcel = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'application/geo+json', '*/*'],
        multiple: true,
        copyToCacheDirectory: true,
      });

      if (result.canceled || result.assets.length === 0) {
        return;
      }

      const rawContents: string[] = [];
      for (const asset of result.assets) {
        if (asset.file) {
          rawContents.push(await asset.file.text());
        } else {
          const localFile = new File(asset.uri);
          rawContents.push(await localFile.text());
        }
      }

      let nextParcel: Parcel;
      let nextLabels: string[];

      if (rawContents.length > 1) {
        const merged = mergeAdjacentParcels(rawContents);
        if (!merged.ok) {
          Alert.alert('Bitişik Olmayan Parsel', merged.warning);
          return;
        }
        nextParcel = merged.parcel;
        nextLabels = merged.parcelLabels;
      } else {
        const parsed = parseParcelGeoJson(rawContents[0]);
        nextParcel = parsed;
        nextLabels = extractParcelLabels(parsed);
      }

      const [primaryEdge, secondaryEdge] = pickDefaultReferenceEdges(nextParcel);
      setHistory((prevHistory) => [...prevHistory.slice(-24), current]);
      setCurrent({
        parcel: nextParcel,
        parcelLabels: nextLabels,
        parcelKey: `parcel-${Date.now()}`,
        settings: {
          ...cloneSettings(current.settings),
          primaryLine: { type: 'edge', edgeIndex: primaryEdge },
          secondaryLine: { type: 'edge', edgeIndex: secondaryEdge },
          setbacks: { defaultMargin: current.settings.setbacks.defaultMargin },
          obstacles: [],
          offset: { rowOffset: 0, treeOffset: 0 },
        },
      });
      setInfoBanner(
        `Parsel yüklendi: ${formatParcelTitle(nextParcel, nextLabels)}.`
      );
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'GeoJSON dosyası okunurken bir hata oluştu.';
      Alert.alert('Parsel Okunamadı', message);
    }
  };

  const handleLoadSavedPlan = (plan: SavedPlan) => {
    setHistory((prevHistory) => [...prevHistory.slice(-24), current]);
    setCurrent((prev) => ({
      ...prev,
      settings: {
        primaryLine: plan.planting.primaryLine,
        secondaryLine: plan.planting.secondaryLine,
        pattern: plan.planting.pattern,
        rowSpacing: plan.planting.rowSpacing,
        treeSpacing: plan.planting.treeSpacing,
        setbacks: {
          defaultMargin: plan.setbacks.defaultMargin,
          byEdge: plan.setbacks.byEdge
            ? { ...plan.setbacks.byEdge }
            : undefined,
        },
        obstacles: [...plan.obstacles],
        offset: { ...plan.result.offset },
      },
    }));
    setInfoBanner(`Kayıt yüklendi: ${plan.title}.`);
  };

  const openSidePanel = (targetView: SidePanelView) => {
    setPanelInitialView(targetView);
    setPanelVisible(true);
  };

  // Yer tutucu ekranlar ("1. Sınır ve Engel" ve "2. Yön ve Aralık").
  if (activeScreen === 'boundary' || activeScreen === 'direction') {
    const isBoundary = activeScreen === 'boundary';
    return (
      <View style={styles.root}>
        <StatusBar barStyle="dark-content" />
        <View style={styles.placeholderHeader}>
          <Pressable
            style={({ pressed }) => [
              styles.backToPlanBtn,
              pressed && styles.btnPressed,
            ]}
            onPress={() => setActiveScreen('main')}
          >
            <Text style={styles.backToPlanText}>← Plana Dön</Text>
          </Pressable>
          <Text style={styles.placeholderTitle}>
            {isBoundary ? '1. Sınır ve Engel' : '2. Yön ve Aralık'}
          </Text>
        </View>

        <View style={styles.placeholderBody}>
          <View style={styles.placeholderCard}>
            <Text style={styles.placeholderCardTitle}>
              {isBoundary
                ? 'Sınır ve Engel Düzenleme'
                : 'Yaslanma Hatları ve Açı İnce Ayarı'}
            </Text>
            <Text style={styles.placeholderCardText}>
              {isBoundary
                ? 'Bu bölümde her parsel kenarı için ayrı çekme payı tanımlayabilecek ve sabit orta nişangâh (+) ile parsel içine daire, dikdörtgen veya çok köşeli engel çizebileceksiniz.'
                : 'Bu bölümde 1. ve 2. yaslanma hatlarını parsel kenarından seçebilecek veya sabit orta nişangâh (+) ile serbest doğru çizip [- 1°] / [+ 1°] düğmeleriyle açı ince ayarı yapabileceksiniz.'}
            </Text>
            <View style={styles.placeholderHintBox}>
              <Text style={styles.placeholderHintText}>
                Nişangâhlı düzenleme bir sonraki adımda bu ekrana eklenecek.
                Şimdilik üstteki kontrollerden sıra arası, sıra üzeri, düzen ve
                genel çekme payını değiştirebilirsiniz.
              </Text>
            </View>
          </View>
        </View>
      </View>
    );
  }

  const patternShortLabel =
    current.settings.pattern === 'triangular'
      ? 'Üçgen (Şaşırtmalı)'
      : 'Kare / Dikdörtgen';

  return (
    <View style={styles.root}>
      <StatusBar barStyle="dark-content" />

      {/* 1) ÜST BAR: Parsel Seç, Parsel Başlığı, Kayıtlar */}
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Parsel Seç"
          style={({ pressed }) => [
            styles.topBarButton,
            pressed && styles.btnPressed,
          ]}
          onPress={handlePickParcel}
        >
          <Text style={styles.topBarButtonText}>📂 Parsel Seç</Text>
        </Pressable>

        <View style={styles.parcelTitleWrap}>
          <Text style={styles.parcelTitleText} numberOfLines={1}>
            {parcelTitle}
          </Text>
          {current.parcel.properties.ilce ? (
            <Text style={styles.parcelSubText} numberOfLines={1}>
              {current.parcel.properties.il
                ? `${current.parcel.properties.il} / `
                : ''}
              {current.parcel.properties.ilce}
            </Text>
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kayıtlar"
          style={({ pressed }) => [
            styles.topBarButton,
            styles.recordsButton,
            pressed && styles.btnPressed,
          ]}
          onPress={() => openSidePanel('saved')}
        >
          <Text style={[styles.topBarButtonText, styles.recordsButtonText]}>
            🗂️ Kayıtlar
          </Text>
        </Pressable>
      </View>

      {/* 2) 2x2 NUMARALI ANA DÜĞMELER */}
      <View style={styles.grid2x2}>
        <View style={styles.gridRow}>
          <Pressable
            style={({ pressed }) => [
              styles.mainStepBtn,
              pressed && styles.btnPressed,
            ]}
            onPress={() => setActiveScreen('boundary')}
          >
            <Text style={styles.mainStepBtnText}>1. Sınır ve Engel</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              styles.mainStepBtn,
              pressed && styles.btnPressed,
            ]}
            onPress={() => setActiveScreen('direction')}
          >
            <Text style={styles.mainStepBtnText}>2. Yön ve Aralık</Text>
          </Pressable>
        </View>

        <View style={styles.gridRow}>
          <Pressable
            style={({ pressed }) => [
              styles.mainStepBtn,
              styles.optimizeBtn,
              pressed && styles.btnPressed,
            ]}
            disabled={isOptimizing}
            onPress={handleFindBestOffset}
          >
            {isOptimizing ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={[styles.mainStepBtnText, styles.optimizeBtnText]}>
                3. En İyiyi Bul
              </Text>
            )}
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              styles.mainStepBtn,
              styles.shareBtn,
              pressed && styles.btnPressed,
            ]}
            onPress={() => openSidePanel('menu')}
          >
            <Text style={[styles.mainStepBtnText, styles.shareBtnText]}>
              4. Kaydet / PDF
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 3) KLAVYESİZ [-] / [+] ADIM DÜĞMELERİ ŞERİDİ */}
      <View style={styles.stepperSection}>
        <View style={styles.stepperRow}>
          {/* Sıra Arası */}
          <View style={styles.stepperCard}>
            <Text style={styles.stepperLabel}>Sıra Arası</Text>
            <View style={styles.stepperControls}>
              <Pressable
                accessibilityLabel="Sıra arasını azalt"
                style={({ pressed }) => [
                  styles.stepBtn,
                  pressed && styles.btnPressed,
                ]}
                onPress={() => handleAdjustRowSpacing(-SPACING_STEP_M)}
              >
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <Text style={styles.stepperValue}>
                {formatMeterValue(current.settings.rowSpacing)}
              </Text>
              <Pressable
                accessibilityLabel="Sıra arasını artır"
                style={({ pressed }) => [
                  styles.stepBtn,
                  pressed && styles.btnPressed,
                ]}
                onPress={() => handleAdjustRowSpacing(SPACING_STEP_M)}
              >
                <Text style={styles.stepBtnText}>＋</Text>
              </Pressable>
            </View>
          </View>

          {/* Sıra Üzeri */}
          <View style={styles.stepperCard}>
            <Text style={styles.stepperLabel}>Sıra Üzeri</Text>
            <View style={styles.stepperControls}>
              <Pressable
                accessibilityLabel="Sıra üzerini azalt"
                style={({ pressed }) => [
                  styles.stepBtn,
                  pressed && styles.btnPressed,
                ]}
                onPress={() => handleAdjustTreeSpacing(-SPACING_STEP_M)}
              >
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <Text style={styles.stepperValue}>
                {formatMeterValue(current.settings.treeSpacing)}
              </Text>
              <Pressable
                accessibilityLabel="Sıra üzerini artır"
                style={({ pressed }) => [
                  styles.stepBtn,
                  pressed && styles.btnPressed,
                ]}
                onPress={() => handleAdjustTreeSpacing(SPACING_STEP_M)}
              >
                <Text style={styles.stepBtnText}>＋</Text>
              </Pressable>
            </View>
          </View>
        </View>

        <View style={styles.stepperRow}>
          {/* Düzen Seçici */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Dikim düzeni: ${patternShortLabel}`}
            style={({ pressed }) => [
              styles.stepperCard,
              styles.patternToggleCard,
              pressed && styles.btnPressed,
            ]}
            onPress={handleTogglePattern}
          >
            <Text style={styles.stepperLabel}>Düzen (Dokun Değiştir)</Text>
            <Text style={styles.patternToggleValue} numberOfLines={1}>
              {current.settings.pattern === 'triangular' ? '△ ' : '▦ '}
              {patternShortLabel}
            </Text>
          </Pressable>

          {/* Genel Çekme Payı */}
          <View style={styles.stepperCard}>
            <Text style={styles.stepperLabel}>Genel Çekme Payı</Text>
            <View style={styles.stepperControls}>
              <Pressable
                accessibilityLabel="Genel çekme payını azalt"
                style={({ pressed }) => [
                  styles.stepBtn,
                  pressed && styles.btnPressed,
                ]}
                onPress={() => handleAdjustSetback(-SETBACK_STEP_M)}
              >
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <Text style={styles.stepperValue}>
                {formatMeterValue(current.settings.setbacks.defaultMargin)}
              </Text>
              <Pressable
                accessibilityLabel="Genel çekme payını artır"
                style={({ pressed }) => [
                  styles.stepBtn,
                  pressed && styles.btnPressed,
                ]}
                onPress={() => handleAdjustSetback(SETBACK_STEP_M)}
              >
                <Text style={styles.stepBtnText}>＋</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>

      {/* 4) TOPLAM AĞAÇ SAYISI ve GERİ AL SATIRI */}
      <View style={styles.totalRow}>
        <View style={styles.totalBadge}>
          <Text style={styles.totalText}>TOPLAM: {layout.totalTrees} AĞAÇ</Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Geri Al"
          disabled={history.length === 0}
          style={({ pressed }) => [
            styles.undoBtn,
            history.length === 0 && styles.undoBtnDisabled,
            pressed && history.length > 0 && styles.btnPressed,
          ]}
          onPress={handleUndo}
        >
          <Text
            style={[
              styles.undoBtnText,
              history.length === 0 && styles.undoBtnTextDisabled,
            ]}
          >
            ↩ Geri Al
          </Text>
        </Pressable>
      </View>

      {/* Hata veya bilgi bildirimi */}
      {(layoutError || infoBanner) && (
        <Pressable
          style={[
            styles.banner,
            layoutError ? styles.bannerError : styles.bannerInfo,
          ]}
          onPress={() => setInfoBanner(null)}
        >
          <Text
            style={[
              styles.bannerText,
              layoutError ? styles.bannerErrorText : styles.bannerInfoText,
            ]}
            numberOfLines={2}
          >
            {layoutError ?? infoBanner}
          </Text>
        </Pressable>
      )}

      {/* 5) ALTTA 2D SVG PARSEL TUVALİ */}
      <View style={styles.canvasContainer}>
        <ParcelCanvas
          parcel={current.parcel}
          settings={current.settings}
          layout={layout}
          appearance={appearance}
          fitKey={current.parcelKey}
        />
      </View>

      {/* 6) SAĞDAN AÇILAN KAYIT / PDF / GÖRÜNÜM YAN PANELİ */}
      <ShareSidePanel
        visible={panelVisible}
        initialView={panelInitialView}
        parcel={current.parcel}
        parcelTitle={parcelTitle}
        parcelLabels={current.parcelLabels}
        settings={current.settings}
        layout={layout}
        appearance={appearance}
        onAppearanceChange={handleAppearanceChange}
        onLoadSavedPlan={handleLoadSavedPlan}
        onClose={() => setPanelVisible(false)}
      />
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
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingHorizontal: 10,
    paddingBottom: 6,
  },
  topBarButton: {
    minHeight: 42,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordsButton: {
    backgroundColor: '#EFF6FF',
    borderColor: '#1D4ED8',
  },
  topBarButtonText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#111827',
  },
  recordsButtonText: {
    color: '#1E3A8A',
  },
  parcelTitleWrap: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  parcelTitleText: {
    fontSize: 15.5,
    fontWeight: '900',
    color: '#111827',
    textAlign: 'center',
  },
  parcelSubText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4B5563',
    textAlign: 'center',
  },
  grid2x2: {
    paddingHorizontal: 10,
    gap: 6,
    marginBottom: 6,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 6,
  },
  mainStepBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  optimizeBtn: {
    backgroundColor: '#166534',
    borderColor: '#052E16',
  },
  shareBtn: {
    backgroundColor: '#1E3A8A',
    borderColor: '#172554',
  },
  mainStepBtnText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#111827',
    textAlign: 'center',
  },
  optimizeBtnText: {
    color: '#FFFFFF',
  },
  shareBtnText: {
    color: '#FFFFFF',
  },
  stepperSection: {
    paddingHorizontal: 10,
    gap: 6,
    marginBottom: 6,
  },
  stepperRow: {
    flexDirection: 'row',
    gap: 6,
  },
  stepperCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.8,
    borderColor: '#374151',
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 5,
    justifyContent: 'center',
  },
  patternToggleCard: {
    backgroundColor: '#FFFBEB',
    borderColor: '#B45309',
    alignItems: 'center',
  },
  stepperLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#374151',
    textAlign: 'center',
    marginBottom: 3,
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  stepBtn: {
    width: 38,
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
  stepperValue: {
    flex: 1,
    fontSize: 16,
    fontWeight: '900',
    color: '#111827',
    textAlign: 'center',
  },
  patternToggleValue: {
    fontSize: 14,
    fontWeight: '900',
    color: '#92400E',
    textAlign: 'center',
  },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    marginBottom: 6,
  },
  totalBadge: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#14532D',
    backgroundColor: '#DCFCE7',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  totalText: {
    fontSize: 19,
    fontWeight: '900',
    color: '#14532D',
    letterSpacing: 0.4,
  },
  undoBtn: {
    minWidth: 106,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  undoBtnDisabled: {
    borderColor: '#9CA3AF',
    backgroundColor: '#F3F4F6',
  },
  undoBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#111827',
  },
  undoBtnTextDisabled: {
    color: '#9CA3AF',
  },
  banner: {
    marginHorizontal: 10,
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1.5,
  },
  bannerInfo: {
    backgroundColor: '#EFF6FF',
    borderColor: '#1D4ED8',
  },
  bannerError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#B91C1C',
  },
  bannerText: {
    fontSize: 13.5,
    fontWeight: '800',
    textAlign: 'center',
  },
  bannerInfoText: {
    color: '#1E3A8A',
  },
  bannerErrorText: {
    color: '#991B1B',
  },
  canvasContainer: {
    flex: 1,
  },
  btnPressed: {
    opacity: 0.75,
    transform: [{ scale: 0.98 }],
  },
  placeholderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderBottomWidth: 2,
    borderBottomColor: '#111827',
    backgroundColor: '#FFFFFF',
  },
  backToPlanBtn: {
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backToPlanText: {
    fontSize: 16,
    fontWeight: '900',
    color: '#1E3A8A',
  },
  placeholderTitle: {
    flex: 1,
    fontSize: 20,
    fontWeight: '900',
    color: '#111827',
  },
  placeholderBody: {
    flex: 1,
    padding: 16,
  },
  placeholderCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#111827',
    borderRadius: 14,
    padding: 18,
    gap: 12,
  },
  placeholderCardTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: '#111827',
  },
  placeholderCardText: {
    fontSize: 17,
    fontWeight: '600',
    lineHeight: 25,
    color: '#1F2937',
  },
  placeholderHintBox: {
    backgroundColor: '#FFFBEB',
    borderWidth: 2,
    borderColor: '#B45309',
    borderRadius: 10,
    padding: 12,
  },
  placeholderHintText: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 22,
    color: '#92400E',
  },
});
