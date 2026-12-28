# Ağaç Dikim Yerleşim Uygulaması — Proje Kuralları (MVP)

## Amaç
TKGM'den indirilen GeoJSON parsel sınırı içine, belirlenen iki yaslanma
hattının doğrultusuna göre dikim hatları oluşturup kesişim noktalarına
dikilecek ağaçları sade bir 2D planda göstermek ve paylaşılabilir çıktı üretmek.

## Teknoloji ve Kod Stili
- Mobil uygulama: React Native (Expo) + TypeScript.
- Gereksiz kütüphane ekleme; sade, okunabilir ve küçük dosyalar üret.
- Her adımda yalnızca görevde istenen parçayı yaz; önemli mantığı kısa Türkçe yorumlarla açıkla.

## Temel İşlevler (MVP)
1. Parsel girişi:
   - TKGM GeoJSON (`.geojson` / `.json`), `[boylam, enlem]` (WGS84).
   - Deneme için yerleşik 1 adet örnek parsel.
2. Kenar çekme payı:
   - Genel varsayılan değer girilebilir; kullanıcı her parsel kenarı için
     çekme payını ayrı ayrı değiştirebilir.
   - Çekme payı içinde kalan alana ağaç dikilmez.
3. Parsel içi engeller:
   - Kullanıcı su deposu, kuyu vb. görünmeyen engelleri parsel içine çizebilir
     ve her engel için ayrı çekme payı tanımlayabilir.
   - Engel ve engel çekme payı içine ağaç dikilmez.
4. Çift yaslanma hattı ve dikim düzeni:
   - Dikim ağı 2 yaslanma hattı ile tanımlanır; her hat parselin bir kenarı
     veya kullanıcının iki noktayla çizdiği serbest doğru olabilir.
   - Yaslanma hatları ilk sıranın zorunlu yeri değil, dikim hatlarının
     doğrultusunu belirler.
   - Standart dikim düzenleri (kare/dikdörtgen ve üçgen/şaşırtmalı),
     sıra arası ve sıra üzeri mesafelerle (metre) desteklenir.
5. Otomatik kaydırma:
   - İki yaslanma hattının doğrultusu sabit tutularak tüm hat ağı kaydırılır
     ve geçerli alana en çok ağaç sığdıran konum bulunur.
6. Kayıt ve dışa aktarma:
   - Aynı parsel için farklı denemeleri cihazda kaydetme ve kıyaslama.
   - Ağaç noktalarını GeoJSON ve CSV olarak dışa aktarma.
   - Uygulaması olmayan kişilerle paylaşılabilecek sade, anlaşılır PDF plan
     çıktısı (2D çizim, ölçek, kuzey yönü, ağaç sayısı ve ölçü özeti).

## Hesaplama Kuralları
1. GeoJSON koordinatları parsel merkezine göre yerel düzlemde metreye `(x, y)` çevrilir.
2. Geçerli dikim alanı = parsel içi − kenar çekme payları − engel ve engel çekme payları.
3. İki yaslanma hattının doğrultusunda dikim hatları üretilir; yalnızca geçerli
   dikim alanı içinde kalan kesişim noktaları ağaç konumu olarak işaretlenir.

## Görsel İlkeler
- Sade, yüksek kontrastlı açık zemin; gereksiz süsleme yok.
- Dikim hatları görünür olmalı ve kesişim noktalarında ağaç sembolü bulunmalı.
