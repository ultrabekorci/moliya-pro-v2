-- Ko'p-tashkilotlilik (multi-tenancy) va yangi autentifikatsiya modeli.
--
-- Mavjud ma'lumot yo'qolmaydi: barcha yozuvlar bitta tashkilotga ko'chiriladi,
-- mavjud foydalanuvchilar esa o'sha tashkilotning a'zolariga aylanadi.
-- Birinchi administrator "egasi" (owner) roli oladi.

-- ---------------------------------------------------------------------------
-- 1. Tashkilotlar
-- ---------------------------------------------------------------------------

CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text DEFAULT 'viewer' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"permissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role" text DEFAULT 'operator' NOT NULL,
	"permissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"token_hash" text NOT NULL,
	"invited_by" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. Kirish usullari
-- ---------------------------------------------------------------------------

CREATE TABLE "identities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_account_id" text NOT NULL,
	"email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_states" (
	"state" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"code_verifier" text NOT NULL,
	"redirect_to" text,
	"invite_token" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. `users` — email va ixtiyoriy parol
-- ---------------------------------------------------------------------------

ALTER TABLE "users" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "avatar_url" text;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "login" DROP NOT NULL;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. Sessiya — ochilgan tashkilot
-- ---------------------------------------------------------------------------

ALTER TABLE "sessions" ADD COLUMN "active_organization_id" uuid;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. `organization_id` ustunlari (avval bo'sh bo'lishi mumkin)
-- ---------------------------------------------------------------------------

ALTER TABLE "firms" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "points" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "organization_id" uuid;--> statement-breakpoint
ALTER TABLE "app_config" ADD COLUMN "organization_id" uuid;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 6. Mavjud ma'lumotni bitta tashkilotga ko'chirish
-- ---------------------------------------------------------------------------

DO $$
DECLARE
	v_org_id uuid;
	v_org_name text;
	v_owner_id uuid;
	v_slug text;
BEGIN
	-- Bazada umuman ma'lumot bo'lmasa (yangi o'rnatish) hech narsa qilinmaydi.
	IF NOT EXISTS (SELECT 1 FROM "users") AND NOT EXISTS (SELECT 1 FROM "firms") THEN
		RETURN;
	END IF;

	SELECT "value" INTO v_org_name FROM "app_config" WHERE "key" = 'organizationName' LIMIT 1;
	SELECT "id" INTO v_owner_id FROM "users" WHERE "role" = 'admin' ORDER BY "created_at" LIMIT 1;
	IF v_owner_id IS NULL THEN
		SELECT "id" INTO v_owner_id FROM "users" ORDER BY "created_at" LIMIT 1;
	END IF;

	v_slug := 'org-' || substr(md5(random()::text || clock_timestamp()::text), 1, 10);

	INSERT INTO "organizations" ("name", "slug", "created_by")
	VALUES (COALESCE(NULLIF(v_org_name, ''), 'Moliya-Pro'), v_slug, v_owner_id)
	RETURNING "id" INTO v_org_id;

	-- Mavjud foydalanuvchilar shu tashkilotning a'zolariga aylanadi.
	-- Birinchi administrator — egasi.
	INSERT INTO "organization_members" ("organization_id", "user_id", "role", "status", "permissions")
	SELECT
		v_org_id,
		u."id",
		CASE WHEN u."id" = v_owner_id THEN 'owner' ELSE u."role" END,
		u."status",
		u."permissions"
	FROM "users" u;

	UPDATE "firms"        SET "organization_id" = v_org_id WHERE "organization_id" IS NULL;
	UPDATE "accounts"     SET "organization_id" = v_org_id WHERE "organization_id" IS NULL;
	UPDATE "points"       SET "organization_id" = v_org_id WHERE "organization_id" IS NULL;
	UPDATE "categories"   SET "organization_id" = v_org_id WHERE "organization_id" IS NULL;
	UPDATE "transactions" SET "organization_id" = v_org_id WHERE "organization_id" IS NULL;
	UPDATE "audit_log"    SET "organization_id" = v_org_id WHERE "organization_id" IS NULL;
	UPDATE "app_config"   SET "organization_id" = v_org_id WHERE "organization_id" IS NULL;

	-- Ochiq sessiyalar shu tashkilotda qoladi — foydalanuvchi tizimdan chiqib ketmaydi.
	UPDATE "sessions" SET "active_organization_id" = v_org_id WHERE "active_organization_id" IS NULL;
END $$;
--> statement-breakpoint

-- Tashkilotsiz qolgan yozuv bo'lishi mumkin emas, lekin ehtiyot uchun tozalaymiz.
DELETE FROM "app_config"   WHERE "organization_id" IS NULL;--> statement-breakpoint
DELETE FROM "audit_log"    WHERE "organization_id" IS NULL;--> statement-breakpoint
DELETE FROM "transactions" WHERE "organization_id" IS NULL;--> statement-breakpoint
DELETE FROM "points"       WHERE "organization_id" IS NULL;--> statement-breakpoint
DELETE FROM "categories"   WHERE "organization_id" IS NULL;--> statement-breakpoint
DELETE FROM "accounts"     WHERE "organization_id" IS NULL;--> statement-breakpoint
DELETE FROM "firms"        WHERE "organization_id" IS NULL;--> statement-breakpoint

ALTER TABLE "firms"        ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts"     ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "points"       ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "categories"   ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_log"    ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "app_config"   ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 7. `app_config` — birlamchi kalit endi (tashkilot, kalit)
-- ---------------------------------------------------------------------------

ALTER TABLE "app_config" DROP CONSTRAINT IF EXISTS "app_config_pkey";--> statement-breakpoint
ALTER TABLE "app_config" ADD CONSTRAINT "app_config_organization_id_key_pk" PRIMARY KEY ("organization_id", "key");--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 8. Eski ustunlarni olib tashlash (rol endi a'zolikda)
-- ---------------------------------------------------------------------------

ALTER TABLE "users" DROP COLUMN IF EXISTS "role";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN IF EXISTS "status";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN IF EXISTS "permissions";--> statement-breakpoint

-- `login_attempts` endi email bilan ham ishlaydi.
ALTER TABLE "login_attempts" RENAME COLUMN "login" TO "identifier";--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 9. Tashqi kalitlar
-- ---------------------------------------------------------------------------

ALTER TABLE "organizations" ADD CONSTRAINT "organizations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD CONSTRAINT "organization_invites_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD CONSTRAINT "organization_invites_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identities" ADD CONSTRAINT "identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_active_organization_id_organizations_id_fk" FOREIGN KEY ("active_organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "firms" ADD CONSTRAINT "firms_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points" ADD CONSTRAINT "points_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_config" ADD CONSTRAINT "app_config_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 10. Indekslar — nomlar endi tashkilot bo'yicha takrorlanmas
-- ---------------------------------------------------------------------------

DROP INDEX IF EXISTS "firms_name_key";--> statement-breakpoint
DROP INDEX IF EXISTS "accounts_name_key";--> statement-breakpoint
DROP INDEX IF EXISTS "points_name_key";--> statement-breakpoint
DROP INDEX IF EXISTS "categories_name_key";--> statement-breakpoint
DROP INDEX IF EXISTS "transactions_date_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "transactions_kind_date_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "audit_at_idx";--> statement-breakpoint

CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations" USING btree (lower("slug"));--> statement-breakpoint
CREATE UNIQUE INDEX "organization_members_key" ON "organization_members" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE INDEX "organization_members_user_idx" ON "organization_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_invites_hash_key" ON "organization_invites" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "organization_invites_org_idx" ON "organization_invites" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "identities_provider_account_key" ON "identities" USING btree ("provider","provider_account_id");--> statement-breakpoint
CREATE INDEX "identities_user_idx" ON "identities" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_tokens_hash_key" ON "auth_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "auth_tokens_user_idx" ON "auth_tokens" USING btree ("user_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_key" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "firms_name_key" ON "firms" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_name_key" ON "accounts" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "points_name_key" ON "points" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "categories_name_key" ON "categories" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE INDEX "transactions_org_date_idx" ON "transactions" USING btree ("organization_id","date");--> statement-breakpoint
CREATE INDEX "transactions_org_kind_date_idx" ON "transactions" USING btree ("organization_id","kind","date");--> statement-breakpoint
CREATE INDEX "audit_org_at_idx" ON "audit_log" USING btree ("organization_id","created_at");
