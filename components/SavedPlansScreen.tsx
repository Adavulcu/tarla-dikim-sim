import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SavedPlan } from '../types/savedPlan';
import { formatMeterTr } from '../utils/snap';
import { SAVED_PLANS_STORAGE_KEY, loadSavedPlans } from './ShareSidePanel';

export interface SavedPlansScreenProps {
  onLoadPlan: (plan: SavedPlan) => void;
  onBack: () => void;
}

function formatDateTr(iso: string): string {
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

function formatAreaShortTr(areaM2: number): string {
  if (!Number.isFinite(areaM2) || areaM2 <= 0) return '-';
  const decare = areaM2 / 1000;
  return `${Math.round(areaM2).toLocaleString('tr-TR')} m² (${decare.toFixed(1).replace('.', ',')} dönüm)`;
}

function formatParcelSummary(plan: SavedPlan): string {
  const labels = plan.parcel.parcelLabels.join(', ');
  if (plan.parcel.isMerged) {
    return `${plan.parcel.parcelCount} Parsel Birleşik (${labels})`;
  }
  return labels || 'Parsel';
}

function formatSetbackSummary(plan: SavedPlan): string {
  const base = `Genel ${formatMeterTr(plan.setbacks.defaultMargin)}`;
  const customCount = plan.setbacks.byEdge
    ? Object.keys(plan.setbacks.byEdge).length
    : 0;
  if (customCount > 0) {
    return `${base} (+${customCount} özel kenar)`;
  }
  return base;
}

/**
 * Üst bardaki "Kayıtlar" düğmesiyle açılan, AsyncStorage'da saklanan denemeleri
 * yan yana kıyaslanabilir büyük kartlarla gösteren ekran.
 */
export function SavedPlansScreen({ onLoadPlan, onBack }: SavedPlansScreenProps) {
  const [plans, setPlans] = useState<SavedPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshPlans = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await loadSavedPlans();
      setPlans(loaded);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshPlans();
  }, [refreshPlans]);

  // Yan yana kıyaslamada en yüksek ağaç sayısını vurgula.
  const maxTrees = useMemo(
    () => plans.reduce((max, p) => Math.max(max, p.result.totalTrees), 0),
    [plans]
  );

  const handleDelete = (plan: SavedPlan) => {
    Alert.alert(
      'Kaydı Sil',
      `"${plan.title}" (${plan.result.totalTrees} ağaç) kaydı cihazdan silinsin mi?`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Sil',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const updated = plans.filter((item) => item.id !== plan.id);
              await AsyncStorage.setItem(
                SAVED_PLANS_STORAGE_KEY,
                JSON.stringify(updated)
              );
              setPlans(updated);
              setNotice(`"${plan.title}" silindi.`);
            })();
          },
        },
      ]
    );
  };

  return (
    <View style={styles.root}>
      <StatusBar barStyle="dark-content" />

      {/* ÜST BAŞLIK */}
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
          Kayıtlı Denemeler ({plans.length})
        </Text>
      </View>

      {notice && (
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      )}

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#1E3A8A" />
          <Text style={styles.loadingText}>Kayıtlar yükleniyor...</Text>
        </View>
      ) : plans.length === 0 ? (
        <View style={styles.emptyWrap}>
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Henüz kayıtlı deneme yok</Text>
            <Text style={styles.emptyText}>
              Ana plandaki &quot;4. Kaydet / PDF&quot; panelinden &quot;Denemeyi Kaydet&quot; düğmesine basarak farklı düzen ve aralık denemelerini burada yan yana kıyaslayabilirsiniz.
            </Text>
          </View>
        </View>
      ) : (
        <ScrollView
          style={styles.verticalScroll}
          contentContainerStyle={styles.verticalContent}
        >
          <Text style={styles.compareHint}>
            ⇄ Kartları sağa-sola kaydırarak denemeleri yan yana kıyaslayabilirsiniz.
          </Text>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator
            contentContainerStyle={styles.cardsRow}
          >
            {plans.map((plan) => {
              const isBest = plans.length > 1 && plan.result.totalTrees === maxTrees;
              const diff = plan.result.totalTrees - maxTrees;
              const patternLabel =
                plan.planting.pattern === 'triangular'
                  ? 'Üçgen / Şaşırtmalı'
                  : 'Kare / Dikdörtgen';

              return (
                <View
                  key={plan.id}
                  style={[styles.planCard, isBest && styles.planCardBest]}
                >
                  {/* Başlık ve En İyi Rozeti */}
                  <View style={styles.cardHeader}>
                    <Text style={styles.cardTitle} numberOfLines={2}>
                      {plan.title}
                    </Text>
                    {isBest && (
                      <View style={styles.bestBadge}>
                        <Text style={styles.bestBadgeText}>★ En Çok</Text>
                      </View>
                    )}
                  </View>

                  {/* Toplam Ağaç Sayısı (büyük ve yüksek kontrastlı) */}
                  <View style={styles.treeCountBox}>
                    <Text style={styles.treeCountNumber}>
                      {plan.result.totalTrees}
                    </Text>
                    <View>
                      <Text style={styles.treeCountLabel}>TOPLAM AĞAÇ</Text>
                      {plans.length > 1 && (
                        <Text style={styles.treeDiffText}>
                          {diff === 0 ? 'En yüksek sonuç' : `${diff} ağaç fark`}
                        </Text>
                      )}
                    </View>
                  </View>

                  {/* Kıyaslama Detay Satırları */}
                  <View style={styles.detailList}>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Parsel</Text>
                      <Text style={styles.detailVal} numberOfLines={2}>
                        {formatParcelSummary(plan)}
                      </Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Alan</Text>
                      <Text style={styles.detailVal}>
                        {formatAreaShortTr(plan.parcel.totalAreaM2)}
                      </Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Düzen</Text>
                      <Text style={styles.detailVal}>{patternLabel}</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Sıra Arası / Üzeri</Text>
                      <Text style={styles.detailVal}>
                        {formatMeterTr(plan.planting.rowSpacing)} ×{' '}
                        {formatMeterTr(plan.planting.treeSpacing)}
                      </Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Çekme Payı</Text>
                      <Text style={styles.detailVal}>
                        {formatSetbackSummary(plan)}
                      </Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={styles.detailKey}>Engel Sayısı</Text>
                      <Text style={styles.detailVal}>
                        {plan.obstacles.length} adet
                      </Text>
                    </View>
                    <View style={[styles.detailRow, styles.detailRowLast]}>
                      <Text style={styles.detailKey}>Tarih</Text>
                      <Text style={styles.detailDate}>{formatDateTr(plan.savedAt)}</Text>
                    </View>
                  </View>

                  {/* Plana Yükle / Sil Düğmeleri */}
                  <View style={styles.cardActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${plan.title} kaydını plana yükle`}
                      style={({ pressed }) => [
                        styles.loadBtn,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => onLoadPlan(plan)}
                    >
                      <Text style={styles.loadBtnText}>✓ Plana Yükle</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${plan.title} kaydını sil`}
                      style={({ pressed }) => [
                        styles.deleteBtn,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => handleDelete(plan)}
                    >
                      <Text style={styles.deleteBtnText}>Sil</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        </ScrollView>
      )}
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
    fontSize: 19.5,
    fontWeight: '900',
    color: '#111827',
  },
  noticeBox: {
    marginHorizontal: 12,
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#166534',
    backgroundColor: '#DCFCE7',
  },
  noticeText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#14532D',
    textAlign: 'center',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 17,
    fontWeight: '800',
    color: '#1F2937',
  },
  emptyWrap: {
    flex: 1,
    padding: 16,
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#111827',
    borderRadius: 14,
    padding: 20,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: '#111827',
  },
  emptyText: {
    fontSize: 16.5,
    fontWeight: '600',
    lineHeight: 24,
    color: '#374151',
  },
  verticalScroll: {
    flex: 1,
  },
  verticalContent: {
    paddingVertical: 12,
    gap: 10,
    paddingBottom: 28,
  },
  compareHint: {
    paddingHorizontal: 14,
    fontSize: 14.5,
    fontWeight: '800',
    color: '#1E3A8A',
  },
  cardsRow: {
    paddingHorizontal: 12,
    gap: 12,
    alignItems: 'stretch',
  },
  planCard: {
    width: 282,
    backgroundColor: '#FFFFFF',
    borderWidth: 2.5,
    borderColor: '#111827',
    borderRadius: 14,
    padding: 14,
    gap: 10,
    justifyContent: 'space-between',
  },
  planCardBest: {
    borderColor: '#166534',
    backgroundColor: '#F0FDF4',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    flex: 1,
    fontSize: 19,
    fontWeight: '900',
    color: '#111827',
  },
  bestBadge: {
    backgroundColor: '#166534',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  bestBadgeText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  treeCountBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#DCFCE7',
    borderWidth: 2,
    borderColor: '#14532D',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  treeCountNumber: {
    fontSize: 32,
    fontWeight: '900',
    color: '#14532D',
  },
  treeCountLabel: {
    fontSize: 13.5,
    fontWeight: '900',
    color: '#14532D',
  },
  treeDiffText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#166534',
  },
  detailList: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
  },
  detailRow: {
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    gap: 2,
  },
  detailRowLast: {
    borderBottomWidth: 0,
  },
  detailKey: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#4B5563',
  },
  detailVal: {
    fontSize: 15.5,
    fontWeight: '900',
    color: '#111827',
  },
  detailDate: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#374151',
  },
  cardActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  loadBtn: {
    flex: 1,
    minHeight: 50,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#052E16',
    backgroundColor: '#166534',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  loadBtnText: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  deleteBtn: {
    minWidth: 74,
    minHeight: 50,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#B91C1C',
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  deleteBtnText: {
    fontSize: 15.5,
    fontWeight: '900',
    color: '#991B1B',
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.985 }],
  },
});
