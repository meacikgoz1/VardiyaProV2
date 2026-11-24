# VardiyaPro — Production & Store Deployment Kontrol Listesi

Bu kontrol listesi VardiyaPro'nun Web, iOS (App Store), Android (Google Play), Supabase ve Google Cloud Run (OR-Tools) ortamlarına güvenli ve sıfır hatalı çıkışı için hazırlanmıştır.

---

## 1. Güvenlik ve Gizli Anahtar Kontrolü
- [ ] Frontend `.env` dosyasında **yalnızca** `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_RC_IOS_KEY`, `EXPO_PUBLIC_RC_ANDROID_KEY` bulunuyor.
- [ ] `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY` ve `REVENUECAT_WEBHOOK_AUTH` frontend kodunda veya client bundle'da (`dist/`) **kesinlikle yok**.
- [ ] Supabase `public` şemasındaki tüm 7 tabloda RLS aktif (`001_initial_schema.sql` + `002_b2b2c_rls_hardening.sql`).
- [ ] Tüm RLS politikalarında `(select auth.uid())` kullanılıyor; birim onay yetkileri (`leave_requests`, `shift_exchanges`) yalnızca `is_unit_manager` ile sınırlandırılmış.

---

## 2. Supabase Veritabanı ve Edge Functions
```bash
# 1. Projeyi bağla ve migration'ları uygula
npx supabase login
npx supabase link --project-ref <PROJECT_REF>
npx supabase db push

# 2. Sunucu gizli anahtarlarını tanımla
npx supabase secrets set GEMINI_API_KEY=<YOUR_GEMINI_API_KEY>
npx supabase secrets set REVENUECAT_WEBHOOK_AUTH=<STRONG_RANDOM_BEARER_SECRET>

# 3. Edge Functions yayınla
npx supabase functions deploy parse-shift-schedule
npx supabase functions deploy revenuecat-webhook
```
- [ ] Supabase Auth → Providers → **Google OAuth** aktif ve redirect URL'ler (`https://<domain>/ayarlar`, `vardiyapro://ayarlar`) tanımlı.
- [ ] `parse-shift-schedule` 401 (JWT yok), 402 (free kota aşımı), 413 (>5MB) ve 200 (geçerli JSON) test edildi.
- [ ] `revenuecat-webhook` RevenueCat Dashboard → Integrations → Webhooks URL'ine bağlandı (`https://<PROJECT_REF>.supabase.co/functions/v1/revenuecat-webhook`) ve Authorization header'ı eşleştirildi.

---

## 3. Google Cloud Run — OR-Tools CP-SAT Servisi (Scale-to-Zero)
```bash
# Tek komutla Google Cloud Run'a deploy (istek gelmedikçe 0 instance = 0 TL maliyet)
gcloud run deploy vardiyapro-ortools \
  --source ./ortools-service \
  --region europe-west1 \
  --allow-unauthenticated \
  --min-instances 0 \
  --max-instances 5 \
  --memory 1Gi \
  --cpu 2 \
  --timeout 60
```
- [ ] `GET https://<CLOUD_RUN_URL>/health` → `{"status":"ok","service":"vardiyapro-ortools"}` dönüyor.
- [ ] `POST https://<CLOUD_RUN_URL>/solve` örnek nöbet yüküyle 24 saat dinlenme ve fazla mesai eşitliği doğrulandı.

---

## 4. RevenueCat & Abonelik Ürünleri (App Store Connect & Google Play Console)
- [ ] Ürün kimlikleri her iki mağazada tanımlandı:
  - `pro_monthly` (7 gün ücretsiz deneme)
  - `pro_yearly` (7 gün ücretsiz deneme)
  - `pro_lifetime` (tek seferlik)
  - `team_monthly` (7 gün ücretsiz deneme)
- [ ] RevenueCat Entitlements oluşturuldu: `pro` ve `team`.
- [ ] Sandbox test hesabıyla satın alma, 7 gün deneme bitiş tarihi gösterimi, "Satın Alımları Geri Yükle" ve webhook → `profiles.plan_tier` güncellemesi doğrulandı.

---

## 5. Capacitor iOS & Android Build ve Mağaza Gönderimi
```bash
# 1. Web production bundle oluştur (dist/)
npm run typecheck
npm test
npm run build

# 2. Capacitor platformlarını ilk kez ekle (yoksa)
npx cap add ios
npx cap add android

# 3. Web bundle + eklentileri native projelere senkronize et
npx cap sync

# 4. Native IDE'lerde aç ve imzala
npx cap open ios      # Xcode -> Archive -> App Store Connect
npx cap open android  # Android Studio -> Generate Signed AAB -> Google Play Console
```
- [ ] **iOS (`Info.plist`)**: Kamera, Fotoğraf Galerisi ve Bildirim izin açıklamaları eklendi (`NSCameraUsageDescription`, `NSPhotoLibraryUsageDescription`).
- [ ] **Android (`AndroidManifest.xml`)**: `POST_NOTIFICATIONS` ve `SCHEDULE_EXACT_ALARM` izinleri kontrol edildi.
- [ ] Vardiyaya duyarlı akıllı bildirim testi: Çalışma gününde alarm planlanıyor, `leave` / `off` günlerinde çalmıyor.

---

## 6. Son Kalite Kapısı (Pre-Launch QA)
- [ ] `npm run typecheck` — 0 hata
- [ ] `npm test` — tüm Vitest çekirdek + payroll + biyoritim + B2B2C + bildirim testleri yeşil
- [ ] `npm run build` — `dist/` hatasız üretiliyor
- [ ] Çevrimdışı (uçak modu) testi: Uygulama giriş duvarı olmadan açılıyor, Dexie'ye yazıyor, bağlantı gelince senkronize oluyor.
- [ ] `TR` ve `EN` dil geçişi + `TRY` / `USD` / `EUR` para birimi geçişi doğrulandı.
- [ ] Salt-okunur `/share/:token` linki gizli sekmede girişsiz açılıyor ve özel notları gizliyor.
