# Telegram ichidagi mini ilova

Moliya-Pro'ning **o'sha web versiyasi** Telegram botining ichida ham
ochiladi — alohida ilova yozilmagan, sayt bir joyda turadi.

Farqi bitta, lekin muhim: **Telegram ichida Google bilan kirish deyarli
ishlamaydi** (mini ilova o'z ichki brauzerida ochiladi, Google esa unda
ko'pincha oynani umuman ko'rsatmaydi). Shuning uchun u yerda kirish
**Telegram ID orqali** bo'ladi — hech narsa so'ralmaydi.

---

## Qanday ishlaydi

Telegram mini ilovani ochganda sahifaga `initData` beradi: foydalanuvchining
`id`, ismi, `username`, avatari — va shularning ustidan **bot tokeni bilan
qo'yilgan imzo**.

```
secret_key        = HMAC_SHA256(kalit: "WebAppData", data: bot_token)
data_check_string = `hash` va `signature` dan boshqa maydonlar, alifbo
                    tartibida, `\n` bilan ulangan
hash              = HMAC_SHA256(kalit: secret_key, data: data_check_string)
```

Server aynan shuni qaytadan hisoblaydi va `timingSafeEqual` bilan
solishtiradi ([`src/server/auth/telegram-webapp.ts`](../src/server/auth/telegram-webapp.ts)).
Ya'ni klient yuborgan Telegram ID ga **imzo tasdiqlangunicha** hech qanday
ishonch yo'q — soxta ID bilan boshqaning hisobiga kirib bo'lmaydi.

Imzo to'g'ri chiqsa:

1. shu Telegram ID ga bog'langan hisob qidiriladi (`identities` jadvali,
   `provider = 'telegram'`);
2. topilmasa — o'sha zahoti yangi hisob ochiladi va Telegram ID unga
   bog'lanadi (keyingi safar odam **aynan shu hisobga** tushadi);
3. odatiy `httpOnly` sessiya cookie'si qo'yiladi — bundan keyin ilova
   web'dagidek ishlaydi.

Web versiyada esa hech narsa o'zgarmadi: email+parol, Google va Telegram
tugmasi joyida.

### Sayt hisobini Telegram bilan bog'lash

Odam avval saytda Google yoki parol bilan ro'yxatdan o'tgan bo'lsa, Telegram
uni tanimaydi — mini ilova unga **alohida** hisob ochib yuborardi. Shuning
uchun saytda (brauzerda) bir marta: **Sozlamalar → Kirish usullari →
«Telegramni ulash»**. Tugma qisqa umrli havola beradi, odam botni ochib
tasdiqlaydi va Telegram ID o'sha hisobga bog'lanadi. Shundan keyin bot ham,
sayt ham bitta hisobni ochadi.

---

## Sozlash

### 1. Bot

[@BotFather](https://t.me/BotFather) → `/newbot` → tokenni nusxalang.

### 2. Muhit o'zgaruvchilari

Uchtasi kerak, boshqasi emas:

| Kalit | Qiymat |
|---|---|
| `TELEGRAM_BOT_TOKEN` | BotFather bergan token |
| `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` | bot nomi, masalan `moliyapro_bot` |
| `APP_URL` | saytning aniq manzili (`https://…`) |

**`TELEGRAM_MINI_APP` ni qo'shish SHART EMAS** — yuqoridagilar berilgan bo'lsa
mini ilova o'zi yoqiladi. Uni faqat **o'chirish** kerak bo'lganda, qiymati
`0` bilan qo'shasiz (Vercel bo'sh qiymatni qabul qilmaydi, shuning uchun
«bo'sh qo'shib qo'yish» degan yo'l yo'q; ataylab yoqib qo'ymoqchi bo'lsangiz
`1` yozing).

Vercel'da qo'shgach **qayta deploy qiling**: sarlavhalar build paytida
hisoblanadi.

### 3. Hammasi

Boshqa hech narsa qilish shart emas. Sayt ochilganda ilova o'zi:

- **webhook**'ni ro'yxatdan o'tkazadi (`APP_URL/api/telegram/webhook`);
- botning **menyu tugmasini** («Ilovani ochish») mini ilovaga bog'laydi
  (`setChatMenuButton`);
