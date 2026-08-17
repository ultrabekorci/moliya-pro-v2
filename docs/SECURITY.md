# Xavfsizlik

Ilova mustaqil veb-sayt sifatida ishlaydi, shuning uchun himoya butunlay
o'z zimmasida. Quyida — qanday yechimlar qo'llangani va nima himoyalanmagani.

---

## Autentifikatsiya

- **Parol `scrypt` bilan xeshlanadi** (`N=32768, r=8, p=1`, tuz har bir
  foydalanuvchi uchun alohida). `scrypt` xotira talab qiladigan KDF — GPU bilan
  tez tanlab bo'lmaydi. U Node yadrosida bor, ya'ni Vercel'da kompilyatsiya
  qilinadigan native modul kerak emas.
- Parametrlar xeshning o'zida saqlanadi (`scrypt$N$r$p$salt$hash`), shuning
  uchun kelajakda ularni oshirganda eski parollar ishlashda davom etadi.
- Solishtirish `timingSafeEqual` orqali — javob vaqtidan parolni tuslab bo'lmaydi.
- Foydalanuvchi topilmaganda ham parol tekshiruviga vaqt sarflanadi (soxta xesh),
  shuning uchun mavjud loginlarni javob vaqti bo'yicha aniqlash qiyin.

## Sessiyalar

- Token **`httpOnly` cookie**'da: brauzerdagi JavaScript uni o'qiy olmaydi,
  ya'ni XSS orqali o'g'irlab bo'lmaydi.
- Cookie `secure` (ishlab chiqarishda), `sameSite=lax`, `path=/`.
- Bazada tokenning o'zi emas, **SHA-256 xeshi** saqlanadi: baza nusxasi sizib
  chiqsa ham tayyor token qo'lga tushmaydi.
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
- `admin` rolini shaxsiy sozlama bilan cheklab bo'lmaydi (o'zini qulflab
  qo'yishning oldi olinadi); oxirgi faol administratorni o'chirish yoki
  bloklash taqiqlangan.
- Foydalanuvchiga shaxsiy huquqlar berilgan bo'lsa, ular **to'liq to'plam**
  bo'lib xizmat qiladi — rol standarti ustiga qo'shilmaydi. Shu sababli
  "Xodimlar" oynasidagi jadval haqiqiy huquqlarni ko'rsatadi.
- `tx.list` / `tx.listGrouped` natijasi foydalanuvchi ko'ra oladigan turlar
  bilan **serverda** cheklanadi — klient qanday filtr yuborishidan qat'i nazar.

Tekshirilgan: faqat `income.view` huquqiga ega foydalanuvchi uchun chiqim
ro'yxati ham, yozuv yaratish ham `FORBIDDEN` qaytaradi.

## Brute-force

Ketma-ket muvaffaqiyatsiz urinishlar `login_attempts` jadvalida sanaladi;
chegaradan (standart: 5) oshsa login belgilangan muddatga (standart: 15 daqiqa)
bloklanadi. Ikkala qiymat ham sozlamalardan boshqariladi.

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
| `X-Frame-Options` | `DENY` — clickjacking taqiqlanadi |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | kamera/mikrofon/geolokatsiya o'chirilgan |

Ilova tashqi skript yoki shrift yuklamaydi, shuning uchun CSP qat'iy bo'lishi mumkin.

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
- **Ma'lumotlar bazasiga to'g'ridan-to'g'ri kirish.** `DATABASE_URL` ni bilgan
  har qanday odam hamma narsani ko'ra oladi — uni faqat Vercel'ning
  Environment Variables bo'limida saqlang, kodga yozmang.
- **Birinchi ishga tushirish oynasi.** Deploydan so'ng administrator
  yaratilgunicha, saytni topgan istalgan odam uni yaratib olishi mumkin.
  Deploy qilgach darhol administratorni yarating.
- **Zaxira nusxa.** Baza xizmatingizning zaxira sozlamalarini yoqib qo'ying
  (Neon/Supabase'da bepul tarifda ham bor).
- **Jurnal (log) tarkibi.** Server xatolari Vercel jurnaliga tushadi; u yerga
  kirish huquqi bor odam texnik tafsilotlarni ko'radi.

## Zaiflik topsangiz

Muammoni ommaviy issue sifatida ochmang — repozitoriy egasiga to'g'ridan-to'g'ri yozing.
