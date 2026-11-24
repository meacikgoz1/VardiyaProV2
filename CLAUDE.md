# CLAUDE.md — VardiyaPro Tasarım Anayasası ve Mimari Kurallar

Bu dosya, **VardiyaPro** reposunda çalışan tüm yapay zekâ ajanları ve geliştiriciler için kesin ve bağlayıcı **Apple-Craft & Bilişsel Psikoloji Tasarım Anayasası**, mimari, optimizasyon ve güvenlik kurallarını tanımlar.

---

## 1. ANTI-AI-SLOP KURALLARI (KESİNLİKLE YASAK)

- Neon glow efektleri, mor/pembe/turuncu yapay zeka gradyanları, ağır glassmorphism arka planları, dekoratif emoji ikonları (yalnızca ince çizgili `lucide-react` / `lucide-react-native` **`strokeWidth={1.5}`** ikonlar kullanılır), kart içinde kart (nested card) karmaşası ve gereksiz büyük drop-shadow **KESİNLİKLE YASAKTIR**.
- Her kutuyu farklı renkle boyama. Renk yalnızca anlam (**semantic**) taşır ve tek başına anlam taşımaz (mutlaka kısa metin etiketi veya 1.5px ikonla desteklenir).
- Yüksek doygunluklu (100% solid) gökkuşağı hücre blokları yerine düşük doygunluklu, göz yormayan soft pill/dot (%12 opaklık) sistemi kullanılır.

---

## 2. TASARIM SİSTEMİ (APPLE HIG: CLARITY, DEFERENCE, DEPTH)

### 2.1. Çift Tema (Varsayılan: Sistem Teması, Tek Tıkla Geçiş)
- **Gündüz (Calm Light):**
  - Zemin: `#F5F5F7`
  - Yüzey: `#FFFFFF`
  - İkincil Yüzey: `#F0F0F3`
  - Kenarlık: `1px solid rgba(0, 0, 0, 0.08)`
  - Ana Metin: `#111113`
  - İkincil Metin: `#6E6E73`
- **Gece (OLED-Calm Dark — 03:00 AM nöbet göz ergonomisi):**
  - Zemin: `#0B0B0D`
  - Yüzey: `#141417`
  - İkincil Yüzey: `#1C1C21`
  - Kenarlık: `1px solid rgba(255, 255, 255, 0.08)`
  - Ana Metin: `#F5F5F7`
  - İkincil Metin: `#8E8E93`

### 2.2. Tek Vurgu Rengi (Von Restorff İlkesi)
- Ana aksiyonlar için kontrollü tek vurgu rengi kullanılır: **`#0A84FF`** (Apple System Blue) veya koyu/açık uyumlu sıcak kehribar **`#D97706`**.
- Bir ekranda **yalnızca 1 ana CTA** vurgu rengini alır; diğer tüm ikincil eylemler nötr yüzey (`secondary` / `ghost`) kullanır.

### 2.3. Vardiya Semantik Renkleri (Düşük Doygunluklu Soft Pill / Dot — %12 Arka Plan Opaklığı)
- **Sabah / Gündüz (`day` / `MESAI`):** Soft Amber — Metin/Nokta `#B45309`, Arka Plan `rgba(180, 83, 9, 0.12)`
- **Öğlen / Akşam (`evening`):** Soft Indigo — Metin/Nokta `#4338CA`, Arka Plan `rgba(67, 56, 202, 0.12)`
- **Gece (`night`):** Soft Slate-Blue — Metin/Nokta `#1D4ED8`, Arka Plan `rgba(29, 78, 216, 0.12)`
- **24 Saat Nöbet (`24h` / `NOBET`):** Soft Terracotta/Crimson — Metin/Nokta `#BE123C`, Arka Plan `rgba(190, 18, 60, 0.12)`
- **Zorunlu Dinlenme / İzin (`leave` / `IZIN` / `DINLENME`):** Soft Sage Green — Metin/Nokta `#15803D`, Arka Plan `rgba(21, 128, 61, 0.12)`
- **İcap (`on_call`):** Soft Violet — Metin/Nokta `#6D28D9`, Arka Plan `rgba(109, 40, 217, 0.12)`

