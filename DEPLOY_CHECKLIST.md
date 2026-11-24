# VardiyaPro v3 — Yayın Kontrol Listesi

Expo (EAS Build) + Supabase (EU) + RevenueCat. Capacitor kaldırıldı (Faz 5).
Kod tarafı hazır; aşağıdaki **[Sen]** maddeleri hesap, anahtar veya mağaza kaydı gerektirir ve yalnızca hesap sahibi yapabilir.

---

## 1. Gizli anahtar kuralları
- İstemcide (`.env`, `EXPO_PUBLIC_*`) yalnızca herkese açık değerler bulunur: Supabase URL ve anon anahtarı, site adresi, RevenueCat SDK anahtarları. Şablon: `.env.example`.
- `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY` ve RevenueCat webhook sırrı **asla** istemciye veya `EXPO_PUBLIC_*` değişkenine yazılmaz; yalnızca Supabase secrets'ta durur.
- EAS'ta değişkenleri **EAS Environment Variables** ile tanımla (`preview` ve `production` ortamları). `.env` dosyası depoya girmez.

## 2. Supabase (bulut, paylaşım, talepler) — [Sen]
1. supabase.com'da **EU bölgesinde** proje aç.
2. Migration'ları uygula:
   ```powershell
   npx supabase login
   npx supabase link --project-ref <PROJECT_REF>
   npx supabase db push
   ```
   (`001` → `004` sırasıyla uygulanır.)
3. Auth → Providers → **Google** aç. Yönlendirme adresleri: `https://<site>/ayarlar` ve `vardiyapro://ayarlar`.
4. `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_SITE_URL` değerlerini EAS ortamına ekle.
5. Web paylaşım sayfası için siteyi yayınla (`npm run build` → `dist/`; EAS Hosting veya başka statik barındırma).
- [ ] İki gerçek hesapla uçtan uca: yönetici birim kurar → davet kodu → personel katılır → onay → yayınla → link/QR → değişim talebi → onay.

## 3. RevenueCat ve mağaza ürünleri — [Sen]
Kod beklentisi (`src/features/billing/provider.ts`):
- Entitlement: `small` (en fazla 15 kişi), `unit` (en fazla 40 kişi)
- Ürünler (abonelik): `small_monthly`, `small_yearly`, `unit_monthly`, `unit_yearly`; hepsi **current (varsayılan) offering** içinde.
- Fiyat önerisi (PLAN §3, test edilecek): Küçük ekip ~149 ₺/ay, Birim ~299 ₺/ay; yıllık %30 indirimli. Fiyatı mağaza yerelleştirir.
- **Deneme süresi tanımlama:** ilk ay ücretsizliği uygulama içinde (ilk oluşturulan ay) sağlanır; mağazada ayrıca deneme açılırsa çift ücretsiz dönem olur.

Adımlar:
1. Google Play Console'da uygulamayı oluştur (`com.vardiyapro.app`), abonelik ürünlerini tanımla.
2. RevenueCat projesi aç, Play uygulamasını bağla, entitlement ve offering'i yukarıdaki kimliklerle kur.
3. `EXPO_PUBLIC_RC_ANDROID_KEY` (ve iOS için `EXPO_PUBLIC_RC_IOS_KEY`) değerini EAS ortamına ekle.
   **Anahtar yoksa uygulama test modunda çalışır ve satın alma ücretsiz simüle edilir — production derlemesi anahtarsız yayınlanmamalı.**
4. (İsteğe bağlı, kurumsal yetki için) RevenueCat webhook → Supabase Edge Function; sırrı `npx supabase secrets set` ile tanımla.
- [ ] Play "lisans testi" hesabıyla: 2. ayın çizelgesinde paywall → satın alma → çizelge oluşur; "Satın alımları geri yükle"; iptal edilen abonelikte paywall geri gelir.

## 4. Derleme ve sürüm
- Sürüm: `app.json` → `expo.version` (kullanıcıya görünen, ör. `1.0.0`), `android.versionCode` (her mağaza yüklemesinde +1), `ios.buildNumber`.
- Test APK: `npx eas-cli build --platform android --profile preview` (aynı imza; önceki APK'nın üzerine kurulur, veri korunur).
- Mağaza: `npx eas-cli build --platform android --profile production` (AAB) → `npx eas-cli submit --platform android`.
- [ ] Production derlemesinde RevenueCat ve Supabase değişkenleri tanımlı (test modu uyarısı görünmüyor).

## 5. Mağaza kaydı — [Sen]
- Metinler: `docs/release/magaza-metinleri.md` (TR/EN).
- Gizlilik politikası: `docs/release/gizlilik-politikasi.md` taslağı → şirket bilgileri doldurulup herkese açık bir adreste yayınlanmalı; adres Play Console'a girilir.
- Play **Veri güvenliği** formu: ad (personel listesi), e-posta (Google girişi, isteğe bağlı), satın alma geçmişi (RevenueCat); reklam ve takip yok; veriler şifreli aktarılır; silme talebi desteklenir.
- Ekran görüntüleri: Bugün, Çizelge, Oluştur (4 adım), Sorunlar, Paylaş (QR), Denge. Açık ve koyu tema.

## 6. Son kalite kapısı
- [ ] `npm run typecheck` — 0 hata
- [ ] `npm test` — tümü yeşil (çekirdek, RLS, bulut akışları, gizlilik, ücretlendirme, senaryolar)
- [ ] `npm run build` — web paketi hatasız
- [ ] Uçak modu: uygulama girişsiz açılır, çizelge oluşturulur ve düzenlenir; bağlantı gelince eşitlenir.
- [ ] TR/EN dil geçişi, açık/koyu tema, azaltılmış hareket.
- [ ] `/share/:token` gizli sekmede girişsiz açılır; iptal edilen link açılmaz.
- [ ] Personel cihazında ücret/kazanç yalnızca kişinin kendisine görünür; paylaşılan çizelgede ücret yok.
