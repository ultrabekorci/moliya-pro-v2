# Xavfsizlik

Ilova mustaqil veb-sayt sifatida ishlaydi, shuning uchun himoya butunlay
o'z zimmasida. Quyida — qanday yechimlar qo'llangani va nima himoyalanmagani.

---

## Ko'p-tashkilotlilik (izolyatsiya)

Bu eng muhim chegara: bir tashkilot ma'lumoti boshqasiga hech qanday yo'l
bilan chiqmasligi kerak.

- Har bir moliyaviy jadval (`firms`, `accounts`, `points`, `categories`,
  `transactions`, `app_config`, `audit_log`) `organization_id` ustuniga ega va
  u **NOT NULL**.
- Servis funksiyalarining birortasi ham `organizationId` siz chaqirilmaydi —
  bu TypeScript darajasida majburlangan (parametr ixtiyoriy emas).
- Har bir so'rov `sessions.active_organization_id` dan tashkilotni oladi va
  a'zolikni **qaytadan** tekshiradi: a'zolik bekor qilingan yoki bloklangan
  bo'lsa, tashkilot sessiyadan darhol uziladi.
- Yozuvni `id` bo'yicha topish har doim `AND organization_id = …` bilan
  bajariladi. Boshqa tashkilotning `id` si yuborilsa `NOT_FOUND` qaytadi —
  ya'ni yozuv umuman borligini ham bilib bo'lmaydi.
- Nomlarning yagonaligi tashkilot ichida: `(organization_id, lower(name))`.
- Tashkilot almashtirilganda klientdagi holat butunlay qayta yaratiladi
  (`key={organizationId}`), ya'ni ekranda eskisidan hech narsa qolmaydi.

Tekshirilgan (52 ta uchdan-uchgacha tekshiruv): boshqa tashkilotning
firma `id` si bilan tahrirlash va o'chirish `NOT_FOUND`; a'zo bo'lmagan
tashkilotga `org.switch` — `NOT_FOUND`; ikkinchi tashkilotning yozuvlari
ro'yxati bo'sh.

## Autentifikatsiya

Uch xil kirish usuli bitta hisobga bog'lanadi (`identities` jadvali).

- **Parol `scrypt` bilan xeshlanadi** (`N=32768, r=8, p=1`, tuz har bir
  foydalanuvchi uchun alohida). `scrypt` xotira talab qiladigan KDF — GPU bilan
  tez tanlab bo'lmaydi. U Node yadrosida bor, ya'ni Vercel'da kompilyatsiya
  qilinadigan native modul kerak emas.
- Parametrlar xeshning o'zida saqlanadi (`scrypt$N$r$p$salt$hash`), shuning
  uchun kelajakda ularni oshirganda eski parollar ishlashda davom etadi.
- Solishtirish `timingSafeEqual` orqali — javob vaqtidan parolni tuslab bo'lmaydi.
- Foydalanuvchi topilmaganda ham parol tekshiruviga vaqt sarflanadi (soxta xesh),
  shuning uchun mavjud loginlarni javob vaqti bo'yicha aniqlash qiyin.
- Kirish xatosi har doim bir xil (`"Email yoki parol noto'g'ri"`) — qaysi email
  ro'yxatdan o'tganini aniqlab bo'lmaydi.

### Google (OpenID Connect)

- Avtorizatsiya kodi oqimi + **PKCE** (`S256`): kod ushlab qolinsa ham
  `code_verifier` siz foydasiz.
- `state` bazada saqlanadi, **bir marta** ishlatiladi va 10 daqiqada eskiradi
  (CSRF himoyasi).
- `id_token` imzosi Google JWKS kalitlari bilan **haqiqatan tekshiriladi**
  (RS256), so'ng `aud`, `iss` va `exp` solishtiriladi. Faqat dekodlash bilan
  cheklanilmaydi.
- Hisob email bo'yicha faqat email **tasdiqlangan** bo'lsa bog'lanadi — aks
  holda birov boshqaning emailini da'vo qilib hisobini egallashi mumkin edi.
- Mavjud hisobning emaili hali tasdiqlanmagan bo'lsa (ya'ni uni kim ochgani
  noma'lum), Google orqali kelgan email egasiga bog'lashdan oldin undagi
  parol, boshqa ulangan usullar va ochiq sessiyalar bekor qilinadi. Aks
  holda birov begona email bilan oldindan ro'yxatdan o'tib, egasi kelishini
  kutib turishi mumkin edi (account pre-hijacking).
