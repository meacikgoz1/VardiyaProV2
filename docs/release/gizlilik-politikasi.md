# Gizlilik Politikası (TASLAK)

> Taslaktır; yayınlamadan önce köşeli parantezli alanları doldur ve bir hukukçuya kontrol ettir. Metin uygulamanın bugünkü davranışını anlatır; davranış değişirse metin de güncellenmelidir.

Son güncelleme: [tarih]
Veri sorumlusu: [Şirket/kişi adı], [adres] · İletişim: [e-posta]

## 1. Kısaca
- VardiyaPro'yu **giriş yapmadan** kullanabilirsin. Bu durumda verilerin telefonunda saklanır.
- Çizelge oluştururken [çözücü sunucusu açıksa] yalnızca **adsız** çizelge kısıtları sunucumuza gönderilir: gün başına kaç kişi gerektiği, sıra numarasıyla kişilerin hangi günlerde görev alabildiği, elle verilen günler ve saat hesabı. Ad, birim adı, personel kimliği ve izin nedeni gönderilmez; sunucu bu veriyi saklamaz.
- Reklam göstermiyoruz, reklam veya izleme amaçlı veri toplamıyor ve satmıyoruz.
- Girdiğin **saatlik ücret** ve hesaplanan **tahmini kazanç** yalnızca telefonunda saklanır; sunucuya, yedeğe veya paylaşım bağlantısına gitmez.

## 2. Hangi verileri işliyoruz
| Veri | Ne zaman | Nerede |
|---|---|---|
| Personel adları (veya kısa ad / sicil kodu), görev türü | Ekip eklediğinde | Telefonunda; giriş yaptıysan bulutta (EU) |
| Çizelgeler, izin ve boş gün istekleri, değişim talepleri | Kullanırken | Telefonunda; giriş yaptıysan bulutta (EU) |
| E-posta adresi ve hesap kimliği | Google ile giriş yaparsan | Supabase Auth (EU) |
| Satın alma ve abonelik durumu | Abone olursan | Google Play / App Store ve RevenueCat |
| Saatlik ücret, tahmini kazanç | Girersen | **Yalnızca telefonunda** |
| Adsız çizelge kısıtları | Çizelge oluştururken (sunucu açıksa) | Çözücü sunucusu [bölge]; saklanmaz |

Sağlık verisi veya özel nitelikli kişisel veri toplamayız. Uygulama izin için **neden** (ör. hastalık ayrıntısı) sormaz; yalnızca tarih ve tür ("izin/rapor" veya "boş gün isteği") tutulur.

## 3. Neden işliyoruz (hukuki sebep)
- Hizmeti sunmak: çizelge hazırlamak, ekiple eşitlemek, paylaşmak (sözleşmenin ifası).
- Abonelik ve faturalama (sözleşmenin ifası, yasal yükümlülük).
- Güvenlik ve kötüye kullanımın önlenmesi (meşru menfaat).

## 4. Kimlerle paylaşıyoruz
- **Supabase** (veritabanı ve kimlik doğrulama, AB bölgesi) — yalnızca giriş yaparsan.
- **RevenueCat** ve **Google Play / Apple** — yalnızca abonelik işlemleri için.
- **Çözücü sunucusu** ([Google Cloud Run, bölge] ya da uygulamada senin yazdığın adres, ör. kendi bilgisayarın) — yalnızca adsız çizelge kısıtları, çizelgeyi hesaplamak için.
- **Paylaşım bağlantısı:** Bir çizelge için bağlantı oluşturursan, bağlantıya sahip herkes o çizelgedeki görünen adları ve görev/izin günlerini görebilir. Bağlantıyı istediğin an iptal edebilirsin. Personeli kısa ad veya sicil koduyla eklemek bu görünürlüğü azaltır.
- Yasal zorunluluk dışında başka kimseyle paylaşmayız.

## 5. Saklama ve silme
- Telefondaki veriler uygulama silinince silinir.
- Buluttaki hesabın ve verilerin, talebin üzerine [30] gün içinde silinir. Hesap silindiğinde personel satırlarındaki hesap bağlantısı kaldırılır.
- Fatura kayıtları yasal süre boyunca mağaza tarafından saklanır.

## 6. Haklarınız (KVKK m.11 / GDPR)
Verilerine erişme, düzeltme, silme, işlemeye itiraz ve taşınabilirlik haklarına sahipsin. Başvuru: [e-posta]. En geç 30 gün içinde yanıtlarız.

## 7. Çocuklar
Uygulama iş yerinde kullanım içindir; 16 yaş altına yönelik değildir.

## 8. Değişiklikler
Bu politikayı güncellersek uygulamada ve bu sayfada bildiririz.

---

# Privacy Policy (DRAFT)

> Draft — fill in the bracketed fields and have it reviewed before publishing.

Last updated: [date] · Controller: [company/person], [address] · Contact: [email]

- You can use VardiyaPro **without signing in**; your data is then stored on your phone.
- When building a rota [if the solver server is enabled], only **anonymous** scheduling constraints are sent to our server: how many people each day needs, which days each numbered person can work, fixed days and hour values. No names, unit name, staff IDs or leave reasons are sent, and the server does not store the data.
- No ads, no tracking, no sale of data.
- **Hourly rates** and **estimated pay** you enter stay only on your phone; they are never sent to servers, backups or share links.

**Data we process:** staff names (or short codes) and roles, rotas, leave and day-off dates, swap requests — on your phone, and in our EU cloud (Supabase) only if you sign in; your email and account ID if you sign in with Google; purchase status via Google Play/Apple and RevenueCat if you subscribe. We don't collect health data; the app doesn't ask for a leave reason; only the date and type are stored.

**Why:** to provide the service (contract), for billing (contract/legal duty), and for security (legitimate interest).

**Sharing:** Supabase (EU) and RevenueCat/app stores only as described. A share link lets anyone with it see that rota's display names and duty/leave days until you revoke it.

**Retention and deletion:** local data is removed with the app; cloud account data is deleted within [30] days of a request.

**Your rights (GDPR / KVKK):** access, correction, deletion, objection and portability — contact [email]; we reply within 30 days.

**Children:** not intended for anyone under 16.
