# Moliya-Pro

Kichik va o'rta biznes uchun moliyaviy boshqaruv tizimi.
**Next.js 15** + **TypeScript** + **PostgreSQL**, Vercel'da ishlaydi.

Kirim/chiqim/o'tkazma hisobi, ko'p valyutali hisoblar, firmalar kesimi,
rolga asoslangan huquqlar va amallar tarixi. Barcha biznes qoidalari —
firmalar, savdo nuqtalari, to'lov turlari, xarajat taqsimoti — **dastur ichida**
sozlanadi; kodda hech qanday tashkilot nomi yozilmagan.

Tizim **ko'p-tashkilotli (multi-tenant)**: har kim o'zi ro'yxatdan o'tib o'z
tashkilotini ochadi, xodimlarini taklif qiladi va o'z ma'lumoti bilan ishlaydi.
Bitta odam bir nechta tashkilotga a'zo bo'lishi mumkin — huquqlari har birida
alohida. Kirish uchun **email+parol**, **Google** yoki **Telegram**.

Xuddi shu ilova **Telegram bot ichida — mini ilova** sifatida ham ochiladi.
U yerda kirish **Telegram ID orqali**: hech qanday parol ham, Google ham
so'ralmaydi, chunki mini ilovaning ichki brauzerida Google oynasi ko'pincha
umuman ochilmaydi. Web versiyasi o'zgarishsiz qoladi —
[`docs/TELEGRAM.md`](docs/TELEGRAM.md).

---

## Ekranlar

| | |
|---|---|
| **Tranzaksiyalar** | Kirim / Chiqim / O'tkazma ro'yxati, hisoblar qoldig'i, sana bo'yicha filtr va qidiruv |
| **Dashboard** | KPI plitalari, avtomatik xulosalar, kirim/chiqim dinamikasi, firma yakunlari va o'zgarish kesimlari |
| **Sozlamalar** | Ma'lumotnomalar, xodimlar va huquqlar, umumiy parametrlar, valyuta kursi, hisobim, amallar tarixi |
| **Kirish** | Ro'yxatdan o'tish / kirish, taklif havolasi, parolni tiklash, email tasdiqlash |

Yorug' va qorong'i rejim; tashqi CSS/JS kutubxonasi yo'q (grafiklar ham qo'lda yozilgan SVG).

---

## Arxitektura

```
src/
├── shared/      Server va klient BIRGA ishlatadigan sof kod
│   ├── types.ts        Domen modeli
│   ├── money.ts        Butun sonli pul arifmetikasi (minor birlik)
│   ├── dates.ts        Vaqt mintaqasiga bog'liq bo'lmagan sana mantiqi
│   ├── permissions.ts  Ruxsatlar modeli (fail-closed)
│   ├── balance.ts      Balans hisoblash dvigateli
│   ├── stats.ts        Dashboard statistikasi
│   ├── validation.ts   Umumiy validatsiya qoidalari
│   └── api.ts          Klient ↔ server shartnomasi (tipizatsiyalangan)
│
├── db/          PostgreSQL (Drizzle ORM)
│   ├── schema.ts       Jadvallar, indekslar, tashqi kalitlar
│   ├── migrate.ts      Migratsiyalarni qo'llash
│   └── seed.ts         Boshlang'ich katalog
│
├── server/      Faqat serverda ishlaydigan kod
│   ├── rpc.ts          YAGONA API eshigi + ruxsat tekshiruvi jadvali
│   ├── session.ts      httpOnly cookie sessiyalari + ochiq tashkilot
│   ├── password.ts     scrypt xeshlash
│   ├── auth/           tokenlar, email (Resend), Google/Telegram
│   └── services/       accounts, organizations, catalog, transactions, fx, config, audit
│
├── app/         Next.js App Router
│   ├── api/rpc/        POST /api/rpc — yagona endpoint
│   ├── api/auth/       Google qaytish manzili
│   ├── api/telegram/   bot webhook’i (kirish tasdig’i, mini ilova tugmasi)
│   ├── login/          Kirish
│   ├── royxatdan-otish/ Ro'yxatdan o'tish
│   ├── taklif/         Taklif havolasi
│   ├── parolni-tiklash/ · tasdiqlash/ · tashkilot/yangi/
│   └── (app)/          dashboard · yozuvlar · sozlamalar
│
└── components/  React komponentlari (ui, charts, providers)
```

Klient va server `shared/` dagi **bitta** implementatsiyadan foydalanadi —
brauzerdagi hisob-kitob serverdagidan farq qilishi mumkin emas.

---

## Ishga tushirish (lokal)

### 1. Talablar

