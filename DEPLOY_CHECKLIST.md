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

## 4. CP-SAT çözücü servisi (`ortools-service`)
Uygulama "Liste oluştur"da adsız çizelge kurallarını çözücüye gönderir. Adres derlemeye `EXPO_PUBLIC_SOLVER_URL` ile gömülür ve uygulamada **Ayarlar › Çözücü sunucusu**'ndan değiştirilebilir (bulut sunucusuna geçmek yalnız adres değişikliğidir). Ulaşılamazsa telefon motoru çalışır ve listede "Çevrimdışı — en iyi liste garanti değil" yazar.

### 4a. Kendi bilgisayarında (Tailscale) — kurulu olan yöntem
```powershell
pwsh ortools-service\solver-service.ps1 install
```
```powershell
pwsh ortools-service\solver-service.ps1 expose
```
```powershell
pwsh ortools-service\solver-service.ps1 status
```
- `install`: oturum açılınca penceresiz başlar, çökerse yeniden başlar (Görev Zamanlayıcı, yönetici yetkisi gerekmez). `stop` / `start` / `uninstall` / `unexpose` da vardır.
- `expose`: yalnız kendi Tailscale ağında, ayrı HTTPS portundan (8443) açar. Başka yayınlara dokunmaz; Funnel (herkese açık) kullanılmaz.
- Adres: `https://<bilgisayar-adı>.<tailnet>.ts.net:8443` — depoya yazma; EAS `preview` ortamına ekle:
  `npx eas-cli env:create --environment preview --name EXPO_PUBLIC_SOLVER_URL --value <adres> --visibility plaintext`
  **`production` ortamına ekleme**: mağaza kullanıcıları bu özel adrese ulaşamaz.
- Bilgisayar açık, oturum açılmış ve uyumuyor olmalı; telefonda Tailscale bağlı olmalı.
- Çalışan kod **bu klasördeki dosyalardır**: dal değiştirir ya da kodu güncellersen `solver-service.ps1 start` ile yeniden başlat. `lexsolver.py` olmayan bir dalda çözücü çalışmaz. Klasörü taşırsan `install`'ı yeniden çalıştır.
- Günlükler: `%LOCALAPPDATA%\VardiyaPro\solver\` (istek gövdeleri yazılmaz).

### 4b. Bulutta (Cloud Run) — [Sen]
**Durum: yayında değil.** Bir Google Cloud hesabı (faturalandırma açık) gerektirir.

1. [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) kur, giriş yap ve proje seç:
   ```powershell
   gcloud auth login
   gcloud config set project <PROJE_ID>
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
   ```
2. Yayınla (depo kökünden; sıfıra ölçeklenir, `--max-instances` maliyet tavanıdır):
   ```powershell
   gcloud run deploy vardiyapro-solver --source ortools-service --region europe-west1 --allow-unauthenticated --cpu 4 --memory 1Gi --concurrency 2 --max-instances 3 --timeout 30
   ```
3. **Karar ver: kim kullanabilsin?**
   - Varsayılan: adresi bilen herkes istek atabilir (veri adsızdır, risk hesaplama maliyetidir).
   - Yalnız giriş yapanlar: komuta `--set-env-vars REQUIRE_AUTH=1,SUPABASE_URL=<url>,SUPABASE_ANON_KEY=<anon>` ekle. İkisi de herkese açık değerdir; `service_role` **kullanılmaz**. Giriş yapmayan kullanıcılar telefon motoruna düşer.
   - Web sürümü için isteğe bağlı: `ALLOWED_ORIGINS=https://<site>`.
4. Kontrol: `<adres>/health` → `{"status":"ok",...}`.
5. Adresi EAS ortamına ekle (herkese açık değerdir, gizli değil) ve yeni derleme al:
   ```powershell
   npx eas-cli env:create --environment preview --name EXPO_PUBLIC_SOLVER_URL --value https://<adres> --visibility plaintext
   npx eas-cli env:create --environment production --name EXPO_PUBLIC_SOLVER_URL --value https://<adres> --visibility plaintext
   ```
6. Gizlilik politikasındaki [bölge] alanlarını doldur; Play **Veri güvenliği** formunda adsız çizelge verisinin sunucuda işlendiğini (saklanmadığını) belirt.

Yerelde deneme (yalnız `ortools` gerekir): `python ortools-service/dev_server.py 8091`, uygulamada Ayarlar › Çözücü sunucusu › `http://localhost:8091`.
Testler: `cd ortools-service` → `python -m unittest test_lexsolver` (ortools) ve `python -m unittest test_solver` (`requirements.txt` gerekir).

- [ ] Telefonda internet açıkken karnede "OR-Tools ile … sn" yazıyor; uçak modunda "Çevrimdışı" etiketi çıkıyor.
- [ ] Soğuk başlangıç ve çözüm süresi Cloud Run'da ölçüldü (geliştirme bilgisayarındaki süreler Cloud Run için geçerli değildir).

## 5. Derleme ve sürüm
- Sürüm: `app.json` → `expo.version` (kullanıcıya görünen, ör. `1.0.0`), `android.versionCode` (her mağaza yüklemesinde +1), `ios.buildNumber`.
- Test APK: `npx eas-cli build --platform android --profile preview` (aynı imza; önceki APK'nın üzerine kurulur, veri korunur).
- Mağaza: `npx eas-cli build --platform android --profile production` (AAB) → `npx eas-cli submit --platform android`.
- [ ] Production derlemesinde RevenueCat ve Supabase değişkenleri tanımlı (test modu uyarısı görünmüyor).

## 6. Mağaza kaydı — [Sen]
- Metinler: `docs/release/magaza-metinleri.md` (TR/EN).
- Gizlilik politikası: `docs/release/gizlilik-politikasi.md` taslağı → şirket bilgileri doldurulup herkese açık bir adreste yayınlanmalı; adres Play Console'a girilir.
- Play **Veri güvenliği** formu: ad (personel listesi), e-posta (Google girişi, isteğe bağlı), satın alma geçmişi (RevenueCat); reklam ve takip yok; veriler şifreli aktarılır; silme talebi desteklenir.
- Ekran görüntüleri: Bugün, Çizelge, Oluştur (4 adım), Sorunlar, Paylaş (QR), Denge. Açık ve koyu tema.

## 7. Son kalite kapısı
- [ ] `npm run typecheck` — 0 hata
- [ ] `npm test` — tümü yeşil (çekirdek, RLS, bulut akışları, gizlilik, ücretlendirme, senaryolar)
- [ ] `npm run build` — web paketi hatasız
- [ ] Uçak modu: uygulama girişsiz açılır, çizelge (telefon motoruyla, "Çevrimdışı" etiketiyle) oluşturulur ve düzenlenir; bağlantı gelince eşitlenir.
- [ ] TR/EN dil geçişi, açık/koyu tema, azaltılmış hareket.
- [ ] `/share/:token` gizli sekmede girişsiz açılır; iptal edilen link açılmaz.
- [ ] Personel cihazında ücret/kazanç yalnızca kişinin kendisine görünür; paylaşılan çizelgede ücret yok.
