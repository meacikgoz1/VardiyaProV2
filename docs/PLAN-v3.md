# VardiyaPro v3 — Geçiş Planı

Müdür: Claude Opus 5.5 · Müdür yardımcısı: Gemini 4 Neon · Tarih: 2026-11-24

## 1. Mevcut durum (analiz)

| Alan | Durum | Karar |
|---|---|---|
| `src/core` (solver, validate, hours, holidays, gaps, calendar) | 140 test geçiyor, `tsc` temiz. Nöbet/mesai, 24s dinlenme, gün aşırı (hard/soft), boşluk kuralı (none / max_days / no_extra_gap), haftanın günü ve **güne özel ihtiyaç** (`demandOverrides`), kilitler, `Diagnosis[]` var | **Korunur.** Tek gerçek değer burada |
| Hata raporu | `Diagnosis {day, staffId, message, suggestion}` düz metin | Yapılandırılır: `code`, `severity: legal \| rule \| preference`, `relaxable` (hangi ayar gevşetilebilir), `blockedStaff[] {id, reason}` |
| Veri katmanı | Firebase + Dexie + Supabase aynı anda; Capacitor eklentileri Expo içine karışmış | **Tek backend: Supabase (EU bölgesi, RLS).** Firebase ve Capacitor kaldırılır |
| State | `AppContext.tsx` 1500 satır | Zustand (yerel durum) + TanStack Query (sunucu) |
| UI | Karmaşık, kullanıcı beğenmiyor | **Sıfırdan** |
| Engines (payroll, biorhythm, teamLoop), AI import | Çalışıyor ama v1 için gereksiz | Dondurulur, v2'de değerlendirilir |

## 2. Ortak karar (Opus + Neon)

Uzlaşılan:
1. **Offline taslak:** Çözücü cihazda çalışır. Taslak üretme ve düzenleme internetsiz yapılır, bağlantı gelince senkronlanır. Yayınlanan çizelge cihazda önbelleğe alınır.
2. **Paylaşım uygulamasız açılır:** QR veya link mobil tarayıcıda salt-okunur çizelge gösterir. Değişim talebi için uygulama ya da web'de giriş gerekir. Link iptal edilebilir ve yenilenebilir.
3. **Çözücü arayüzü dondurmaz:** Arka planda parçalı çalışır, ilerleme gösterir ve iptal edilebilir.
4. **Resmî çıktı satın alma sebebidir:** İmza bloklu A4 PDF ve Excel.
5. **KVKK:** EU bölgesi, katı RLS testleri, personeli kısa ad veya sicil koduyla ekleme seçeneği.
6. **Manuel düzenlemede canlı doğrulama:** Yasal kural ihlali kırmızı gösterilir ve kaydedilmez. Tercih kuralı ihlali sarı gösterilir ve onayla geçilir.
7. **Rol bazlı navigasyon:**
   - Yönetici: **Çizelge / Ekip / Talepler**
   - Personel: **Nöbetlerim / Ekip çizelgesi**
   - Ayarlar sağ üstte

Müdürün Neon'dan ayrıştığı yerler:
- **Sektör şablonları:** Neon v1'de yalnızca 2 profil önerdi. 5 sektör (sağlık nöbeti, 112, fabrika 3'lü vardiya, güvenlik, askerî) kalır, çünkü bunlar sadece ön ayar verisi (`sectorTemplates.ts` zaten var) ve maliyetsiz.
- **Çoklu birim:** Veri modeli ilk günden çoklu birimli kurulur (`org → unit → members`). Arayüzü v1.1'de gelir.
- **Uluslararası:** TR+EN i18n ve saat dilimi bağımsız tarih modeli v1'de hazır olur. Ülkeye özel yasal kural setleri v2'ye kalır. Doğrulanmamış ülkeler için "yasal uyum" iddiası yapılmaz.

## 3. Ücretlendirme (kullanıcıyı darlamadan)

