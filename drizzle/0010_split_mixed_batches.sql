-- Import xatosi tuzatiladi: Excel ID ustunini `1,78936E+12` ko'rinishida
-- yaxlitlagani uchun yuzlab turli yozuvlar (turli kunlar, kirim ham, chiqim
-- ham) bitta guruhga (`batch_id`) tushib qolgan edi. Natijada bitta guruh
-- Kirim, Chiqim va O'tkazma ro'yxatlarining hammasida ko'rinardi.
--
-- Faqat ARALASH guruhlar o'zgaradi — ya'ni tirik qatorlari har xil sana,
-- tur, savdo nuqtasi yoki kategoriyaga ega bo'lganlar. To'g'ri guruhlarga
-- tegilmaydi. Summalar va qoldiqlar o'zgarmaydi — faqat guruhlash.
--   * kirim: o'sha kun + nuqta + kategoriya bo'yicha bitta guruh (bitta
--     savdoning bir necha to'lov turi);
--   * chiqim va o'tkazma: har bir qator alohida yozuv.
-- Yangi guruh identifikatori deterministik, shuning uchun qayta ishga
-- tushirilsa natija o'zgarmaydi.
WITH mixed AS (
  SELECT organization_id, batch_id
  FROM transactions
  WHERE deleted_at IS NULL
  GROUP BY organization_id, batch_id
  HAVING count(DISTINCT (date, kind, point_id, category_id)) > 1
)
UPDATE transactions t
SET batch_id = CASE
  WHEN t.kind = 'income' THEN md5(
    t.batch_id::text || '|' || t.date::text || '|' || coalesce(t.point_id::text, '') || '|' || coalesce(t.category_id::text, '')
  )::uuid
  ELSE t.id
END
FROM mixed m
WHERE t.organization_id = m.organization_id
  AND t.batch_id = m.batch_id
  AND t.deleted_at IS NULL;
