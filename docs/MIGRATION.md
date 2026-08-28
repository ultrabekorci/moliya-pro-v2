# Google Sheets versiyasidan ko'chirish

Eski, Google Apps Script asosidagi versiya `v2-apps-script` branchida saqlangan.
Undagi ma'lumotni yangi PostgreSQL bazasiga CSV orqali ko'chirish mumkin.

Ko'chirish **eski jadvalni o'zgartirmaydi** — u joyida qoladi va istalgan
paytda solishtirish mumkin.

---

## Tartib

### 1. CSV fayllarni yuklab oling

Google Sheets'da har bir varaqni alohida yuklab oling:
**Fayl → Yuklab olish → Vergul bilan ajratilgan qiymatlar (.csv)**

| Varaq | Fayl nomi (misol) | Majburiymi |
|---|---|---|
| `Kirim Chiqim` | `kirim-chiqim.csv` | Ha |
| `Data` | `data.csv` | Yo'q, lekin tavsiya etiladi |
| `Users` | `users.csv` | Yo'q |

### 2. Tashkilot oching

Ma'lumot aniq bir tashkilotga tushadi. Ilovani oching, ro'yxatdan o'ting —
sizga tegishli tashkilot avtomatik ochiladi. Bazada bir nechta tashkilot bo'lsa,
qaysi biriga import qilishni `--org <slug>` bilan ko'rsating (slug'ni
Sozlamalar → Umumiy bo'limidagi nomdan yasaladi, masalan `greenpen-holding`).

### 3. Sinov rejimida ishga tushiring

```bash
npm run import:v1 -- --data data.csv --transactions kirim-chiqim.csv --dry-run
```

Hech narsa yozilmaydi, faqat hisobot qaytariladi:

```json
{
  "dryRun": true,
  "firms": 1,
  "accounts": 6,
  "points": 12,
  "categories": 9,
  "users": 0,
  "transactions": 3184,
  "skipped": ["482-qator: «Perechislenie» hisobi topilmadi"],
  "warnings": ["Barcha savdo nuqtalari bitta firmaga bog‘landi…"]
}
```

### 4. `skipped` ro'yxatini ko'rib chiqing

Agar biror narsa noto'g'ri ko'chayotgan bo'lsa, avval CSV'ni tuzating va
`--dry-run` ni qayta ishga tushiring.

### 5. Haqiqiy import

```bash
npm run import:v1 -- --data data.csv --transactions kirim-chiqim.csv \
  --users users.csv --org greenpen-holding
```

> Tanlangan tashkilotda yozuv bo'lsa skript ishlamaydi — takroriy import
> natijasida yozuvlar ikkilanib ketmaydi.
>
> Eski `users.csv` dagi xodimlar `login` + parol bilan yaratiladi va shu
> tashkilotga a'zo qilinadi. Ularda email bo'lmagani uchun parolni tiklash
> ishlamaydi — kirgach Sozlamalar → Hisobim bo'limidan email qo'shishlari
> kerak.

### 6. Solishtiring

Ilovani oching va balanslarni eski tizim ko'rsatgan qiymatlar bilan
solishtiring. Farq bo'lsa, sababi odatda `skipped` ro'yxatida ko'rinadi.

---

## Nima nimaga aylanadi

### `Data` varag'i → kataloglar

