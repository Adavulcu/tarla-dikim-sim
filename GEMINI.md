# Ağaç Dikim Yerleşim Uygulaması — Proje Kuralları (MVP)

## Amaç
TKGM'den indirilen GeoJSON parsel sınırı içine, belirlenen bir yaslanma
hattına paralel ve dik hatlar oluşturarak kesişim noktalarına dikilecek
ağaçları sade bir 2D planda göstermek.

## Teknoloji ve Kod Stili
- Mobil uygulama: React Native (Expo) + TypeScript.
- Gereksiz kütüphane ekleme; sade, okunabilir ve küçük dosyalar üret.
- Her adımda yalnızca görevde istenen parçayı yaz; önemli mantığı kısa Türkçe yorumlarla açıkla.

## Girdiler
- Parsel dosyası: TKGM GeoJSON (`.geojson` / `.json`), `[boylam, enlem]` (WGS84).
  Deneme için yerleşik 1 adet örnek parsel.
- Yaslanma hattı:
  1. Parselin seçilen bir kenarı.
  2. Kullanıcının iki noktayla çizdiği serbest doğru.
- Dikim parametreleri:
  - Sıra arası mesafe (metre)
  - Sıra üzeri mesafe (metre)
  - Parsel sınırından çekme payı (metre)
  - Düzen tipi: Dikdörtgen/Kare veya Üçgen (şaşırtmalı)

## Hesaplama Kuralları
1. GeoJSON koordinatları parsel merkezine göre yerel düzlemde metreye `(x, y)` çevrilir.
2. Parsel sınırından içeri doğru çekme payı uygulanarak geçerli dikim alanı bulunur.
3. Yaslanma hattı yerel eksenin yönü kabul edilir; bu hatta paralel ve dik
   ızgara hatları oluşturulur (üçgen düzende ardışık sıralar yarım sıra üzeri kaydırılır).
4. Geçerli dikim alanı içinde kalan kesişim noktaları ağaç konumu olarak işaretlenir.

## Arayüz İlkeleri
- Sade, yüksek kontrastlı açık zemin; gereksiz süsleme yok.
- Tuvalde katmanlar: parsel sınırı, kesikli çekme payı, vurgulu yaslanma hattı,
  ince dikim hatları, kesişimlerde ağaç sembolü.
- Alt çubuk: `Kenar Seç`, `Çizgi Çiz`, `Ayarlar`.
- Üst özet şeridi: toplam ağaç sayısı, sıra mesafeleri ve aktif yaslanma hattı.
