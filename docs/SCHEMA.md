# Ma'lumotlar bazasi strukturasi

PostgreSQL, Drizzle ORM. To'liq ta'rif: [`src/db/schema.ts`](../src/db/schema.ts),
SQL migratsiyalar: [`drizzle/`](../drizzle).

Google Sheets versiyasidan farqli o'laroq bu yerda haqiqiy cheklovlar bor —
tashqi kalitlar, takrorlanmaslik indekslari va tranzaksiyalar. Ilgari qo'lda
tekshirilgan narsalarning bir qismini endi baza o'zi kafolatlaydi.

---

## Ko'p-tashkilotlilik

Sxema ikki qatlamdan iborat:

- **Hisob qatlami** (`users`, `identities`, `auth_tokens`, `sessions`) —
  tashkilotdan mustaqil. Odam bitta hisob bilan bir nechta tashkilotga kiradi.
- **Tashkilot qatlami** (`organizations`, `organization_members`,
  `organization_invites`) va unga tegishli **barcha** moliyaviy jadvallar.

Har bir moliyaviy jadvalda `organization_id` bor — **NOT NULL**, tashkilot
o'chirilsa `ON DELETE CASCADE`. Nomlarning yagonaligi ham tashkilot ichida:
`unique (organization_id, lower(name))`. `fx_rates` yagona istisno — rasmiy
manbadan olingan kurs ochiq ma'lumot va barcha tashkilotlar uchun umumiy
(qo'lda kiritilgan kurslar esa `fx_manual_rates` da, tashkilot bo'yicha).

```
users ──< identities            (google, telegram)
  │  ──< auth_tokens            (email tasdiqlash, parol tiklash)
  │  ──< sessions ──> organizations   (active_organization_id)
  └──< organization_members >── organizations
                                    └──< firms · accounts · points ·
                                         categories · transactions ·
                                         app_config · audit_log
```

---

## `organizations` — tashkilotlar

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `name` | text | Ko'rsatiladigan nom |
| `slug` | text | Takrorlanmas, nomdan avtomatik yasaladi (`greenpen-holding`) |
| `created_by` | uuid → `users` | `ON DELETE SET NULL` |

## `organization_members` — a'zolik

| Ustun | Tur | Izoh |
|---|---|---|
| `organization_id` + `user_id` | | Birgalikda takrorlanmas |
| `role` | text | `owner` \| `admin` \| `manager` \| `operator` \| `viewer` |
| `status` | text | `active` \| `blocked` |
| `permissions` | jsonb | Shu tashkilotdagi to'liq huquqlar to'plami |

> Rol va huquqlar **a'zolikda**, hisobda emas. Bitta odam bir tashkilotda
> egasi, boshqasida oddiy operator bo'lishi mumkin.

## `organization_invites` — takliflar

