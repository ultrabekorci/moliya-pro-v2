# Roadmap

Bu hujjat loyihaning hozirgi holati va keyingi bosqichlarini belgilaydi.
Kod bazasi funksional jihatdan tayyor (auth, multi-tenant, tranzaksiyalar,
dashboard, huquqlar, audit, v1'dan import, 110 test), lekin hali production'ga
chiqarilmagan va operatsion jihatdan sinalmagan — CI/CD, monitoring va E2E
testlar yo'q. Shu sabab birinchi ikki bosqich eng muhim.

---

## 0-bosqich — Hozirgi holat (bajarilgan)

- Auth: email+parol, Google, Telegram (bitta hisobga bog'langan)
- Ko'p-tashkilotlilik: har bir moliyaviy jadval `organization_id` bilan izolyatsiya qilingan
- Kirim / chiqim / o'tkazma, ko'p valyutali hisoblar, firmalar, savdo nuqtalari, kategoriyalar
- 5 rolli huquqlar jadvali (egasi, administrator, menejer, operator, kuzatuvchi)
- Dashboard: KPI plitalari, qo'lda yozilgan SVG grafiklar
- Amallar tarixi (audit log)
- Google Sheets (v1) versiyasidan CSV import
- 110 unit test (Vitest)

## 1-bosqich — Production'ga chiqarish

- [ ] CI workflow qo'shish (`.github/workflows`): har bir PR'da `npm run check`
      (typecheck + lint + test) avtomatik ishlasin
- [ ] Vercel + Neon/Supabase'da haqiqiy deploy
- [ ] Xatoliklarni kuzatish (Sentry yoki shunga o'xshash) — hozir production
      xatolari hech qayerda ko'rinmaydi
- [ ] Resend orqali email yetkazishni ishlab chiqilgan muhitda sinash
      (tasdiqlash, parol tiklash, taklif havolalari)

## 2-bosqich — Ishonchlilik va xavfsizlik

- [ ] Auth endpoint'lariga rate limiting (login, ro'yxatdan o'tish, parol tiklash)
- [ ] E2E testlar (Playwright): to'liq foydalanuvchi oqimi — ro'yxatdan o'tish →
      tranzaksiya → dashboard
- [ ] Backup strategiyasi: avtomatik backup yoqilganini tasdiqlash, tiklash
      tartibini hujjatlashtirish
- [ ] SECURITY.md'da aytilgan 52 ta xavfsizlik tekshiruvini CI ichiga qo'shish

## 3-bosqich — Foydalanuvchi funksiyalari kengaytmasi

- [ ] Hisobotlarni eksport qilish (PDF/Excel)
- [ ] Telegram bot orqali bildirishnomalar (kunlik/haftalik xulosa, past balans)
- [ ] Filtr/qidiruvni kengaytirish (sana oralig'i, ko'p mezonli qidiruv)

## 4-bosqich — UX va o'sish

- [ ] Mobil/PWA (offline-first)
- [ ] Onboarding: birinchi kirishda firma/hisob/kategoriya sozlash yo'l-yo'rig'i
- [ ] Ko'p tilli interfeys (hozir faqat o'zbekcha)

## 5-bosqich — Masshtablash

- [ ] Dashboard statistikasini keshlash (ko'p tashkilot/tranzaksiya holatida)
- [ ] SaaS sifatida chiqarilsa: tarif rejalari, to'lov integratsiyasi
