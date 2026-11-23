# Vercel'ga deploy

## 1. Ma'lumotlar bazasi

Har qanday PostgreSQL 14+ mos keladi. Bepul variantlar:

| Xizmat | Bepul tarif | Izoh |
|---|---|---|
| [Neon](https://neon.tech) | 0.5 GB | Serverless uchun eng mos, avtomatik uxlaydi |
| [Supabase](https://supabase.com) | 500 MB | Bazani brauzerda ko'rish qulay |
| [Vercel Postgres](https://vercel.com/storage/postgres) | cheklangan | Vercel bilan bir joyda |

Baza yaratgach ulanish manzilini (`postgresql://…`) nusxalang.

> **Supabase** ishlatsangiz (yoki Neon'dan ko'chsangiz) — qaysi manzil qayerga
> borishi va ma'lumotni qanday olib o'tish [`SUPABASE.md`](SUPABASE.md) da.

### Neon: qaysi manzilni olish kerak

Neon panelida **Connect** tugmasini bosing. Chiqadigan oynada:

- **Connection pooling** yoqilgan bo'lsin — manzil ichida `-pooler` bo'ladi.
  Serverless funksiyalar ko'p qisqa ulanish ochadi, hovuz shuni to'g'ri boshqaradi.
- Drayver sifatida **`psql`** yoki **Node.js → `postgres.js`** tanlansa bo'ladi —
  ikkalasi ham bir xil `postgresql://…` satrini beradi.

Satr taxminan shunday ko'rinadi:

```
postgresql://neondb_owner:PAROL@ep-xxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require
```

> **`channel_binding=require` haqida.** Neon uni satrga qo'shadi, lekin
> `postgres.js` drayveri uni tushunmaydi va PostgreSQL
> `unrecognized configuration parameter "channel_binding"` xatosini beradi.
> Ilova bu parametrni **avtomatik olib tashlaydi**, shuning uchun satrni
> qanday nusxalasangiz, shundayligicha qo'yaverishingiz mumkin.

### Migratsiyalar uchun to'g'ridan-to'g'ri ulanish (ixtiyoriy)

Agar xohlasangiz, `DATABASE_URL_UNPOOLED` nomi bilan **pooler'siz** manzilni ham
qo'shing (Neon Connect oynasida "Connection pooling" ni o'chirsangiz chiqadi).
Migratsiyalar (DDL) o'shandan foydalanadi — bu ishonchliroq. Qo'shilmasa
`DATABASE_URL` ishlatiladi.

## 2. Vercel loyihasi

1. [vercel.com/new](https://vercel.com/new) → repozitoriyni import qiling.
2. Framework avtomatik aniqlanadi (Next.js). Build sozlamalarini o'zgartirmang.
3. **Environment Variables**:

| Nom | Qiymat | Kerakmi |
|---|---|---|
| `DATABASE_URL` | `postgresql://…` (pooled) | Ha |
| `DATABASE_URL_UNPOOLED` | `postgresql://…` (pooler'siz) | Yo'q, lekin foydali |
| `APP_TIMEZONE` | `Asia/Tashkent` | Tavsiya etiladi |
| `APP_URL` | `https://sizning-sayt.vercel.app` | Email/OAuth havolalari uchun |
| `NEXT_PUBLIC_APP_NAME` | `Moliya-Pro` | Yo'q |
| `DISABLE_SIGNUP` | `1` — ochiq ro'yxatdan o'tishni yopadi | Yo'q |

Kirish usullari uchun (har biri ixtiyoriy, to'liq ro'yxat `.env.example` da):

| Nom | Nima uchun |
|---|---|
| `RESEND_API_KEY`, `EMAIL_FROM` | Taklif, email tasdiqlash, parolni tiklash |
| `GEMINI_API_KEY` | Hisobotdagi «Xulosa yozdirish» tugmasi |
| `GEMINI_MODEL` | Model nomi. Berilmasa dastur mavjudlaridan o'zi tanlaydi |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | «Google bilan davom etish» |
| `TELEGRAM_BOT_TOKEN`, `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` | Telegram tugmasi va bot ichidagi mini ilova |

Berilmagan usul kirish oynasida **umuman ko'rsatilmaydi** — ishlamaydigan
tugma chiqib qolmaydi.

Uchala muhitga ham (**Production**, **Preview**, **Development**) belgilang —
aks holda preview deploylar bazani topa olmaydi.

> Muhit o'zgaruvchisini qo'shgandan yoki o'zgartirgandan so'ng **qayta deploy**
> qilish shart: ular build va ishga tushish paytida o'qiladi.

`APP_TIMEZONE` — hisobotlarda "bugun" qaysi mintaqa bo'yicha aniqlanishi.
Ko'rsatilmasa UTC olinadi.

4. **Deploy** tugmasini bosing.

## 3. Migratsiyalar — avtomatik

Qo'shimcha amal talab qilinmaydi. `npm run build` ichida migratsiyalar
avtomatik qo'llanadi:

```json
"build": "tsx src/db/migrate.ts --soft && next build"
```

Ya'ni har bir deployda sxema yangilanadi. Migratsiyalar `__drizzle_migrations`
jadvalida qayd qilinadi — allaqachon qo'llanganlari qayta ishlamaydi.

`--soft` degani: `DATABASE_URL` hali qo'shilmagan bo'lsa yoki baza vaqtincha
javob bermasa, build to'xtamaydi — jurnalga ogohlantirish yoziladi va keyingi
deployda qayta urinib ko'riladi.

Kerak bo'lsa qo'lda ham ishga tushirish mumkin:

```bash
DATABASE_URL='postgresql://…' npm run db:migrate
```

> **Agar sayt `relation "app_config" does not exist` xatosini bersa** — bu
> migratsiyalar qo'llanmaganini bildiradi. `DATABASE_URL` to'g'ri
> qo'shilganini tekshiring va Vercel'da **Redeploy** tugmasini bosing
> (build jurnalida `✔ Migratsiyalar qo'llandi` yozuvi ko'rinishi kerak).
> Muqobil yo'l: Neon → SQL Editor'ni ochib, repozitoriydagi
> `drizzle/0000_init.sql` faylining mazmunini o'sha yerga qo'ying.

## 4. Birinchi hisob va tashkilot

Sayt manzilini oching → **Yangi hisob yaratish**. Ro'yxatdan o'tgan zahotingiz
sizga tegishli tashkilot ochiladi va siz uning **egasi** bo'lasiz.

So'ng:

1. **Sozlamalar → Umumiy** — tashkilot nomi va hisobot valyutasi.
2. **Sozlamalar → Ma'lumotnomalar** — firmalar, hisoblar, savdo nuqtalari.
3. **Sozlamalar → Xodimlar** — xodimlarni email orqali taklif qiling.
   `RESEND_API_KEY` berilmagan bo'lsa havola ekranda ko'rsatiladi va uni
   o'zingiz uzatasiz.

> Standart holatda saytni topgan istalgan odam o'ziga **alohida** hisob va
> tashkilot ocha oladi — sizning ma'lumotingizga kira olmaydi. Buni butunlay
> yopish uchun `DISABLE_SIGNUP=1` qo'ying; shunda faqat taklif orqali
> qo'shilish mumkin bo'ladi.

## 5. Google va Telegram (ixtiyoriy)

### Google

1. [Google Cloud Console](https://console.cloud.google.com) → **APIs & Services
   → Credentials → Create credentials → OAuth client ID → Web application**.
2. **Authorized redirect URIs** ga qo'shing:
   `https://sizning-sayt.vercel.app/api/auth/google/callback`
3. Chiqqan `Client ID` va `Client secret` ni Vercel'ga qo'ying.

### Telegram

**1. Bot yarating.** Telegramda [@BotFather](https://t.me/BotFather) — `/newbot`.
Chiqqan tokenni saqlang.

**2. Domenni bog'lang.** O'sha yerda `/setdomain` — botni tanlang — domenni
yozing. Faqat domen, `https://` va yo'lsiz:

```
moliya-pro-v2.vercel.app
```

Bu **widget uchun shart**. Bitta botga bitta domen: preview manzillarida
(`...-git-branch-...vercel.app`) widget ishlamaydi.

**3. Vercel'ga uchta o'zgaruvchi qo'ying** (Settings — Environment Variables,
All Environments):

| Nomi | Qiymati | Nima uchun |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | BotFather bergan token | Imzoni tekshirish |
| `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` | `MoliyaProBot` — **faqat nom** | Widget tugmasi |
| `APP_URL` | `https://moliya-pro-v2.vercel.app` | Webhook va mini ilova manzili |

Bot nomida `@` ham, `https://t.me/...` ham bo'lmasin — kod uni tozalashga
urinadi, lekin to'g'ri yozgan ma'qul.

**4. Qayta deploy qiling.** CSP sarlavhalari build paytida hisoblanadi,
ya'ni o'zgaruvchini qo'shibgina qo'yish yetmaydi.

#### Telegram ichidagi mini ilova

Yuqoridagi ikkita o'zgaruvchi berilgan zahoti **mini ilova ham yoqiladi**:
xuddi shu sayt bot oynasining ichida ochiladi va u yerda kirish Telegram ID
orqali bo'ladi. Webhook ham, botning «Ilovani ochish» tugmasi ham o'zi
sozlanadi — BotFather'da qo'shimcha ish yo'q. Qo'shimcha o'zgaruvchi
qo'shish shart emas; **o'chirish** kerak bo'lsagina `TELEGRAM_MINI_APP` ni
`0` qiymati bilan qo'shasiz. Batafsil: [`TELEGRAM.md`](TELEGRAM.md).

#### Web'da ikkita yo'l bor

Asosiysi — **widget**: Telegram tugmasi, telefon raqami, tasdiq xabari.

Tagida — «Tasdiq xabari kelmayaptimi? Bot orqali kiring». Bu ikkinchi yo'l
telefon raqamini umuman so'ramaydi: odam botni o'zi ochib tasdiqlaydi. U
domenga bog'liq emas, ya'ni preview manzillarida ham ishlaydi. Widget
yuklanmasa sahifa unga o'zi o'tadi.

#### Nima ishlamayotganini qanday bilish mumkin

- **«Bot domain invalid»** — 2-qadam bajarilmagan yoki boshqa domen yozilgan.
- **Telefondan keyin xabar kelmasa** — oynadagi mamlakat kodini tekshiring: u
  IP bo'yicha tanlanadi va Telegram hisobingiz boshqa mamlakat raqamiga
  bog'langan bo'lishi mumkin.
- **«Telegram imzosi tasdiqlanmadi»** — `TELEGRAM_BOT_TOKEN` va
  `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` turli botlarniki. Server jurnalida
  ikkala nom ham yozib qo'yiladi.

### AI xulosasi (Google Gemini)

1. [aistudio.google.com/apikey](https://aistudio.google.com/apikey) → **Create API key**.
2. Kalitni `GEMINI_API_KEY` sifatida Vercel'ga qo'ying.
3. Model nomini yozish SHART EMAS: dastur kalit uchun mavjud modellar
   ro'yxatini Google'dan so'rab, mos birini o'zi tanlaydi. Aniq bir nom
   kerak bo'lsa `GEMINI_MODEL` ni qo'shing.

Kalit berilmasa Hisobotlardagi tugma **umuman ko'rsatilmaydi**, qolgan
hamma narsa o'z holicha ishlayveradi.

> **Nima jo'natiladi.** Faqat jamlanma: davr yakunlari, firma kesimi va eng
> katta oltita nuqta/kategoriya. Bitta ham yozuv, izoh yoki xodim ismi
> jo'natilmaydi. Shunga qaramay bepul tarifda Google so'rovlardan o'z
> mahsulotini yaxshilash uchun foydalanishi mumkin — pullik tarifda esa
> yo'q. Chaqiruv faqat serverda bajariladi, kalit brauzerga chiqmaydi.

### Email (Resend)

1. [resend.com](https://resend.com) → domeningizni tasdiqlang (DNS yozuvlari).
2. API kalit yarating → `RESEND_API_KEY`.
3. `EMAIL_FROM` — masalan `Moliya-Pro <no-reply@sizning-domeningiz.uz>`.

Email sozlanmasa ilova ishlashda davom etadi: taklif havolasi ekranda
ko'rsatiladi, lekin parolni tiklash o'chiq bo'ladi.

## 6. O'z domeningiz

Vercel → Project → **Settings → Domains** → domenni qo'shing va DNS
yozuvlarini ko'rsatilganidek sozlang. HTTPS avtomatik ulanadi.

> Domenni o'zgartirgach `APP_URL` ni yangilang va Google'dagi redirect URI
> hamda BotFather'dagi domenni ham to'g'rilang.

---

## Boshqa platformalar

Ilova oddiy Next.js loyihasi, shuning uchun Node.js ishlaydigan istalgan joyda
turadi (Railway, Render, Fly.io, o'z serveringiz):

```bash
npm ci
npm run build
DATABASE_URL='…' npm run start   # 3000-portda
```

Docker uchun `node:20-alpine` bazasi yetarli; `DATABASE_URL` ni muhit
o'zgaruvchisi sifatida bering.

---

## Ishlash va xarajat

- Sahifalar `force-dynamic` — sessiya har bir so'rovda tekshiriladi.
- Ro'yxatlar serverda filtrlanadi va sahifalanadi; balans SQL `GROUP BY`
  bilan hisoblanadi, butun jadval xotiraga yuklanmaydi.
- Klient paketining hajmi ~110 KB (tashqi UI kutubxonasi yo'q).
- Kichik jamoa uchun Vercel + Neon bepul tariflari yetarli.

## Xizmat ko'rsatish

Muddati o'tgan sessiyalar har bir muvaffaqiyatli loginda tozalanadi.
Agar alohida tozalash kerak bo'lsa, Vercel Cron orqali oddiy route qo'shishingiz
mumkin — hozircha shart emas.
