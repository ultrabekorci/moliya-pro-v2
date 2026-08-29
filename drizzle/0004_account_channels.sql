ALTER TABLE "accounts" ADD COLUMN "settles_into_id" uuid;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "usage" text DEFAULT 'both' NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_settles_into_id_accounts_id_fk" FOREIGN KEY ("settles_into_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_channel_id_accounts_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."accounts"("id") ON DELETE restrict ON UPDATE no action;