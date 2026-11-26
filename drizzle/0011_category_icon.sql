-- Chiqim kategoriyalari uchun ikonka. Bo'sh qolsa ilova nomiga qarab tanlaydi.
ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "icon" text;
