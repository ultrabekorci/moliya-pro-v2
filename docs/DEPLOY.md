# Vercel'ga deploy

## 1. Ma'lumotlar bazasi

Har qanday PostgreSQL 14+ mos keladi. Bepul variantlar:

| Xizmat | Bepul tarif | Izoh |
|---|---|---|
| [Neon](https://neon.tech) | 0.5 GB | Serverless uchun eng mos, avtomatik uxlaydi |
| [Supabase](https://supabase.com) | 500 MB | Bazani brauzerda ko'rish qulay |
| [Vercel Postgres](https://vercel.com/storage/postgres) | cheklangan | Vercel bilan bir joyda |

Baza yaratgach ulanish manzilini (`postgresql://…`) nusxalang.

> **Neon uchun:** "Pooled connection" manzilini oling (`-pooler` qo'shilgan).
> Serverless funksiyalar ko'p qisqa ulanish ochadi, hovuz shuni to'g'ri boshqaradi.

## 2. Vercel loyihasi

1. [vercel.com/new](https://vercel.com/new) → repozitoriyni import qiling.
2. Framework avtomatik aniqlanadi (Next.js). Build sozlamalarini o'zgartirmang.
3. **Environment Variables**:

| Nom | Qiymat | Kerakmi |
|---|---|---|
| `DATABASE_URL` | `postgresql://…` | Ha |
| `APP_TIMEZONE` | `Asia/Tashkent` | Tavsiya etiladi |

`APP_TIMEZONE` — hisobotlarda "bugun" qaysi mintaqa bo'yicha aniqlanishi.
Ko'rsatilmasa UTC olinadi.

4. **Deploy** tugmasini bosing.

## 3. Migratsiyalar

Migratsiyalar build vaqtida avtomatik ishlamaydi — bu ataylab: bir nechta
parallel deploy bir vaqtda sxemani o'zgartirib qo'ymasligi kerak.

Birinchi deploydan so'ng bir marta lokal kompyuteringizdan ishga tushiring:

```bash
git clone https://github.com/ultrabekorci/moliya-pro-v2 && cd moliya-pro-v2
npm install
DATABASE_URL='postgresql://…' npm run db:migrate
```

Keyinchalik sxema o'zgarganda ham xuddi shu buyruq.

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
