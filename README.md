# VardiyaPro

**VardiyaPro**, hem **Bireysel Çalışan (B2C)** hızlı vardiya takibi / gelir-mesai hesaplama hem de **Birim Yöneticisi (B2B)** otomatik nöbet-mesai dağıtımı (OR-Tools CP-SAT doğrulamalı) sunan, **Offline-First (Dexie.js + Supabase)** mimariye sahip çok dilli (`TR` / `EN`) Expo + React Native Web uygulamasıdır.

## Öne Çıkan Özellikler

- **Offline-First (Local-First):** Açılışta zorunlu giriş duvarı yoktur. Tüm veriler önce yerel IndexedDB'ye (Dexie.js) yazılır; Google ile giriş yapıldığında arka planda Supabase ile `updated_at` bazlı çift yönlü senkronize edilir.
- **Bireysel Mod (B2C):** Sektör şablonları (Sağlık, Güvenlik & Kamu, Sanayi & Hizmet), hızlı boyama (Paint Mode), tekrarlayan döngü oluşturucu (`24/72`, `12/36`, `2G-2A-2N-2Off` + özel döngü), Gelir & Mesai Hesaplayıcı (TR kümülatif vergi dilimi simülasyonu + Global profil), tek tıkla UTF-8 PDF Bordro Kanıt Raporu ve **AI Liste Aktarıcı**.
- **Birim Yöneticisi Modu (B2B):** 24 saat dinlenme, fazla mesai eşitliği, gün aşırı yasağı, özel gün/tatil eşitliği, manuel kilitler ve Excel/HTML dışa aktarım.

## Geliştirme Komutları

```bash
npm install
npm run web        # Web geliştirme sunucusu
npm run typecheck  # TypeScript kontrolü (tsc --noEmit)
npm test           # Vitest birim testleri
npm run build      # Web production derlemesi (dist/)
```

## Ortam Değişkenleri (`.env`)

Frontend yalnızca publishable `anon` anahtarını kullanır. **`service_role` ve `GEMINI_API_KEY` asla frontend'de yer almaz.**

```env
EXPO_PUBLIC_SUPABASE_URL=https://<PROJECT_REF>.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<SUPABASE_ANON_KEY>
```

## Supabase CLI Kurulum ve Deployment (Veritabanı + AI Edge Function)

### 1. Projeyi Bağlama ve SQL Migration Uygulama

```bash
# Supabase CLI ile giriş yap
npx supabase login

# Projeyi bağla
npx supabase link --project-ref <PROJECT_REF>

# 001_initial_schema.sql (tablolar, B-tree indeksler ve RLS politikaları) migration'ını uygula
npx supabase db push
```

### 2. Gizli Anahtarları (`GEMINI_API_KEY`) Tanımlama

```bash
# GEMINI_API_KEY yalnızca Supabase Edge Function ortamında saklanır
npx supabase secrets set GEMINI_API_KEY=<YOUR_GEMINI_API_KEY>
```

### 3. `parse-shift-schedule` Edge Function Deploy

```bash
# AI Liste Aktarıcı Edge Function'ını yayınla
npx supabase functions deploy parse-shift-schedule

# (Opsiyonel) Yerel test için
npx supabase functions serve parse-shift-schedule --env-file ./supabase/.env.local
```

### Edge Function Güvenlik & Kota Notları
- İstemciden gelen `Authorization: Bearer <JWT>` başlığı sunucu tarafında `supabase.auth.getUser()` ile doğrulanır.
- Dosya boyutu max **5 MB** ile sınırlandırılmıştır (`413 Payload Too Large`); tarayıcı görüntüleri yüklemeden önce otomatik olarak max **1600px** genişliğe sıkıştırır.
- `profiles.plan_tier === 'free'` kullanıcıları ayda **1 AI tarama** hakkına sahiptir; limit dolduğunda `402 Payment Required` (`AI_QUOTA_EXCEEDED`) döner. `pro` ve `team` planlarında sınırsızdır.