- Taklif havolasi bilan ro'yxatdan o'tganda email faqat taklif AYNAN shu
  emailga yuborilgan bo'lsa tasdiqlangan hisoblanadi.

### Telegram

Ikki yo'l bor va ikkalasi ham bir xil hisobga olib keladi. (Login Widget
yo'li — `/api/auth/telegram/callback` — olib tashlangan.)

- Bot tokeni hech qachon klientga yoki bazaga tushmaydi. Bot API fayl
  manzilida (`api.telegram.org/file/bot<token>/…`) token turgani uchun
  avatar bot orqali olinmaydi, va bunday manzil `safeAvatarUrl` tomonidan
  har doim rad etiladi.

**Bot havolasi.**

- Har bir urinish uchun uchta qiymat yasaladi: `linkCode` (faqat havolada),
  `pollKey` (faqat brauzerda) va `confirmCode` (ikkalasida ham ko'rinadi).
  Havolani ko'rib qolgan odam sessiyani o'zlashtira olmaydi — `pollKey`
  unda yo'q; begonaga havola yuborib uning nomidan kirmoqchi bo'lsa —
  botdagi kod brauzerdagiga mos kelmaydi.
- Urinish **10 daqiqa** yashaydi va ishlatilgach qatori o'chiriladi:
  bitta havola bir martalik.
- Webhook `X-Telegram-Bot-Api-Secret-Token` bilan tekshiriladi; maxfiy so'z
  bot tokenidan keltirib chiqariladi va `timingSafeEqual` bilan
  solishtiriladi, ya'ni tokensiz soxta yangilanish yuborib bo'lmaydi.

**Mini ilova (Telegram ichida).**

- Telegram bergan `initData` imzosi tekshiriladi: kalit —
  `HMAC_SHA256("WebAppData", bot_token)`, tekshiruv qatoriga `hash` va
  `signature` kirmaydi; natija `timingSafeEqual` bilan solishtiriladi.
  Widget qoidasidan (`SHA256(bot_token)`) ataylab farq qiladi va ikkalasi
  bir-birining o'rnini bosa olmasligi test bilan qamrab olingan
  (`tests/telegram-webapp.test.ts`).
- 24 soatdan eski `initData` qabul qilinmaydi; foydalanuvchisi yo'q
  (kanal nomidan ochilgan) holatda kirish berilmaydi.
- Klient yuborgan Telegram ID ga imzo tasdiqlangunicha hech qanday ishonch
  bildirilmaydi — hisob aynan tekshirilgan ID ga bog'lanadi.

Telegram email bermaydi, shuning uchun bunday hisob email bilan **avtomatik
bog'lanmaydi** — foydalanuvchi keyin o'zi email/parol qo'shadi, yoki mavjud
hisobiga Telegramni **Sozlamalar → Kirish usullari** dan ulaydi (bunda
Telegram ID boshqa hisobga bog'langan bo'lsa amal rad etiladi). Yo'llar
`tests/telegram.test.ts` va `tests/telegram-webapp.test.ts` da qamrab
olingan.

### Bir martalik havolalar

- Email tasdiqlash (3 kun), parolni tiklash (1 soat), taklif (7 kun).
- Bazada tokenning **SHA-256 xeshi** saqlanadi, tokenning o'zi emas.
- Token `UPDATE … WHERE used_at IS NULL RETURNING` bilan atomar
  «iste'mol qilinadi» — bir vaqtda ikki marta ishlatib bo'lmaydi.
- Parolni tiklash so'rovi hisob topilmasa ham **muvaffaqiyat** qaytaradi,
  aks holda qaysi email ro'yxatdan o'tganini aniqlab olish mumkin bo'lardi.
- Parol tiklangach barcha sessiyalar bekor qilinadi.
- Oxirgi kirish usulini uzib bo'lmaydi — foydalanuvchi o'zini qulflab
  qo'ymasligi uchun.

## Sessiyalar

- Token **`httpOnly` cookie**'da: brauzerdagi JavaScript uni o'qiy olmaydi,
  ya'ni XSS orqali o'g'irlab bo'lmaydi.
- Cookie `secure` (ishlab chiqarishda), `sameSite=lax`, `path=/`. Telegram
  mini ilovasida ochilgan sessiya bundan mustasno: Telegram Web sahifani
  `iframe` da ko'rsatgani uchun u `sameSite=none; secure; partitioned`
  bilan qo'yiladi (web'dagi sessiyalarga tegmaydi).
