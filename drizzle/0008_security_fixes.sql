CREATE TABLE "fx_manual_rates" (
	"organization_id" uuid NOT NULL,
	"date" date NOT NULL,
	"currency" text NOT NULL,
	"rate" double precision NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fx_manual_rates_organization_id_date_currency_pk" PRIMARY KEY("organization_id","date","currency")
);
--> statement-breakpoint
ALTER TABLE "fx_manual_rates" ADD CONSTRAINT "fx_manual_rates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Avval umumiy jadvalga qo'lda yozilgan kurslar har bir mavjud tashkilotga
-- ko'chiriladi: qaysi tashkilot kiritgani noma'lum, shuning uchun hech kimning
-- hisobi o'zgarmay qolishi uchun hammasiga beriladi.
INSERT INTO "fx_manual_rates" ("organization_id", "date", "currency", "rate")
SELECT o."id", r."date", r."currency", r."rate"
FROM "organizations" o CROSS JOIN "fx_rates" r
WHERE r."source" = 'manual'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
DELETE FROM "fx_rates" WHERE "source" = 'manual';
--> statement-breakpoint
-- Bot API fayl manzilida bot tokeni turadi — bunday avatarlar o'chiriladi.
UPDATE "users" SET "avatar_url" = NULL WHERE "avatar_url" LIKE '%api.telegram.org/%';
--> statement-breakpoint
UPDATE "telegram_logins" SET "photo_url" = NULL WHERE "photo_url" LIKE '%api.telegram.org/%';
