# Neon → Supabase ko'chish

Ilova kodi Supabase bilan o'zgarishsiz ishlaydi (oddiy PostgreSQL, `postgres.js`,
`prepare: false`). Ko'chish — bu ma'lumotni olib o'tish va Vercel'dagi manzilni
almashtirish. Ishni sayt kam ishlatiladigan paytda qiling: ko'chirish davomida
eski bazaga yozilgan narsa yangisiga tushmaydi.

## 1. Supabase loyihasi

1. [supabase.com](https://supabase.com) → **New project**.
2. **Region** — Vercel funksiyalari turgan joyga yaqin (Vercel → Project →
   Settings → Functions → Region). Hozirgi Neon bazasi `us-east-2` da; Vercel
   standart `iad1` (Washington) bo'lsa, **East US (North Virginia)** ni tanlang.
   Quyidagi misollardagi `eu-central-1` o'rniga o'z mintaqangiz turadi.
3. **Database password** ni saqlab qo'ying. Unda `@ : / ? #` kabi belgilar
   bo'lsa, manzilga qo'yishda URL-kodlash kerak — oddiy harf-raqamli parol qulay.

## 2. Ulanish manzillari

Loyihada yuqoridagi **Connect** tugmasi → **Connection string** oynasi.
Bizga ikkitasi kerak:

| Supabase'da nomi | Port | Qayerga |
|---|---|---|
| **Transaction pooler** | `6543` | Vercel: `DATABASE_URL` (ilova ishlashi) |
| **Session pooler** | `5432` | Vercel: `DATABASE_URL_UNPOOLED` (migratsiyalar) va ko'chirish skripti |

Ikkalasi taxminan shunday:

```
postgresql://postgres.abcdefgh:PAROL@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require
postgresql://postgres.abcdefgh:PAROL@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require
```

`[YOUR-PASSWORD]` o'rniga parolni qo'ying va oxiriga `?sslmode=require` qo'shing.

> **«Direct connection» (`db.xxx.supabase.co`) ni ishlatmang.** U faqat IPv6
> orqali ishlaydi — Vercel ham, ko'p uy internetlari ham unga ulana olmaydi.

## 3. Data API'ni yopish

Supabase `public` sxemasini avtomatik ravishda REST API (`anon` kalit) orqali
ochadi. Ilovaga bu kerak emas.

- `0009_lock_public_api` migratsiyasi buni o'zi yopadi: har bir jadvalda RLS
  yoqiladi va `anon`/`authenticated` rollaridan huquqlar olinadi.
- Qo'shimcha ehtiyot uchun: **Project Settings → Data API** → **Enable Data API**
  ni o'chiring (yoki «Exposed schemas» dan `public` ni olib tashlang).

## 4. Ma'lumotni ko'chirish

Loyiha papkasida `.env.migrate.local` fayl yarating (u `.gitignore` da, gitga
tushmaydi):

```
SOURCE_DATABASE_URL=postgresql://...neon.tech/neondb?sslmode=require
TARGET_DATABASE_URL=postgresql://postgres.abcdefgh:PAROL@aws-0-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require
```

- `SOURCE` — Neon manzili, imkoni bo'lsa **pooler'siz** (`-pooler` so'zi yo'q).
- `TARGET` — Supabase **Session pooler** (5432).

So'ng:

```bash
npm ci
npm run db:copy
```

Skript nima qiladi:

1. Supabase'ga migratsiyalarni qo'llaydi — jadvallar paydo bo'ladi.
2. Supabase bo'shligini tekshiradi (bo'sh bo'lmasa to'xtaydi).
3. Har bir jadvalni `COPY` bilan oqim qilib ko'chiradi. Hammasi bitta
   tranzaksiyada: xato chiqsa Supabase bo'sh qoladi.
4. Har bir jadvalda qatorlar sonini solishtirib, jadval chiqaradi.

Neon'ga faqat o'qish uchun ulaniladi, u o'zgarmaydi. Sessiyalar ham
ko'chadi, ya'ni foydalanuvchilar tizimdan chiqib ketmaydi.

Qayta urinish kerak bo'lsa (masalan son mos kelmasa):

```bash
npm run db:copy -- --truncate
```

**«manbada … ustun(lar)i yo'q»** desa — Neon eski sxemada qolgan. Avval
Neon'ga migratsiyalarni qo'llang (joriy kodni deploy qilish yetarli) va qayta
ishga tushiring.

## 5. Vercel'ni almashtirish

1. **Neon integratsiyasi ulangan bo'lsa — avval uzing** (Vercel → Project →
   Settings → Integrations yoki Storage). Aks holda u `DATABASE_URL` ni o'zi
   boshqaradi va qo'lda yozgan qiymatingizni qaytarib qo'yadi.
2. **Settings → Environment Variables** (uchala muhit uchun):
   - `DATABASE_URL` = Transaction pooler (6543)
   - `DATABASE_URL_UNPOOLED` = Session pooler (5432)
   - Neon qoldirgan `PGHOST`, `POSTGRES_URL` va boshqalarni o'chiring.
3. **Redeploy**. Build jurnalida `✔ Migratsiyalar qo‘llandi` ko'rinishi kerak.
4. Saytga kiring: yozuvlar, balanslar, oylik joyida ekanini tekshiring.

## 6. Keyin

- Neon bazasini **kamida bir hafta** zaxira sifatida qoldiring, keyin o'chiring.
- `.env.migrate.local` ni o'chiring — unda ikkala bazaning paroli bor.
- Supabase bepul tarifida loyiha **7 kun faoliyatsiz** qolsa uxlab qoladi va
  qo'lda uyg'otish kerak bo'ladi. Doimiy ishlatiladigan sayt uchun muammo emas.
- Yangi jadval qo'shilganda Data API orqali ochilib qolmaydi: `0009`
  migratsiyasi `anon`/`authenticated` uchun standart huquqlarni ham olib tashlagan.