- Node.js 20+
- PostgreSQL 14+ (lokal yoki bulutda — [Neon](https://neon.tech), [Supabase](https://supabase.com))

### 2. Sozlash

```bash
git clone https://github.com/ultrabekorci/moliya-pro-v2 moliya-pro
cd moliya-pro
npm install

cp .env.example .env.local
# .env.local ichida DATABASE_URL ni to'ldiring
```

### 3. Ma'lumotlar bazasi

```bash
npm run db:migrate     # jadvallarni yaratadi
npm run db:seed        # boshlang'ich katalog (ixtiyoriy)
```

### 4. Ishga tushirish

```bash
npm run dev
```

`http://localhost:3000` ni oching → **Yangi hisob yaratish**. Ro'yxatdan
o'tgan zahotingiz sizga tegishli tashkilot ochiladi va siz uning **egasi**
bo'lasiz. Qolgan xodimlarni Sozlamalar → Xodimlar bo'limidan taklif qilasiz.

Google/Telegram tugmalari faqat tegishli muhit o'zgaruvchilari berilganda
ko'rinadi — `.env.example` ga qarang.

---

## Vercel'ga deploy

Batafsil: [`docs/DEPLOY.md`](docs/DEPLOY.md). Qisqacha:

1. Neon yoki Supabase'da bepul PostgreSQL yarating, ulanish manzilini nusxalang.
2. Vercel'da repozitoriyni import qiling.
3. **Environment Variables** bo'limiga qo'shing:
   - `DATABASE_URL` — bazaga ulanish manzili
   - `APP_TIMEZONE` — masalan `Asia/Tashkent`
   - `APP_URL` — saytning manzili (email va OAuth havolalari uchun)
   - ixtiyoriy: `RESEND_API_KEY` + `EMAIL_FROM`, `GOOGLE_CLIENT_ID` +
     `GOOGLE_CLIENT_SECRET`, `TELEGRAM_BOT_TOKEN` +
     `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` (shu ikkitasi berilsa Telegram
     ichidagi mini ilova ham o'zi yoqiladi)
4. Deploy qiling — migratsiyalar build paytida **avtomatik** qo'llanadi.
5. Saytni oching va ro'yxatdan o'ting — birinchi tashkilot o'zi ochiladi.

Bepul tarif kichik jamoa uchun yetarli; o'z domeningizni ulash ham bepul.

---

## Sozlash (kodni o'zgartirmasdan)

**Sozlamalar** bo'limidan boshqariladi:

- **Firmalar** — nechta bo'lsa shuncha. Har biriga umumiy xarajatlarni taqsimlash
  qoidasi: *daromadga proporsional*, *teng*, yoki *taqsimlanmasin*.
- **Hisoblar** (to'lov turlari) — Naqd, Uzcard, Humo, Bank, Dollar kassa…
  har biri o'z valyutasida (UZS, USD, EUR…).
- **Savdo nuqtalari** — firmaga biriktiriladi. `Daromadga kirmasin` bayrog'i bilan
  ichki kassa/direktor kabi nuqtalarni statistikadan chiqarish mumkin.
- **Kategoriyalar** — kirim / chiqim / ikkalasi.
- **Xodimlar** — 5 ta rol (egasi, administrator, menejer, operator, kuzatuvchi)
  va har bir bo'lim bo'yicha aniq huquqlar jadvali. Yangi xodim email'ga
  yuboriladigan taklif havolasi orqali qo'shiladi.
- **Umumiy** — tashkilot nomi, hisobot valyutasi, sessiya muddati, maksimal
  summa, kurs manbasi.
- **Hisobim** — kirish usullari (parol / Google / Telegram), Telegramni
  hisobga ulash (bot ichidagi ilova o'shanda alohida hisob ochmaydi),
  parolni o'zgartirish, email tasdiqlash, tashkilotni tark etish.

Har bir tashkilotning sozlamalari **alohida**: bir tashkilotda hisobot
valyutasi UZS, boshqasida USD bo'lishi mumkin.

---

## Eski (Google Sheets) versiyadan ko'chirish

Google Apps Script asosidagi versiya `v2-apps-script` branchida saqlangan.
Undagi ma'lumotni CSV orqali ko'chirish mumkin:

```bash
# Google Sheets → Fayl → Yuklab olish → CSV (har bir varaq alohida)
npm run import:v1 -- --data data.csv --transactions kirim-chiqim.csv --dry-run
npm run import:v1 -- --data data.csv --transactions kirim-chiqim.csv --users users.csv --org <tashkilot-slug>
```

Avval ilovada ro'yxatdan o'tib tashkilot oching — import o'sha tashkilotga
tushadi (`--org` bilan aniq ko'rsatiladi). `--dry-run` hech narsa yozmaydi,
faqat hisobot beradi. Batafsil:
[`docs/MIGRATION.md`](docs/MIGRATION.md).

---

## Buyruqlar

```bash
npm run dev          # ishlab chiqish serveri
npm run build        # ishlab chiqarish uchun yig'ish
npm run start        # yig'ilgan versiyani ishga tushirish
npm run typecheck    # TypeScript tekshiruvi
npm run lint         # ESLint
npm run test         # Vitest (110 ta test)
npm run coverage     # qamrov hisoboti
npm run check        # typecheck + lint + test
npm run db:generate  # sxema o'zgarishidan migratsiya yaratish
npm run db:migrate   # migratsiyalarni qo'llash
npm run db:studio    # bazani brauzerda ko'rish
npm run import:v1    # eski versiyadan ma'lumot ko'chirish
```

---

## Hujjatlar

- [`docs/TELEGRAM.md`](docs/TELEGRAM.md) — Telegram ichidagi mini ilova
- [`docs/SCHEMA.md`](docs/SCHEMA.md) — ma'lumotlar bazasi strukturasi
- [`docs/SECURITY.md`](docs/SECURITY.md) — xavfsizlik yechimlari
- [`docs/DEPLOY.md`](docs/DEPLOY.md) — Vercel'ga deploy
- [`docs/MIGRATION.md`](docs/MIGRATION.md) — eski versiyadan ko'chirish

## Litsenziya

[MIT](LICENSE)
