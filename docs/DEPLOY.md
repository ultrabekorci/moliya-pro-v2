# Vercel'ga deploy

## 1. Ma'lumotlar bazasi

Har qanday PostgreSQL 14+ mos keladi. Bepul variantlar:

| Xizmat | Bepul tarif | Izoh |
|---|---|---|
| [Neon](https://neon.tech) | 0.5 GB | Serverless uchun eng mos, avtomatik uxlaydi |
| [Supabase](https://supabase.com) | 500 MB | Bazani brauzerda ko'rish qulay |
| [Vercel Postgres](https://vercel.com/storage/postgres) | cheklangan | Vercel bilan bir joyda |

Baza yaratgach ulanish manzilini (`postgresql://…`) nusxalang.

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

## 4. Birinchi administrator

Sayt manzilini oching — "Birinchi ishga tushirish" oynasi ochiladi va
administrator hisobini yaratishni so'raydi.

> Bu oyna faqat bazada **birorta ham foydalanuvchi bo'lmaganda** ko'rinadi.
> Deploydan so'ng darhol administratorni yarating: aks holda saytni birinchi
> topgan odam uni yaratib olishi mumkin.

So'ng **Sozlamalar → Ma'lumotnomalar** bo'limidan firmalar, hisoblar va
savdo nuqtalarini o'zingizga moslang.

## 5. O'z domeningiz

Vercel → Project → **Settings → Domains** → domenni qo'shing va DNS
yozuvlarini ko'rsatilganidek sozlang. HTTPS avtomatik ulanadi.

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
