import React, { useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import type { Parcel } from '../types/parcel';
import { parseParcelGeoJson } from '../utils/geojson';
import { mergeAdjacentParcels } from '../utils/mergeParcels';
import { SAMPLE_PARCEL_GEOJSON } from '../utils/sampleParcel';
import { computeParcelAreaM2 } from '../utils/snap';

/** Seçim listesinde tutulan tek bir parsel kaydı. */
export interface PickedParcelItem {
  id: string;
  label: string;
  subLabel: string;
  areaM2: number;
  sourceName: string;
  parcel: Parcel;
}

export interface ParcelPickerScreenProps {
  selectedItems: PickedParcelItem[];
  onSelectedItemsChange: (items: PickedParcelItem[]) => void;
  /** Tek parsel veya birleştirilmiş parsel plana uygulandığında çağrılır. */
  onApplyParcel: (parcel: Parcel, parcelLabels: string[], parcelKey: string) => void;
  onBack: () => void;
}

function buildItemLabel(parcel: Parcel, fallbackIndex: number): string {
  const ada =
    parcel.properties.ada !== undefined && parcel.properties.ada !== null
      ? String(parcel.properties.ada).trim()
      : '';
  const parsel =
    parcel.properties.parsel !== undefined && parcel.properties.parsel !== null
      ? String(parcel.properties.parsel).trim()
      : '';
  if (ada && parsel) return `Ada ${ada} / Parsel ${parsel}`;
  if (parsel) return `Parsel ${parsel}`;
  return `${fallbackIndex}. Parsel`;
}

function buildItemSubLabel(parcel: Parcel): string {
  const parts: string[] = [];
  if (parcel.properties.il) parts.push(String(parcel.properties.il).trim());
  if (parcel.properties.ilce) parts.push(String(parcel.properties.ilce).trim());
  if (parcel.properties.mahalle) parts.push(String(parcel.properties.mahalle).trim());
  return parts.filter(Boolean).join(' / ');
}

function formatAreaTr(areaM2: number): string {
  const rounded = Math.round(areaM2);
  const decare = areaM2 / 1000;
  return `${rounded.toLocaleString('tr-TR')} m² (${decare.toFixed(1).replace('.', ',')} dönüm)`;
}

/** Tek bir GeoJSON metnindeki tüm Feature öğelerini ayrı parsel kayıtlarına ayırır. */
function parseGeoJsonToItems(
  rawText: string,
  sourceName: string,
  startIndex: number
): PickedParcelItem[] {
  const parsed: unknown = JSON.parse(rawText.trim());
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`"${sourceName}" geçerli bir GeoJSON nesnesi değil.`);
  }

  const root = parsed as Record<string, unknown>;
  const now = Date.now();

  if (root.type === 'FeatureCollection' && Array.isArray(root.features)) {
    if (root.features.length === 0) {
      throw new Error(`"${sourceName}" dosyasında hiç parsel bulunamadı.`);
    }
    return root.features.map((feature, idx) => {
      const parcel = parseParcelGeoJson(feature);
      return {
        id: `p-${now}-${startIndex + idx}-${Math.random().toString(36).slice(2, 6)}`,
        label: buildItemLabel(parcel, startIndex + idx + 1),
        subLabel: buildItemSubLabel(parcel),
        areaM2: computeParcelAreaM2(parcel),
        sourceName,
        parcel,
      };
    });
  }

  const parcel = parseParcelGeoJson(parsed);
  return [
    {
      id: `p-${now}-${startIndex}-${Math.random().toString(36).slice(2, 6)}`,
      label: buildItemLabel(parcel, startIndex + 1),
      subLabel: buildItemSubLabel(parcel),
      areaM2: computeParcelAreaM2(parcel),
      sourceName,
      parcel,
    },
  ];
}

function createSampleItem(): PickedParcelItem {
  const parcel = parseParcelGeoJson(SAMPLE_PARCEL_GEOJSON);
  return {
    id: 'sample-142-8',
    label: buildItemLabel(parcel, 1),
    subLabel: buildItemSubLabel(parcel),
    areaM2: computeParcelAreaM2(parcel),
    sourceName: 'Yerleşik Örnek Parsel',
    parcel,
  };
}