| Eski | Yangi |
|---|---|
| A ustun (firmalar) | `firms` — birinchi nomi olinadi, bo'sh bo'lsa «Asosiy firma» |
| B ustun (savdo nuqtalari) | `points` (hammasi bitta firmaga bog'lanadi) |
| C ustun (to'lov turlari) | `accounts` |
| D ustun (kategoriyalar) | `categories` |

Kodda qotirib yozilgan `Naqd / P2P / Bank / Dollar` to'lov turlari ham qo'shiladi.

**Valyuta taxmini:** hisob nomida `DOLLAR`, `USD` yoki `$` bo'lsa — `USD`;
`EVRO`/`EUR` bo'lsa — `EUR`; aks holda hisobot valyutasi. Import'dan so'ng
Sozlamalar → Hisoblar bo'limidan tekshiring.

**`exclude_from_revenue`:** eski kodda qotirib yozilgan ro'yxat
(`DONIYOR AKA`, `BOSHQA`, `DIREKTOR`, `KASSA`) mos nuqtalarga bayroq sifatida qo'yiladi.

### `Users` varag'i → `users`

| Eski ustun | Yangi |
|---|---|
| A — login | `login` (kichik harflarga keltiriladi) |
| B — parol (ochiq matn) | `password_hash` (scrypt) |
| C — rol | `admin` yoki `operator` |
| D — holat | `active` / `blocked` |
| E — huquqlar JSON | `permissions` (noma'lum kalitlar tashlanadi) |

> Eski parollar ishlashda davom etadi, lekin ular allaqachon oshkor bo'lgan
> bo'lishi mumkin (jadvalda ochiq matnda turgan edi). Import'dan so'ng barcha
> xodimlarga parolni almashtiring.

### `Kirim Chiqim` varag'i → `transactions`

| Eski ustun | Yangi |
|---|---|
| A — sana | `date` (`--timezone` bo'yicha `YYYY-MM-DD` ga keltiriladi) |
| C — savdo nuqtasi | `point_id` (+ `firm_id` nuqta orqali) |
| D — kategoriya | `category_id`; `O'tkazma`/`Transfer` → `kind: transfer` |
| E — to'lov turi | `account_id` |
| F — kirim | `kind: income`, `amount_minor` |
| G — chiqim | `kind: expense`, `amount_minor` |
| H — izoh | `note` |
| J, K | O'tkazma uchun manba/manzil hisoblari |

**Valyutadagi chiqimlar.** Eski versiyada summa hisobot valyutasiga o'girib
saqlanar, asl qiymat J ustunida yoki izohda `(Aslida: $500 @ 12500)`
ko'rinishida bo'lardi. Import'da:

- J ustunida son bo'lsa — o'sha olinadi;
- bo'lmasa izohdan `Aslida: $X` ajratib olinadi;
- ikkalasi ham topilmasa qator **o'tkazib yuboriladi** va `skipped` ga tushadi —
  bunday yozuvlarni qo'lda kiritish kerak.

`fx_rate` = `hisobot valyutasidagi summa ÷ asl summa` sifatida qayta tiklanadi,
`base_amount_minor` esa eski qiymatga teng bo'ladi — ya'ni tarixiy hisobotlar
o'zgarmaydi.

**Misol.** Quyidagi eski qator:

```
2026-08-04,,,Tovar,Dollar,0,6250000,"xarid (Aslida: $500 @ 12500)",4,,
```

quyidagiga aylanadi:

| kind | hisob | valyuta | summa | base (UZS) | kurs |
|---|---|---|---|---|---|
| expense | Dollar | USD | **500** | 6 250 000 | 12 500 |

---

## Import'dan keyin nima qilish kerak

1. **Savdo nuqtalarini firmalarga taqsimlang.** Hammasi bitta firmaga bog'langan
   holda keladi (eski versiyada firma nuqta nomidan taxmin qilinardi).
   Sozlamalar → Firmalar bo'limidan kerakli firmalarni yarating, so'ng
   Savdo nuqtalari bo'limidan har birini o'z firmasiga biriktiring.
2. **Hisoblar valyutasini tekshiring.**
3. **Balanslarni solishtiring.**
4. **Xodimlar parolini yangilang.**
5. Kerak bo'lsa **Amallar tarixi** bo'limidan importni ko'rib chiqing.

---

## Buyruq parametrlari

| Parametr | Izoh |
|---|---|
| `--transactions <fayl>` | Majburiy. `Kirim Chiqim` varag'i CSV'si |
| `--data <fayl>` | Katalog varag'i CSV'si |
| `--users <fayl>` | Foydalanuvchilar varag'i CSV'si |
| `--timezone <zona>` | Sanalarni qaysi mintaqa bo'yicha o'qish (standart: `APP_TIMEZONE`) |
| `--dry-run` | Hech narsa yozmaydi, faqat hisobot beradi |

## Eski oylik jadvallarini ko'chirish

Excel fayli (har oyga bitta varaq) to'g'ridan-to'g'ri o'qiladi — CSV qilib
saqlash shart emas:

```bash
npm run import:payroll -- --file "OYLIK 2026.xlsx" --org smartmiz --year 2026 --dry-run
npm run import:payroll -- --file "OYLIK 2026.xlsx" --org smartmiz --year 2026
```

`--org` — tashkilot slug'i yoki `id` si. `--dry-run` hech narsa yozmaydi,
faqat nima bo'lishini ko'rsatadi. Excel fayli o'zgartirilmaydi.

### Ustunlar qanday topiladi

Nomi bo'yicha, o'rniga qaramasdan — ustun qo'shilsa ham ishlaydi:

| Varaqdagi nom | Nimaga aylanadi |
|---|---|
| `F.I.SH` | Xodim |
| `F.I.SH` bilan `UMUMIY QARZ` orasidagi hamma ustun | Ushlab qolish turlari |
| `UMUMIY QARZ` bilan `JAMI OYLIK` orasidagilar | Oy ustunlari |
| `JAMI OYLIK` | Hisoblangan summa |
| `OLISH KERAK OYLIK` | Faqat tekshirish uchun |
| `QOLGAN` | To'lov summasi formuladan olinadi |

> Ba'zi varaqlarda ustun `UMUMIY QARZ`, ba'zilarida `UMUMIY QARZDOR` deb
> yozilgan — nom boshlanishi bo'yicha qidiriladi.

### Xodim turi qayerdan bilinadi

`JAMI OYLIK` katagida **formula** bo'lsa — foizli (summa oy ustunlaridan
yig'iladi), **qo'lda yozilgan son** bo'lsa — fiksli. Xodim bironta varaqda
qo'lda yozilgan bo'lsa fiksli hisoblanadi; stavka eng so'nggi shunday
summadan olinadi.

To'ldirilmagan oyning varag'ida formulalar hammada turadi, shuning uchun
faqat oxirgi varaqqa qarash yaramaydi.

### Oy ustunlari

Sarlavhadagi oy varaq oyidan **keyin** bo'lsa, u o'tgan yilniki deb
olinadi — yanvar varag'idagi `DEKABR` shunday.

### To'lovlar

`QOLGAN` ustuni `=K12-8062000` ko'rinishida yozilgan; ayiriluvchi —
haqiqatda berilgan pul. Shu summa to'lov sifatida yoziladi, sana esa oyning
oxirgi kuni.

> Eski to'lovlar uchun kassadan chiqim yozuvi **yaratilmaydi**: o'sha pul
> allaqachon harakat qilgan va yozuvlarda bo'lishi mumkin. Aks holda qoldiq
> ikki marta kamayardi.

### Tekshiruv

Har bir satr uchun «hisoblangan − ushlab qolingan» varaqdagi
`OLISH KERAK OYLIK` bilan solishtiriladi. Mos kelmasa ogohlantirish
chiqadi, lekin satr baribir ko'chiriladi — raqamlar Excel'dagidek yoziladi.

Skript qayta ishga tushirilsa mavjud oy jadvallari o'tkazib yuboriladi, ya'ni
ikki marta ko'chirilmaydi.