- **Personel her zaman ücretsiz.** Personele hiçbir zaman paywall gösterilmez.
- **İlk ay kartsız ve tam özellikli ücretsiz.** Yönetici ilk çizelgesini üretir, paylaşır ve değerini görür. Ayrı bir 14 günlük deneme yok.
- **Paywall yalnızca doğal ödeme anlarında çıkar:** 2. ayın çizelgesi, imzalı PDF/Excel çıktısı, değişim onay akışı. Açılışta paywall yok, geri sayım yok, sahte aciliyet yok.
- **Paketler (fiyatlar test edilecek):**
  - Küçük ekip (en fazla 15 kişi): ~149 TL/ay
  - Birim (en fazla 40 kişi): ~299 TL/ay
  - Kurum: teklifle
  - Yıllık plan varsayılan olarak öne çıkar (%30 indirim). Mağaza komisyonu ve KDV sonrası net gelir de bu sayede korunur.
- **Altyapı:** RevenueCat (`react-native-purchases`), Supabase webhook ile yetki kontrolü. Para birimi ülkeden bağımsız tutulur, fiyatlar mağaza tarafından yerelleştirilir.
- 60 TL'nin neden düşük olduğu: 10 kişilik birimde kişi başı 6 TL'ye gelir. Mağaza komisyonu (%15-30), KDV, sunucu ve destek giderleri bunu karşılamaz.

## 4. Tasarım ilkeleri

Mevcut `CLAUDE.md` anayasası korunur: kırık beyaz ve doğal gri zemin, tek vurgu rengi, düşük doygunluklu vardiya renkleri, 44px dokunma alanı, 300/170ms animasyonlar, azaltılmış hareket desteği.

Eklenenler:
- **Ana ekranda kart yığını yok.** Ekranın tek sorusu "bugün kim çalışıyor, sıradaki işim ne?" ve tek ana buton var.
- **Takvim ve çizelge merkezli.** Ay görünümü ana yüzey. Personel satırları kişi bazlı, günler yatay kaydırılır.
- **Çizelge oluşturma 3 adım:** 1) Ay ve ihtiyaç, 2) Kurallar (varsayılanlar hazır), 3) Oluştur.
  - Hata olursa **Sorunlar ekranı** açılır: hangi gün kaç kişi lazım, kaç kişi uygun, kim neden atanamıyor. Önce gevşetilebilecek tercih kuralı önerilir, ardından manuel düzenleme sunulur.
- **İlk giriş:** Sektör seçimi, birim adı, 3 personel ekleme ve ilk çizelge. 60 saniyenin altında tamamlanır. Ayrı bir öğretici yerine, işlemin yapıldığı yerde görünen bağlamsal ipuçları kullanılır.
- **Geri getiren unsurlar manipülasyon değil, fayda:**
  - Yeni çizelge bildirimi
  - Yaklaşan vardiya hatırlatması
  - Değişim talebi durumu
  - Aylık özet
- **"Hiç boşluk olmasın" ayarı:** Mevcut `no_extra_gap` moduna karşılık gelir. Yasal dinlenme ve nöbet sonrası dinlenme boşluk sayılmaz.

## 5. Fazlar ve görev dağılımı

Bütçe: Claude $20 paketi. Paralel ajan en fazla 2. Her faz test edilip kullanıcı onayıyla kapanır.

