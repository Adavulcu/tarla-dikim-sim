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
   - Birden fazla bitişik parsel (tek dosyada çoklu Feature veya ayrı dosyalar)
     tek ortak dış sınırda birleştirilebilir; ortak iç kenarlara çekme payı
     uygulanmaz, bitişik olmayan parsellerde kullanıcıya açık uyarı verilir.
   - Deneme için yerleşik 1 adet örnek parsel.
2. Kenar çekme payı:
   - Genel varsayılan değer girilebilir; kullanıcı her parsel kenarı için
     çekme payını ayrı ayrı değiştirebilir.
   - Çekme payı içinde kalan alana ağaç dikilmez.
3. Parsel içi engeller:
   - Kullanıcı su deposu, kuyu vb. görünmeyen engelleri parsel içine çizebilir
     (daire, dikdörtgen veya çok köşeli) ve her engel için ayrı çekme payı tanımlayabilir.
   - Engel ve engel çekme payı içine ağaç dikilmez.
4. Çift yaslanma hattı ve dikim düzeni:
   - Dikim ağı 2 yaslanma hattı ile tanımlanır; her hat parselin bir kenarı
     veya sabit orta nişangâh ile iki noktadan çizilen serbest doğru olabilir.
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

## Arayüz, Görünüm ve Kullanılabilirlik İlkeleri
- Yaşlı kullanıcı dostu: yüksek kontrastlı açık zemin, iri Türkçe yazı,
  her düğmede simge + açık metin etiketi ve `Geri Al` düğmesi.
- Üstte kontroller, altta 2D parsel tuvali: sayı girişleri ve 4 numaralı ana
  düğme ekranın üst yarısında durur (klavye açıldığında kapanmaz).
- Sayısal alanlarda varsayılan olarak `[-]` ve `[+]` adım düğmeleri kullanılır.
- Tuval görüntü düğmeleri açık Türkçe etiketlidir: `Yakınlaştır`, `Uzaklaştır`, `Tümünü Gör`.
- Hassas nokta seçimi (çizgi ve engel): ekran ortasında sabit nişangâh (`+`),
  altta haritayı kaydırıp üstteki düğmeyle nokta onaylama, açılıp kapanabilen
  köşe/kenar mıknatısı ve çizgi/engel sonrası `[- 1°]` / `[+ 1°]` açı ince ayarı.
- Paylaşım ve kayıt ekranı (`4. Kaydet / PDF`) yan panel olarak açılır:
  `PDF Gönder`, `GeoJSON / CSV Al`, `Denemeyi Kaydet`, `Paneli Kapat`.
- Çizgi ve sembol hiyerarşisi: parsel dış sınırı kalın düz siyah, çekme payları
  kesikli kırmızı-turuncu, yaslanma hatları orta kalınlıkta mavi, dikim sıra
  çizgileri ince düz çizgi; ağaç sembolü ortasında küçük merkez noktası bulunan
  koyu yeşil daire + ince beyaz dış halka. Sıra başlarında `S1`, `S2` etiketi
  (yakınlaştırıldığında ve PDF'te) gösterilir.
- Görünüm ayarları (cihazda saklanır): sıra çizgileri, ağaç sembolleri,
  çekme payları, yaslanma hatları, engeller ve sıra başı numaraları için
  `Açık / Kapalı` anahtarları; arka plan, ağaç sembolü ve sıra çizgisi için
  yüksek kontrastlı hazır renk seçenekleri ve `Varsayılan Görünüme Dön` düğmesi.