- `/start` ga javoban ilovani ochadigan tugma yuboradi.

Tekshirish: botni oching → `/start` → **📊 Ilovani ochish**. Ilova ochiladi
va bir necha soniyada o'zi kirib bo'ladi.

### 4. Ixtiyoriy: `t.me/bot/app` havolasi

Qisqa havola kerak bo'lsa, BotFather'da: `/newapp` → botni tanlang → nom,
tavsif, rasm va **Web App URL** sifatida `https://<domeningiz>/?tgapp=1`.
Shundan keyin ilova `https://t.me/<bot>/<app>` bilan ham ochiladi, va
`?startapp=<taklif-tokeni>` orqali odamni to'g'ridan-to'g'ri kerakli
tashkilotga taklif qilish mumkin.

---

## Xavfsizlik tomoni

- **Imzo.** `initData` har safar bot tokeni bilan tekshiriladi, 24 soatdan
  eskisi qabul qilinmaydi. Kalit yasash qoidasi Login Widget'nikidan
  boshqacha (`HMAC("WebAppData", token)` va `SHA256(token)`) — ikkalasi
  `tests/telegram-webapp.test.ts` da alohida qamrab olingan.
- **Joylashtirish.** Telegram telefon va desktop mijozlari sahifani ichki
  brauzerda ochadi, Telegram Web esa `iframe` da. Shuning uchun mini ilova
  yoqilganda `frame-ancestors` faqat `web.telegram.org` (va `webk`/`webz`)
  ga ruxsat beradi — boshqa hech qaysi saytga emas. `X-Frame-Options`
  ro'yxatni tushunmagani uchun o'shanda yuborilmaydi.
- **Cookie.** `iframe` ichida `SameSite=Lax` cookie umuman yuborilmaydi,
  shuning uchun mini ilovada ochilgan sessiya `SameSite=None; Secure;
  Partitioned` bilan qo'yiladi. Bu faqat shu sessiyalarga tegishli — web'da
  kirgan odamning cookie'si oldingidek `Lax` bo'lib qoladi.
- **Kanal nomidan** ochilganda `initData` da foydalanuvchi bo'lmaydi —
  bunda kirish berilmaydi.

---

## Bot ishlaydi-yu, «imzo tasdiqlanmadi» chiqsa

Eng ko'p uchraydigan sabab — **tokenning chetidagi ko'rinmas belgi** (odatda
nusxalashda qo'shilib qolgan qator tashlash). Bunda Bot API ishlayveradi:
manzilni tahlil qiluvchi bunday belgilarni o'zi tashlab yuboradi. Imzo esa
kalit sifatida **satrning o'zini** oladi — bitta `\n` butunlay boshqa natija
beradi. Natijada bot xabar yozadi, tugmalar ishlaydi, kirish esa yiqiladi.

Ilova tokenni ishlatishdan oldin o'zi tozalaydi va bunday holatni server
jurnaliga yozib qo'yadi. Shunga qaramay tokenni sozlamada ham bo'sh joysiz
saqlagan ma'qul: Vercel'da qiymatni o'chirib, qaytadan — bo'sh joysiz —
kiriting va **qayta deploy qiling**.

Ikkinchi sabab — token va bot nomi **turli botlarniki**. Buni server jurnali
aytadi: `Telegram sozlamasi mos emas: TELEGRAM_BOT_TOKEN «…» botniki`.

---

## Nosozliklar

| Belgi | Sabab |
|---|---|
| «Telegram imzosi tasdiqlanmadi» | `TELEGRAM_BOT_TOKEN` boshqa botniki yoki chetida ko'rinmas belgi bor — yuqoridagi bo'limga qarang |
| «Telegram ma'lumoti eskirdi» | ilova bir sutkadan ortiq ochiq turgan — yopib qayta oching |
| Menyuda tugma yo'q | `APP_URL` berilmagan yoki `https` emas; deploy'dan keyin saytni bir marta oching |
| Telegram Web'da oq ekran | eski deploy: `frame-ancestors` hali `none` — qayta deploy qiling |
| Kirdi, lekin sayt hisobim boshqa | Telegram hali sayt hisobiga bog'lanmagan — Sozlamalar → Kirish usullari → «Telegramni ulash» |