- Bazada tokenning o'zi emas, **SHA-256 xeshi** saqlanadi: baza nusxasi sizib
  chiqsa ham tayyor token qo'lga tushmaydi.
- Sessiyada **ochiq tashkilot** ham saqlanadi (`active_organization_id`), ya'ni
  tashkilot almashtirish serverdagi aniq amal — klient uni o'zgartira olmaydi.
- Muddati sozlamadan boshqariladi (standart: 8 soat); yangilanganda token
  aylanadi (rotation).
- Parol o'zgarganda, foydalanuvchi bloklanganda yoki logini o'zgarganda uning
  **barcha sessiyalari** bekor qilinadi.
- Muddati o'tganlari har bir muvaffaqiyatli loginda tozalanadi.

## Ruxsatlar

- Yagona kirish nuqtasi: `POST /api/rpc` → [`src/server/rpc.ts`](../src/server/rpc.ts).
- Har bir metod uchun kerakli ruxsat `GUARDS` jadvalida e'lon qilingan.
  Ro'yxatga kiritilmagan metod umuman chaqirilmaydi (**fail-closed**).
- `can()` funksiyasi ruxsat aniq `true` deb belgilanmagan bo'lsa — rad etadi.
- `owner` va `admin` rolini shaxsiy sozlama bilan cheklab bo'lmaydi (o'zini
  qulflab qo'yishning oldi olinadi).
- **Egasi himoyalangan**: uni ro'yxatdan chiqarib bo'lmaydi, rolini faqat
  boshqa egasi o'zgartira oladi, o'zidan egalikni olib tashlay olmaydi va
  tashkilotda kamida bitta egasi qolishi shart. Yagona egasi tashkilotni tark
  eta olmaydi.
- `owner` rolini faqat egasining o'zi bera oladi (taklifda ham, tahrirlashda ham).
- Foydalanuvchiga shaxsiy huquqlar berilgan bo'lsa, ular **to'liq to'plam**
  bo'lib xizmat qiladi — rol standarti ustiga qo'shilmaydi. Shu sababli
  "Xodimlar" oynasidagi jadval haqiqiy huquqlarni ko'rsatadi.
- `tx.list` / `tx.listGrouped` natijasi foydalanuvchi ko'ra oladigan turlar
  bilan **serverda** cheklanadi — klient qanday filtr yuborishidan qat'i nazar.

Tekshirilgan: faqat `income.view` huquqiga ega foydalanuvchi uchun chiqim
ro'yxati ham, yozuv yaratish ham `FORBIDDEN` qaytaradi.

## Brute-force

Ketma-ket muvaffaqiyatsiz urinishlar `login_attempts` jadvalida email bo'yicha
sanaladi; chegaradan (standart: 5) oshsa kirish belgilangan muddatga
(standart: 15 daqiqa) bloklanadi. Kirish tashkilotgacha bo'lgan bosqich
bo'lgani uchun qiymatlar muhit o'zgaruvchilaridan olinadi:
`MAX_LOGIN_ATTEMPTS`, `LOGIN_LOCKOUT_MINUTES`.

## XSS

React JSX matnni avtomatik ekranlaydi va ilovada `dangerouslySetInnerHTML`
foydalanuvchi ma'lumoti uchun **ishlatilmaydi** (yagona joyi — mavzu tanlash
skripti, u statik matn).

Tekshirilgan: izohga `<img src=x onerror=alert(1)>` yozilganda u jadvalda oddiy
matn bo'lib chiqadi, DOM'da hech qanday element yaratilmaydi.

## HTTP sarlavhalari

[`next.config.ts`](../next.config.ts) da barcha javoblarga qo'yiladi:

| Sarlavha | Qiymat |
|---|---|
| `Content-Security-Policy` | `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'` … |
| `X-Frame-Options` | `DENY` — clickjacking taqiqlanadi (mini ilovada yuborilmaydi, pastga qarang) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | kamera/mikrofon/geolokatsiya o'chirilgan |

Ilova tashqi skript yoki shrift yuklamaydi, shuning uchun CSP qat'iy.