| Faz | İş | Kim |
|---|---|---|
| **0. Tasarım** | 4 ekranın tıklanabilir HTML maketi: ana ekran, çizelge, personel ekleme, çizelge oluşturma + sorunlar. Açık/koyu tema. **Onay olmadan kod yok** | Opus (müdür) tasarlar, Neon eleştirir |
| **1. Temizlik + çekirdek** | Firebase/Capacitor sökümü. `Diagnosis` yapılandırma ve testleri. Çözücüyü arka plana alma + iptal | Opus işçi (çekirdek), Haiku (dosya silme, import düzeltme) |
| **2. Veri + güvenlik** | Supabase şeması (org/unit/member/schedule/share_link/swap_request/audit_log). RLS ve RLS testleri. Offline önbellek | Opus işçi (şema+RLS), Sonnet (istemci katmanı) |
| **3. Onaylı ekranlar** | 4 ekran + sorunlar ekranı + manuel düzenleme ve canlı doğrulama. i18n TR/EN | Sonnet + Argon (bileşenler), Haiku (i18n anahtarları) |
| **4. Paylaşım + değişim** | Web salt-okunur çizelge, QR, link iptali. Değişim talebi ve onay. Bildirimler | Sonnet (ekran), Opus (yetki akışı) |
| **5. Gelir + çıktı** | RevenueCat, paywall anları, imzalı PDF/Excel | Sonnet, Argon |
| **6. Senaryo testleri + yayın** | Hastane/112/fabrika/güvenlik senaryoları, performans, gizlilik, mağaza hazırlığı | Opus (senaryolar), Haiku (kontrol listeleri) |

Neon'a her faz sonunda tek tur gözden geçirme yaptırılır (Claude token'ı harcamaz).

### Durum (2026-11-24)
- **Faz 0 — tamam, onaylandı.** `docs/design/v3-maket.html`: logo, kaydırınca beliren bulanık başlık, "Elle düzenle" ile sorunlu hücrenin parlaması, Denge (hafta sonu/toplam nöbet eşitliği) ekranı eklendi.
- **Faz 1 — tamam.**
  - Firebase tamamen kaldırıldı.
  - `Diagnosis` artık yapılandırılmış: `code`, `relax`, `need`, `available`, `unavailable[{staffId, reason, legal}]`.
  - Yıllık izin ve nöbet sonrası dinlenme yasal sayılıyor ve asla gevşetme önerisi olarak sunulmuyor. Personelin boş gün isteği yasal değil (`editRequest`).
  - Çözücü `AbortSignal` ile iptal edilebiliyor.
  - 150 test geçiyor. Neon incelemesindeki bulgular düzeltildi.
- **Faz 2 — tamam.** `supabase/migrations/003_v3_core.sql` şunları ekler:
  - Tablolar: orgs → units, roller (manager/staff/viewer), schedules (aylık, taslak/yayın, sürüm), share_links (sunucu üretimli token, iptal edilebilir), swap_requests, audit_log (salt-ekleme), entitlements (yalnızca sunucu yazar), unit_invites (yalnızca yönetici görür).
  - Değişim akışı: talep → karşı taraf kabul eder → yönetici onaylar (`respond_swap`, `approve_swap`). `approve_swap` yalnızca yayınlanmış çizelgede çalışır; kilitli ya da talepten sonra değişmiş hücreyi reddeder, çakışan talepleri iptal eder.
  - Davet koduyla katılma isteği yönetici onayı gerektirir (`approve_join_request`).
  - Anonim link yalnızca `get_shared_schedule(token)` ile okunur ve sadece görünen isimler ile opak anahtarlar döner.
  - `profiles.plan_tier` kaldırıldı; tek kaynak entitlements.
  - 55 RLS testi PGlite ile Docker'sız çalışıyor; toplam 205 test geçiyor. Neon güvenlik incelemesinde 1 kritik ve 3 orta/düşük bulgu çıktı, hepsi test ve düzeltmeyle kapatıldı.
- **Faz 3 — tamam.** Onaylı maketten yeni arayüz:
  - Sekmeler Bugün / Çizelge / Ekip / Talepler; Oluştur (3 adım), Sorunlar, Denge, Ayarlar (tema, dil, birim adı).
  - Durum: Zustand (`src/store/appStore.ts`) + saf `src/store/planning.ts` (11 test). Eski `AppContext.tsx` ve eski ekranlar kaldırıldı.
  - Sorunlar yalnızca yapılandırılmış `Diagnosis`'ten beslenir; yasal nedenler kilitli, gevşetme olarak sunulmaz. Gevşetme Durdur ile iptal edilirse geri alınır.
  - Elle düzenleme: yasal ihlal kırmızı ve kaydedilmez; tercih ihlali sarı, onayla kaydedilir ve kilitlenir. "Elle düzenle" eksik günü geçici ihtiyaçla kurar ve sorunlu hücreyi parlatır.
  - Geri alınabilir toast, kaydırınca bulanık başlık, açık/koyu tema, TR/EN. 216 test geçiyor, web derlemesi başarılı. Neon incelemesi yapıldı ve bulgular düzeltildi (statik parlayan çubuk ve kart başına Onayla maketteki gibi bırakıldı).