| Ustun | Tur | Izoh |
|---|---|---|
| `organization_id` | uuid | |
| `email` | text | Kimga yuborilgan |
| `role`, `permissions` | | Qabul qilinganda beriladigan huquqlar |
| `token_hash` | text | Havolaning SHA-256 xeshi (havolaning o'zi saqlanmaydi) |
| `expires_at` | timestamptz | 7 kun |
| `accepted_at` | timestamptz | To'ldirilgach havola qayta ishlamaydi |

---

## `firms` — firmalar

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `organization_id` | uuid → `organizations` | `ON DELETE CASCADE` |
| `name` | text | Tashkilot ichida takrorlanmas (registrga sezgir emas) |
| `active` | boolean | Nofaol firma yangi yozuvlarda tanlanmaydi |
| `expense_allocation` | text | `direct` \| `proRataIncome` \| `equal` |
| `sort_order` | int | Ko'rsatish tartibi |

## `accounts` — hisoblar (to'lov turlari)

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `organization_id` | uuid | |
| `name` | text | Naqd, Uzcard, Bank hisobi, Dollar kassa… (takrorlanmas) |
| `currency` | text | ISO 4217: `UZS`, `USD`, `EUR`… |
| `active` | boolean | |
| `show_in_balance` | boolean | Balans panelida ko'rinsinmi |
| `settles_into_id` | uuid \| null | To'ldirilgan bo'lsa bu **kanal**: puli shu hisobga tushadi |
| `usage` | text | `income` \| `expense` \| `both` — qaysi formada ko'rinadi |
| `sort_order` | int | |

> Hisob valyutasini o'zgartirish faqat unda yozuvlar bo'lmaganda mumkin —
> aks holda mavjud qoldiq ma'nosini yo'qotadi.

### Hisob va kanal

Uzcard, Humo, Perechisleniya — bular joy emas, **yo'l**: pul ular orqali
keladi, lekin bitta bank hisobida turadi. Shuning uchun ularning
`settles_into_id` si o'sha bank hisobini ko'rsatadi.

| | `settles_into_id` | Balansi | Yozuvda |
|---|---|---|---|
| Hisob (Naqd, Bank, Dollar) | `null` | bor | `account_id` |
| Kanal (Uzcard, Humo…) | bank hisobi | **yo'q** | `channel_id` |

Qoidalar: kanal faqat mustaqil hisobga ulanadi (zanjir yo'q), valyutasi
maqsad hisob valyutasi bilan bir xil bo'ladi.

`usage` kirim va chiqim ro'yxatlarini ajratadi: pul Uzcard orqali KELADI,
lekin chiqim to'g'ridan-to'g'ri Bankdan bo'ladi. Importda bu qiymat fayldagi
haqiqiy ishlatilishdan olinadi.

## `points` — savdo nuqtalari

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `organization_id` | uuid | |
| `name` | text | Takrorlanmas |
| `firm_id` | uuid → `firms` \| null | `null` — firmaga bog'lanmagan nuqta |
| `active` | boolean | |
| `exclude_from_revenue` | boolean | `true` — tushumi daromad statistikasiga kirmaydi |
| `sort_order` | int | |

> Firma IXTIYORIY. Ba'zi nuqtalar hech qaysi firmaga tegishli emas (umumiy
> kassa, direktor xarajati). Bunday nuqtaning chiqimi «umumiy» hisoblanadi va
> `sharedExpenseAllocation` qoidasiga ko'ra firmalar orasida taqsimlanadi.
> Buni `excludeFromRevenue` bilan aralashtirmaslik kerak: birinchisi «kimniki»,
> ikkinchisi «daromadga kiradimi» degan boshqa-boshqa savollar.

## `categories`

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `organization_id` | uuid | |
| `name` | text | Takrorlanmas |
| `kind` | text | `income` \| `expense` \| `both` |
| `active` | boolean | |
| `sort_order` | int | |

---

## `users` — hisoblar

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `email` | text \| null | Takrorlanmas, registrga sezgir emas |
| `email_verified_at` | timestamptz | |
| `login` | text \| null | Eski (email'siz) hisoblar uchun |
| `display_name` | text | |
| `avatar_url` | text \| null | Google/Telegram'dan |
| `password_hash` | text \| null | `scrypt$N$r$p$salt$hash`. `null` — faqat Google/Telegram |
| `last_login_at` | timestamptz | |

> **Parol hech qachon ochiq matnda saqlanmaydi** va hech qachon klientga yuborilmaydi.
>
> Rol va huquqlar bu yerda **yo'q** — ular `organization_members` da, chunki
> ular tashkilotga bog'liq.

## `identities` — tashqi kirish usullari

| Ustun | Tur | Izoh |
|---|---|---|
| `user_id` | uuid → `users` | `ON DELETE CASCADE` |
| `provider` | text | `google` \| `telegram` |
| `provider_account_id` | text | Provayderdagi barqaror id (`provider` bilan birga takrorlanmas) |
| `email` | text \| null | Provayder bergan email |

## `auth_tokens` — bir martalik havolalar

| Ustun | Tur | Izoh |
|---|---|---|
| `user_id` | uuid → `users` | |
| `kind` | text | `verify_email` (3 kun) \| `reset_password` (1 soat) |
| `token_hash` | text | Takrorlanmas. Havolaning o'zi saqlanmaydi |
| `used_at` | timestamptz | To'ldirilgach token ishlamaydi |

## `auth_states` — OAuth oqimining vaqtinchalik holati

`state` (PK), `code_verifier` (PKCE), `invite_token`, `redirect_to`,
`expires_at` (10 daqiqa). Yozuv o'qilgan zahoti **o'chiriladi** — bir marta.

## `sessions`

| Ustun | Tur | Izoh |
|---|---|---|
| `token_hash` | text (PK) | Tokenning SHA-256 xeshi — token o'zi saqlanmaydi |
| `user_id` | uuid → `users` | `ON DELETE CASCADE` |
| `active_organization_id` | uuid → `organizations` | Hozir ochiq tashkilot, `ON DELETE SET NULL` |
| `expires_at` | timestamptz | |
| `user_agent` | text | |

## `login_attempts`

| Ustun | Tur | Izoh |
|---|---|---|
| `identifier` | text (PK) | Email yoki login (kichik harflarda) |
| `attempts` | int | Ketma-ket muvaffaqiyatsiz urinishlar |
| `locked_until` | timestamptz | Shu vaqtgacha kirish bloklangan |

---

## `transactions`

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | Bitta qator |
| `organization_id` | uuid | Barcha so'rovlar shu ustun bo'yicha cheklanadi |
| `batch_id` | uuid | Bir amalda kiritilgan qatorlarni bog'laydi |
| `date` | date | |
| `kind` | text | `income` \| `expense` \| `transfer` |
| `firm_id` | uuid \| null | Odatda nuqta orqali aniqlanadi |
| `point_id` | uuid \| null | |
| `category_id` | uuid \| null | Chiqim uchun majburiy |
| `account_id` | uuid | Kirim: pul kirgan hisob. Chiqim/o'tkazma: pul chiqqan hisob. **Doim haqiqiy hisob** — balans shundan |
| `channel_id` | uuid \| null | Pul qaysi yo'l bilan kelgani (Uzcard, Humo…). Balansga ta'sir qilmaydi |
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

Indekslar: `(organization_id, date)`, `batch_id`, `(organization_id, kind, date)`,
`account_id`, `deleted_at`.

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

## Oylik (ish haqi)

Excel'dagi «har oyga bitta list» tartibi shu yettita jadvalga ko'chirilgan.
Ikki joyi umumlashtirilgan: ushlab qolish ustunlari qotirib yozilmagan
(`deduction_types`), hisoblangan summa esa ixtiyoriy oyga tegishli bo'lishi
mumkin (`payroll_earnings.period`) — eski oy uchun kelgan to'lov o'z qatorini
oladi.

### `employees` — oylik oladigan xodimlar

| Ustun | Tur | Izoh |
|---|---|---|
| `id` | uuid | |
| `organization_id` | uuid | |
| `name` | text | Takrorlanmas |
| `kind` | text | `percent` — summa qo'lda kiritiladi; `fixed` — stavka bor |
| `base_salary_minor` | bigint | Hisobot valyutasida. `percent` da 0 |
| `active` | boolean | Nofaol xodim yangi jadvalga tushmaydi |
| `sort_order` | int | Jadvaldagi tartib |

> Bular ilova FOYDALANUVCHILARI emas. `organization_members` — tizimga
> kiradiganlar; bu jadval esa oylik oladiganlar. Ro'yxatlar kesishishi
> mumkin, lekin bog'lanmagan.

### `deduction_types` — ushlab qolish turlari

`id`, `organization_id`, `name` (takrorlanmas), `active`, `sort_order`.
Oylik jadvalidagi har bir ustun shu ro'yxatdan chiqadi.

### `payrolls` — oy jadvali

| Ustun | Tur | Izoh |
|---|---|---|
| `period` | text | `YYYY-MM`, tashkilot ichida takrorlanmas |
| `status` | text | `draft` — tahrirlanadi, `closed` — qulflangan |

### `payroll_lines` — jadvaldagi satr

`payroll_id` + `employee_id` (juftlik takrorlanmas), `note`, `sort_order`.

### `payroll_earnings` — hisoblangan summa

`line_id`, `period` (`YYYY-MM` — qaysi oy uchun), `kind` (`salary`/`bonus`),
`amount_minor`, `note`. Bir satrda bir nechta qator bo'lishi mumkin.

### `payroll_deductions` — ushlab qolish

`line_id` + `deduction_type_id` (juftlik takrorlanmas), `amount_minor`.

### `payroll_payments` — to'lov

| Ustun | Tur | Izoh |
|---|---|---|
| `line_id` | uuid | |
| `date` | date | |
| `amount_minor` | bigint | |
| `account_id` | uuid? | Qaysi hisobdan. `null` — kassadan tashqari manba |
| `batch_id` | uuid? | Yaratilgan chiqim yozuvi |

> To'lov o'chirilsa `batch_id` bo'yicha chiqim yozuvi ham yumshoq o'chiriladi
> — aks holda pul ikki marta hisoblanardi.

### Hisob-kitob

Barcha ustunlar `src/shared/payroll.ts` dagi sof funksiyalardan chiqadi,
server ham klient ham o'shani chaqiradi:

| Excel | Kod |
|---|---|
| JAMI OYLIK | `earnedMinor` — barcha `payroll_earnings` |
| UMUMIY QARZ | `deductedMinor` — barcha `payroll_deductions` |
| OLISH KERAK OYLIK | `payableMinor` = hisoblangan − ushlab qolingan |
| QOLGAN | `remainingMinor` = olish kerak − to'langan |

> Oylik faqat hisobot valyutasida yuritiladi. Boshqa valyutali hisobdan
> to'lash rad etiladi: jimgina kurs qo'llash oylik jadvalini haqiqatdan
> ajratib yuborardi.

---

## `fx_rates`

| Ustun | Tur | Izoh |
|---|---|---|
| `date` + `currency` | | Birgalikda takrorlanmas |
| `rate` | double | 1 birlik = necha hisobot valyutasi |
| `source` | text | `cbu.uz` |

Umumiy kesh: bu jadvalga faqat rasmiy manbadan (cbu.uz) olingan kurs yoziladi.

## `fx_manual_rates`

| Ustun | Tur | Izoh |
|---|---|---|
| `organization_id` + `date` + `currency` | | Birlamchi kalit |
| `rate` | double | 1 birlik = necha hisobot valyutasi |

Qo'lda kiritilgan kurs (Sozlamalar → Valyuta kursi) **faqat o'z tashkilotiga**
ta'sir qiladi. Qidiruv tartibi: tashkilotning shu sanadagi kursi → umumiy
kesh → cbu.uz → eng yaqin oldingi sanadagi kurs (ikkala jadvaldan).

## `app_config`

Birlamchi kalit — `(organization_id, key)`, ya'ni **har bir tashkilotning
sozlamalari alohida**. Kalitlar: `baseCurrency`, `organizationName`,
`sessionTtlMinutes`, `maxLoginAttempts`, `loginLockoutMinutes`,
`maxTransactionAmount`, `maxNoteLength`, `sharedExpenseAllocation`, `fxProvider`.

## `audit_log`

| Ustun | Izoh |
|---|---|
| `organization_id` | Qaysi tashkilotda |
| `at`, `user_id`, `user_login` | Kim, qachon |
| `action` | `transaction.create`, `org.invite`, `config.save`… |
| `entity`, `entity_id` | Nimaga tegdi |
| `details` | JSON qisqartma (900 belgidan oshmaydi) |