**Yagona istisno — Telegram widget'i.** U rasmiy skriptni `telegram.org`
dan yuklaydi va `oauth.telegram.org` dagi iframe'ni chizadi. Shuning uchun
`script-src`, `img-src` va `frame-src` faqat **Telegram yoqilgan bo'lsa**
kengaytiriladi — [`next.config.ts`](../next.config.ts). Avatarlar uchun
`api.telegram.org` doim ochiq.

**Mini ilova yoqilganda** (`TELEGRAM_MINI_APP` ≠ `0`) sahifani joylashtirish
faqat `web.telegram.org`, `webk.telegram.org` va `webz.telegram.org` ga
ruxsat etiladi — Telegram Web mini ilovani `iframe` da ochadi. Boshqa hech
qaysi saytga emas. `X-Frame-Options` ro'yxatni tushunmagani uchun o'shanda
umuman yuborilmaydi va uning vazifasini aniqroq `frame-ancestors` bajaradi.

Sarlavhalar build paytida hisoblanadi, shuning uchun bu o'zgaruvchilarni
qo'shgandan keyin **qayta deploy qilish shart**.

## Ma'lumot yaxlitligi

- Guruhni tahrirlash **bitta ma'lumotlar bazasi tranzaksiyasida** bajariladi
  (`SELECT … FOR UPDATE` bilan), ya'ni oraliq holat ko'rinmaydi va bir vaqtda
  ikki foydalanuvchi tahrirlasa ham yozuvlar buzilmaydi.
- Identifikatorlar — `uuid`; tashqi kalitlar `RESTRICT` bilan himoyalangan.
- Tranzaksiyalar yumshoq o'chiriladi; kim va qachon o'chirgani `audit_log` da qoladi.
- Katalog yozuvini o'chirish, agar u tranzaksiyalarda ishlatilgan bo'lsa,
  taqiqlanadi — o'rniga "nofaol" qilish taklif etiladi.
- Pul butun son (minor birlik) sifatida saqlanadi — float yig'indi xatosi yo'q.

## Xato xabarlari

Kutilmagan istisnolar klientga umumiy xabar bilan qaytariladi
(`"Serverda kutilmagan xatolik yuz berdi"`); tafsilot faqat server jurnalida.
Bu SQL tuzilishi yoki fayl yo'llari sizib chiqishining oldini oladi.

---

## Nima himoyalanmaydi

Bu ro'yxat ataylab ochiq:

- **Ikki bosqichli tasdiqlash (2FA) yo'q.** Kerak bo'lsa qo'shish mumkin.
- **Tashkilotlar orasida ma'lumot ko'chirish yo'q.** Har biri butunlay alohida.
- **Ma'lumotlar bazasiga to'g'ridan-to'g'ri kirish.** `DATABASE_URL` ni bilgan
  har qanday odam hamma narsani ko'ra oladi — uni faqat Vercel'ning
  Environment Variables bo'limida saqlang, kodga yozmang.
- **Ochiq ro'yxatdan o'tish.** Standart holatda saytni topgan istalgan odam
  o'ziga hisob va tashkilot ocha oladi (o'z tashkiloti — sizning ma'lumotingizga
  kira olmaydi). Buni yopish uchun `DISABLE_SIGNUP=1` qo'ying; shunda yangi
  odam faqat taklif havolasi orqali qo'shiladi.
- **Taklif havolasini uzatish.** Havolani qo'lga kiritgan odam uni istalgan
  hisob bilan qabul qila oladi (token — yagona sir). Havolani faqat
  mo'ljallangan odamga yuboring.
- **Email yuborish sozlanmaganda.** `RESEND_API_KEY` bo'lmasa taklif havolasi
  ekranda ko'rsatiladi va uni administratorning o'zi uzatadi; parolni tiklash
  esa umuman ishlamaydi.
- **Zaxira nusxa.** Baza xizmatingizning zaxira sozlamalarini yoqib qo'ying
  (Neon/Supabase'da bepul tarifda ham bor).
- **Jurnal (log) tarkibi.** Server xatolari Vercel jurnaliga tushadi; u yerga
  kirish huquqi bor odam texnik tafsilotlarni ko'radi.

## Zaiflik topsangiz

Muammoni ommaviy issue sifatida ochmang — repozitoriy egasiga to'g'ridan-to'g'ri yozing.