- **Faz 4 — kodu tamam, canlı arka uçta denenmedi (kullanıcı onayı bekliyor).**
  - Hücre menüsünden tek günlük izin (personelin izinlerine yazılır; nöbetin izne sarkması yasal engel).
  - Bulut senkronu `src/cloud/` (eşleme + motor + Supabase uygulaması). Yerel-öncelikli: giriş isteğe bağlı, girişsiz kullanım değişmedi. Çizelgeler sürümle iyimser eşzamanlılık; çakışmada sunucu kazanır ve bildirilir. Eşitleme sırasında yapılan kayıt ezilmez. Eski `src/db/sync.ts` kaldırıldı.
  - Yayınla/taslak, salt-okunur paylaşım linki + QR + iki adımlı iptal (`/paylas`). `/share/[token]` artık `get_shared_schedule` RPC'sini anonim çağırır.
  - Talepler sunucudan: değişim (personel → karşı taraf → yönetici `approve_swap`), izin/boş gün isteği, davet koduyla katılma ve yönetici onayı. Hesap kendiliğinden birim açmaz.
  - Personel/izleyici cihazı salt okunur; Çizelge'de Ekip/Ben anahtarı.
  - `004_v3_integrity.sql`: izin satırının üyesi aynı birimden olmalı; değişim karşı tarafının hesabı bağlı olmalı.
  - Testler: motor bellek içi sahte sunucuyla, istemcinin SQL sırası PGlite + RLS ile. Gerçek Supabase projesinde uçtan uca denenmedi.
  - Canlıya almak için gerekenler: Supabase projesi, 001–004 migration'larının uygulanması, Google OAuth sağlayıcısı (yönlendirme: `<site>/ayarlar` ve `vardiyapro://ayarlar`), `.env` içinde `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_SITE_URL`.
  - Bildirimler (push) Faz 5'e kaldı: Capacitor'a bağlı; talepler şimdilik uygulama içinde rozetle görünür.
- Açık noktalar:
  - `private.*` izin kontrolleri başka bir kullanıcının üyeliğini sorgulamaya izin veriyor (`p_uid` parametresi); `auth.uid()`'yi içeride okuyacak şekilde daraltılacak (tüm politikaları etkiler, ayrı migration).
  - Eski `shifts` tablosu v3'te kullanılmıyor; kaldırılabilir.
  - Birden çok yönetici cihazında personel listesi son yazan kazanır (aylar sürümlü, personel değil).
  - `approve_swap` sunucuda yasal kural (24 saat dinlenme, izin, nöbet tutabilir) doğrulamaz; şimdilik yalnızca yöneticinin istemcisi engeller.
  - Personel cihazı izinleri göremez (RLS), bu yüzden Denge'deki hedef saatler personel cihazında izinsiz hesaplanır.
  - Herkese açık link tam görünen adı ve izin günlerini gösterir; KVKK açısından ürün kararı gerekiyor (kısa kod / baş harf seçeneği).
  - CLAUDE.md §3.1 hâlâ Dexie + `src/db/sync.ts` diyor; gerçek yapı AsyncStorage + `src/cloud/engine.ts`.
- Capacitor sökümü Faz 3/5'e ertelendi (Expo karşılıkları gelince), çünkü bildirim/ödeme kodu hâlâ ona bağlı.
- Hafta sonu ve tatil nöbet eşitlemesi (`equalizeWeekend` / `equalizeHoliday`) motorda mevcut ve korunuyor.

v2'ye kalanlar: ülke kural setleri, kurumsal faturalama, bordro/biyoritim motorları, AI ile içe aktarma, otomatik değişim eşleştirme.
