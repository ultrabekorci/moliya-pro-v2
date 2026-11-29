-- Kategoriya faqat chiqimda tanlanadi: «Kirim» turidagilar nofaol qilinadi,
-- hammasi «expense» ga o'tkaziladi (eski yozuvlar va hisobotlar o'zgarmaydi).
UPDATE "categories" SET "active" = false WHERE "kind" = 'income';
--> statement-breakpoint
UPDATE "categories" SET "kind" = 'expense' WHERE "kind" <> 'expense';