### 2.4. Tipografi
- **Font Yığını:** `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Plus Jakarta Sans", sans-serif`
- **Sayısal Hizalama (`tabular-nums`):** Tüm saat, tarih, para, vergi ve sayaç değerlerinde `fontVariant: ['tabular-nums']` / `font-variant-numeric: tabular-nums` zorunludur.
- **Kontrast:** Tüm metinlerde minimum **4.5:1** (WCAG AA) kontrast oranı sağlanır.

### 2.5. Boşluk, Grid ve Dokunma Ergonomisi (Fitts Yasası)
- **Grid:** Sıkı **4px / 8px** boşluk sistemi.
- **Dokunma Hedefleri:** Mobilde tüm tıklanabilir elemanlar minimum **`44x44px`** dokunma alanına sahip olmalıdır.

### 2.6. Hareket (Motion & Doherty Eşiği)
- Yalnızca GPU-hızlandırmalı özellikler (`transform`, `opacity`) animasyonlanır.
- **Açılış:** `300ms cubic-bezier(0.16, 1, 0.3, 1)` (kullanıcı 220ms'i fazla hızlı buldu; hafif yavaşlatıldı, daha fazla yavaşlatma)
- **Kapanış:** `170ms cubic-bezier(0.7, 0, 0.84, 0)`
- **Anlık Etkileşim (Doherty Eşiği):** Takvim hücresi boyama, sekme geçişi ve sık kullanılan kontrollerde **100–150ms** anlık tepki (basma geri bildirimi ~130ms).
- **Erişilebilirlik:** `prefers-reduced-motion` / `AccessibilityInfo.isReduceMotionEnabled()` desteği zorunludur (azaltılmış hareket açıksa animasyon süreleri sıfırlanır).

---

## 3. MİMARİ, OPTİMİZASYON VE GÜVENLİK KURALLARI

### 3.1. Offline-First (Local-First) Mimari
- Uygulama açılışında **zorunlu giriş ekranı (login wall) yoktur**.
- Tüm veriler önce yerel **IndexedDB (Dexie.js)** (`src/db/localDb.ts`) katmanına yazılır; kullanıcı isteğe bağlı giriş yaptığında arka planda Supabase ile çift yönlü (`updated_at` bazlı) senkronize edilir (`src/db/sync.ts`).

### 3.2. Google OR-Tools ve Çekirdek Optimizasyon Kurallarının Korunması
- `src/core/` modülleri (`solver.ts`, `validate.ts`, `hours.ts`, `calendar.ts`, `holidays.ts`, `gaps.ts`) saf TypeScript kalır.
- 24 saat dinlenme, izin/istek engelleri, gün aşırı nöbet kuralı, fazla mesai eşitliği (`T1`) ve özel günler/resmî tatiller ile `scripts/cpsat_check.py` / `ortools-service/server.py` denkliği korunur; kırıcı değişiklik yapılmaz.

### 3.3. Güvenlik (Sıfır Taviz)
- `SUPABASE_SERVICE_ROLE_KEY` ve `GEMINI_API_KEY` **asla** frontend kodunda veya `EXPO_PUBLIC_*` değişkenlerinde yer almaz.
- Tüm AI çağrıları Supabase Edge Functions (`supabase/functions/parse-shift-schedule`) üzerinden, JWT doğrulaması `supabase.auth.getUser()` ile yapılarak çalıştırılır.
- Tüm `public` Postgres tablolarında **RLS** zorunludur ve tüm politikalarda satır başı tekrar çalışmayı önlemek için **`(select auth.uid())`** kullanılır.

### 3.4. Çoklu Dil (`i18n` — TR ve EN)
- Tüm kullanıcı arayüzü metinleri ilk günden `i18next` (`src/i18n/locales/tr.json` ve `en.json`) anahtarlarıyla yazılır; yeni hardcoded metin eklenmez.

---

## 4. Doğrulama Komutları

- `npm run typecheck` (`tsc --noEmit`)
- `npm test` (`vitest run`)
- `npm run build` (`expo export --platform web`)
