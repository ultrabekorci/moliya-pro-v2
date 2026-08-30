CREATE TABLE "telegram_logins" (
	"link_code" text PRIMARY KEY NOT NULL,
	"poll_key" text NOT NULL,
	"confirm_code" text NOT NULL,
	"invite_token" text,
	"telegram_id" text,
	"display_name" text,
	"photo_url" text,
	"confirmed_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "telegram_logins_expiry_idx" ON "telegram_logins" USING btree ("expires_at");