function extractCompactLabel(parcel: Parcel, fallback: string): string {
  const ada =
    parcel.properties.ada !== undefined && parcel.properties.ada !== null
      ? String(parcel.properties.ada).trim()
      : '';
  const parsel =
    parcel.properties.parsel !== undefined && parcel.properties.parsel !== null
      ? String(parcel.properties.parsel).trim()
      : '';
  if (ada && parsel) return `${ada}/${parsel}`;
  if (parsel) return `Parsel ${parsel}`;
  return fallback;
}

/**
 * Üstten dizilimli TKGM GeoJSON parsel seçme ve bitişik parsel birleştirme ekranı.
 */
export function ParcelPickerScreen({
  selectedItems,
  onSelectedItemsChange,
  onApplyParcel,
  onBack,
}: ParcelPickerScreenProps) {
  const [busy, setBusy] = useState(false);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const handlePickFiles = async () => {
    setWarningMessage(null);
    setInfoMessage(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'application/geo+json', '*/*'],
        multiple: true,
        copyToCacheDirectory: true,
      });

      if (result.canceled || result.assets.length === 0) {
        return;
      }

      setBusy(true);
      const added: PickedParcelItem[] = [];
      let nextIdx = selectedItems.length;

      for (const asset of result.assets) {
        const text = asset.file
          ? await asset.file.text()
          : await new File(asset.uri).text();
        const fileName = asset.name || 'parsel.geojson';
        const itemsFromFile = parseGeoJsonToItems(text, fileName, nextIdx);
        added.push(...itemsFromFile);
        nextIdx += itemsFromFile.length;
      }

      const nextList = [...selectedItems, ...added];
      onSelectedItemsChange(nextList);

      if (added.length === 1) {
        setInfoMessage(`1 parsel eklendi: ${added[0].label}.`);
      } else {
        setInfoMessage(
          `${added.length} parsel listeye eklendi. Bitişik parselleri tek sınırda birleştirmek için "Parselleri Birleştir" düğmesine basın.`
        );
      }
    } catch (err) {
      setWarningMessage(
        err instanceof Error
          ? err.message
          : 'GeoJSON dosyası okunurken bir hata oluştu.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveItem = (id: string) => {
    setWarningMessage(null);
    setInfoMessage(null);
    onSelectedItemsChange(selectedItems.filter((item) => item.id !== id));
  };

  const handleResetToSample = () => {
    setWarningMessage(null);
    const sampleItem = createSampleItem();
    onSelectedItemsChange([sampleItem]);
    onApplyParcel(
      sampleItem.parcel,
      [extractCompactLabel(sampleItem.parcel, sampleItem.label)],
      'sample-142-8'
    );
    setInfoMessage('Yerleşik örnek parsel yüklendi.');
  };

  const handleUseSingleParcel = () => {
    if (selectedItems.length !== 1) return;
    setWarningMessage(null);
    const single = selectedItems[0];
    onApplyParcel(
      single.parcel,
      [extractCompactLabel(single.parcel, single.label)],
      single.id
    );
  };

  const handleMergeAndApply = () => {
    if (selectedItems.length < 2) return;
    setWarningMessage(null);
    setInfoMessage(null);
    setBusy(true);

    try {
      const merged = mergeAdjacentParcels(selectedItems.map((item) => item.parcel));
      if (!merged.ok) {
        setWarningMessage(merged.warning);
        return;
      }

      onApplyParcel(
        merged.parcel,
        merged.parcelLabels,
        `merged-${Date.now()}`
      );
    } catch (err) {
      setWarningMessage(
        err instanceof Error
          ? err.message
          : 'Parseller birleştirilirken bir hata oluştu.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <StatusBar barStyle="dark-content" />

      {/* Üst Başlık */}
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
          Parsel Seçimi
        </Text>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator
      >
        {/* Üst Eylem Düğmeleri */}
        <View style={styles.actionsCard}>
          <Text style={styles.leadText}>
            TKGM&apos;den indirdiğiniz bir veya birden fazla GeoJSON (.geojson / .json) dosyasını seçin. Tek dosyada birden çok parsel varsa hepsi ayrı listelenir.
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="GeoJSON Dosyası Seç"
            disabled={busy}
            style={({ pressed }) => [
              styles.bigBtn,
              styles.primaryBtn,
              pressed && styles.pressed,
            ]}
            onPress={handlePickFiles}
          >
            {busy ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.primaryBtnText}>📂 GeoJSON Dosyası Seç</Text>
            )}
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Örnek Parsele Dön"
            disabled={busy}
            style={({ pressed }) => [
              styles.bigBtn,
              styles.sampleBtn,
              pressed && styles.pressed,
            ]}
            onPress={handleResetToSample}
          >
            <Text style={styles.sampleBtnText}>↺ Örnek Parsele Dön</Text>
          </Pressable>
        </View>

        {/* Bitişik Olmayan Parsel / Hata Uyarısı (iri, yüksek kontrastlı) */}
        {warningMessage && (
          <View accessibilityRole="alert" style={styles.warningBox}>
            <Text style={styles.warningTitle}>⚠ UYARI — İŞLEM YAPILAMADI</Text>
            <Text style={styles.warningText}>{warningMessage}</Text>
          </View>
        )}

        {/* Bilgi Bildirimi */}
        {infoMessage && (
          <View style={styles.infoBox}>
            <Text style={styles.infoText}>{infoMessage}</Text>
          </View>
        )}

        {/* Seçili Parseller Listesi */}
        <View style={styles.listHeaderRow}>
          <Text style={styles.sectionTitle}>
            Seçili Parseller ({selectedItems.length})
          </Text>
          {selectedItems.length > 0 && (
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [styles.clearAllBtn, pressed && styles.pressed]}
              onPress={() => {
                setWarningMessage(null);
                setInfoMessage(null);
                onSelectedItemsChange([]);
              }}
            >
              <Text style={styles.clearAllText}>Listeyi Temizle</Text>
            </Pressable>
          )}
        </View>

        {selectedItems.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Henüz parsel seçili değil</Text>
            <Text style={styles.emptyText}>
              Yukarıdaki &quot;GeoJSON Dosyası Seç&quot; düğmesiyle dosya ekleyin veya &quot;Örnek Parsele Dön&quot; ile deneme parselini yükleyin.
            </Text>
          </View>
        ) : (
          <View style={styles.listWrap}>
            {selectedItems.map((item, idx) => (
              <View key={item.id} style={styles.parcelCard}>
                <View style={styles.parcelCardInfo}>
                  <Text style={styles.parcelIndexBadge}>#{idx + 1}</Text>
                  <View style={styles.parcelCardTexts}>
                    <Text style={styles.parcelLabel}>{item.label}</Text>
                    {item.subLabel ? (
                      <Text style={styles.parcelSub}>{item.subLabel}</Text>
                    ) : null}
                    <Text style={styles.parcelMeta}>
                      Alan: {formatAreaTr(item.areaM2)}
                    </Text>
                    <Text style={styles.parcelSource} numberOfLines={1}>
                      Kaynak: {item.sourceName}
                    </Text>
                  </View>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.label} parselini çıkar`}
                  style={({ pressed }) => [
                    styles.removeBtn,
                    pressed && styles.pressed,
                  ]}
                  onPress={() => handleRemoveItem(item.id)}
                >
                  <Text style={styles.removeBtnText}>✕ Çıkar</Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {/* Tek veya Çoklu Uygulama Düğmesi */}
        {selectedItems.length === 1 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Bu Parseli Plana Yükle"
            style={({ pressed }) => [
              styles.bigBtn,
              styles.applyBtn,
              pressed && styles.pressed,
            ]}
            onPress={handleUseSingleParcel}
          >
            <Text style={styles.applyBtnText}>✓ Bu Parseli Plana Yükle</Text>
          </Pressable>
        )}

        {selectedItems.length > 1 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Parselleri Birleştir"
            disabled={busy}
            style={({ pressed }) => [
              styles.bigBtn,
              styles.mergeBtn,
              pressed && styles.pressed,
            ]}
            onPress={handleMergeAndApply}
          >
            {busy ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.mergeBtnText}>
                ⊕ Parselleri Birleştir ({selectedItems.length})
              </Text>
            )}
          </Pressable>
        )}
      </ScrollView>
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
    gap: 10,
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: 2,
    borderBottomColor: '#111827',
    backgroundColor: '#FFFFFF',
  },
  backBtn: {
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#111827',
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtnText: {
    fontSize: 16,
    fontWeight: '900',
    color: '#1E3A8A',
  },
  headerTitle: {
    flex: 1,
    fontSize: 21,
    fontWeight: '900',
    color: '#111827',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 12,
    gap: 12,
    paddingBottom: 32,
  },
  actionsCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#111827',
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  leadText: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 23,
    color: '#1F2937',
  },
  bigBtn: {
    minHeight: 54,
    borderRadius: 12,
    borderWidth: 2,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtn: {
    backgroundColor: '#1E3A8A',
    borderColor: '#172554',
  },
  primaryBtnText: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  sampleBtn: {
    backgroundColor: '#FFFBEB',
    borderColor: '#B45309',
  },
  sampleBtnText: {
    fontSize: 17,
    fontWeight: '900',
    color: '#92400E',
  },
  warningBox: {
    backgroundColor: '#991B1B',
    borderWidth: 3,
    borderColor: '#450A0A',
    borderRadius: 12,
    padding: 16,
    gap: 6,
  },
  warningTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FEF08A',
  },
  warningText: {
    fontSize: 17,
    fontWeight: '800',
    lineHeight: 25,
    color: '#FFFFFF',
  },
  infoBox: {
    backgroundColor: '#EFF6FF',
    borderWidth: 2,
    borderColor: '#1D4ED8',
    borderRadius: 10,
    padding: 12,
  },
  infoText: {
    fontSize: 16,
    fontWeight: '800',
    lineHeight: 22,
    color: '#1E3A8A',
  },
  listHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 19,
    fontWeight: '900',
    color: '#111827',
  },
  clearAllBtn: {
    minHeight: 38,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#B91C1C',
    backgroundColor: '#FEF2F2',
    justifyContent: 'center',
  },
  clearAllText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#991B1B',
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#9CA3AF',
    borderStyle: 'dashed',
    borderRadius: 12,
    padding: 18,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: '#111827',
  },
  emptyText: {
    fontSize: 15.5,
    fontWeight: '600',
    lineHeight: 22,
    color: '#374151',
  },
  listWrap: {
    gap: 10,
  },
  parcelCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#111827',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  parcelCardInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  parcelIndexBadge: {
    minWidth: 36,
    paddingVertical: 4,
    paddingHorizontal: 6,
    borderRadius: 8,
    backgroundColor: '#111827',
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
    textAlign: 'center',
  },
  parcelCardTexts: {
    flex: 1,
    gap: 2,
  },
  parcelLabel: {
    fontSize: 18.5,
    fontWeight: '900',
    color: '#111827',
  },
  parcelSub: {
    fontSize: 15,
    fontWeight: '700',
    color: '#374151',
  },
  parcelMeta: {
    fontSize: 15,
    fontWeight: '800',
    color: '#166534',
  },
  parcelSource: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6B7280',
  },
  removeBtn: {
    minHeight: 46,
    minWidth: 82,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#B91C1C',
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeBtnText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#991B1B',
  },
  applyBtn: {
    backgroundColor: '#166534',
    borderColor: '#052E16',
    marginTop: 4,
  },
  applyBtnText: {
    fontSize: 18,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  mergeBtn: {
    backgroundColor: '#166534',
    borderColor: '#052E16',
    marginTop: 4,
  },
  mergeBtnText: {
    fontSize: 19,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.985 }],
  },
});
