# Ma'lumotlar bazasi strukturasi

PostgreSQL, Drizzle ORM. To'liq ta'rif: [`src/db/schema.ts`](../src/db/schema.ts),
SQL migratsiyalar: [`drizzle/`](../drizzle).

Google Sheets versiyasidan farqli o'laroq bu yerda haqiqiy cheklovlar bor —
tashqi kalitlar, takrorlanmaslik indekslari va tranzaksiyalar. Ilgari qo'lda
tekshirilgan narsalarning bir qismini endi baza o'zi kafolatlaydi.

---

## `firms` — firmalar

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `name` | text | Takrorlanmas (registrga sezgir emas) |
| `active` | boolean | Nofaol firma yangi yozuvlarda tanlanmaydi |
| `expense_allocation` | text | `direct` \| `proRataIncome` \| `equal` |
| `sort_order` | int | Ko'rsatish tartibi |

## `accounts` — hisoblar (to'lov turlari)

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `name` | text | Naqd, Uzcard, Bank hisobi, Dollar kassa… (takrorlanmas) |
| `currency` | text | ISO 4217: `UZS`, `USD`, `EUR`… |
| `active` | boolean | |
| `show_in_balance` | boolean | Balans panelida ko'rinsinmi |
| `sort_order` | int | |

> Hisob valyutasini o'zgartirish faqat unda yozuvlar bo'lmaganda mumkin —
> aks holda mavjud qoldiq ma'nosini yo'qotadi.

## `points` — savdo nuqtalari

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `name` | text | Takrorlanmas |
| `firm_id` | uuid → `firms` | `ON DELETE RESTRICT` |
| `active` | boolean | |
| `exclude_from_revenue` | boolean | `true` — tushumi daromad statistikasiga kirmaydi |
| `sort_order` | int | |

## `categories`

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `name` | text | Takrorlanmas |
| `kind` | text | `income` \| `expense` \| `both` |
| `active` | boolean | |
| `sort_order` | int | |

---

## `users`

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `login` | text | Takrorlanmas, registrga sezgir emas |
| `display_name` | text | |
| `password_hash` | text | `scrypt$N$r$p$salt$hash` |
| `role` | text | `admin` \| `manager` \| `operator` \| `viewer` |
| `status` | text | `active` \| `blocked` |
| `permissions` | jsonb | Foydalanuvchining to'liq huquqlar to'plami |
| `last_login_at` | timestamptz | |

> **Parol hech qachon ochiq matnda saqlanmaydi** va hech qachon klientga yuborilmaydi.
>
> `permissions` bo'sh bo'lsa rol standarti ishlaydi; to'ldirilgan bo'lsa u
> to'liq to'plam sifatida qabul qilinadi (rol standarti ustiga qo'shilmaydi).

## `sessions`

| Ustun | Tur | Izoh |
|---|---|---|
| `token_hash` | text (PK) | Tokenning SHA-256 xeshi — token o'zi saqlanmaydi |
| `user_id` | uuid → `users` | `ON DELETE CASCADE` |
| `expires_at` | timestamptz | |
| `user_agent` | text | |

## `login_attempts`

| Ustun | Tur | Izoh |
|---|---|---|
| `login` | text (PK) | |
| `attempts` | int | Ketma-ket muvaffaqiyatsiz urinishlar |
| `locked_until` | timestamptz | Shu vaqtgacha login bloklangan |

---

## `transactions`

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | Bitta qator |
| `batch_id` | uuid | Bir amalda kiritilgan qatorlarni bog'laydi |
| `date` | date | |
| `kind` | text | `income` \| `expense` \| `transfer` |
| `firm_id` | uuid \| null | Odatda nuqta orqali aniqlanadi |
| `point_id` | uuid \| null | |
| `category_id` | uuid \| null | Chiqim uchun majburiy |
| `account_id` | uuid | Kirim: pul kirgan hisob. Chiqim/o'tkazma: pul chiqqan hisob |
| `amount_minor` | bigint | **`account_id` hisobining o'z valyutasida**, minor birlikda |
| `currency` | text | `account_id` valyutasi |
| `counter_account_id` | uuid \| null | Faqat o'tkazma: pul tushgan hisob |
| `counter_amount_minor` | bigint \| null | Tushgan summa (o'z valyutasida) |
| `counter_currency` | text \| null | |
| `fx_rate` | double | Hisobot valyutasiga o'tkazish kursi |
| `base_amount_minor` | bigint | Hisobot valyutasidagi ekvivalent — **faqat statistika uchun** |
| `note` | text | |
| `created_at/by`, `updated_at/by` | | |
| `deleted_at/by` | | Yumshoq o'chirish |

Indekslar: `date`, `batch_id`, `(kind, date)`, `account_id`, `deleted_at`.

### Balans qoidasi

```
income   →  account_id          += amount_minor
expense  →  account_id          -= amount_minor
transfer →  account_id          -= amount_minor
            counter_account_id  += counter_amount_minor
```

`deleted_at` to'ldirilgan qatorlar hisob-kitobga umuman kirmaydi.
Bu qoida bitta joyda — [`src/shared/balance.ts`](../src/shared/balance.ts) —
yozilgan va test bilan qoplangan; SQL yig'indisi shu funksiyaga uzatiladi.

### Nega summa hisobning o'z valyutasida?

Eski versiyada dollar chiqimi UZS ga o'girib saqlanardi va asl summa izohga
`(Aslida: $500 @ 12500)` ko'rinishida yozilardi. Natijada:

- balans izohni regexp bilan tahlil qilishga majbur edi;
- yozuvni tahrirlaganda summa **yana bir marta** kursga ko'paytirilardi.

Endi `amount_minor` — bu har doim o'sha hisobning haqiqiy valyutasidagi summa.
`base_amount_minor` faqat hisobotlarni umumlashtirish uchun; u balansga ta'sir qilmaydi.

### Nega pul butun son?

`0.1 + 0.2 !== 0.3` muammosi moliyaviy hisobda yo'l qo'yib bo'lmaydigan xato
keltirib chiqaradi. Barcha summalar minor birlikda (tiyin/cent) butun son
sifatida saqlanadi va shunday hisoblanadi.

---

## `fx_rates`

| Ustun | Tur | Izoh |
|---|---|---|
| `date` + `currency` | | Birgalikda takrorlanmas |
| `rate` | double | 1 birlik = necha hisobot valyutasi |
| `source` | text | `cbu.uz`, `manual`, `base` |

Kurs topilmasa eng yaqin oldingi sanadagi kurs ishlatiladi. Internet ishlamasa
kursni Sozlamalar → Valyuta kursi bo'limidan qo'lda kiritish mumkin.

## `app_config`

Kalit/qiymat juftliklari: `baseCurrency`, `organizationName`, `sessionTtlMinutes`,
`maxLoginAttempts`, `loginLockoutMinutes`, `maxTransactionAmount`, `maxNoteLength`,
`sharedExpenseAllocation`, `fxProvider`.

## `audit_log`

| Ustun | Izoh |
|---|---|
| `at`, `user_id`, `user_login` | Kim, qachon |
| `action` | `transaction.create`, `user.delete`, `config.save`… |
| `entity`, `entity_id` | Nimaga tegdi |
| `details` | JSON qisqartma (900 belgidan oshmaydi) |
