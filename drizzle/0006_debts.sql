--> Kredit jadvali qarzning umumiy shakliga aylantiriladi: bank krediti ham,
--> odamdan olingan qarz ham, birovga berilgan qarz ham bitta jadvalda.
--> RENAME ishlatiladi — DROP qilinsa kiritilgan ma'lumot yo'qolardi.
ALTER TABLE "credits" RENAME TO "debts";--> statement-breakpoint
ALTER TABLE "credit_payments" RENAME TO "debt_payments";--> statement-breakpoint
ALTER TABLE "debt_payments" RENAME COLUMN "credit_id" TO "debt_id";--> statement-breakpoint
ALTER TABLE "debts" RENAME COLUMN "lender" TO "counterparty";--> statement-breakpoint

ALTER TABLE "debts" ADD COLUMN "direction" text DEFAULT 'payable' NOT NULL;--> statement-breakpoint
ALTER TABLE "debts" ADD COLUMN "due_date" date;--> statement-breakpoint
ALTER TABLE "debts" ADD COLUMN "monthly_plan_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint

DROP INDEX IF EXISTS "credits_org_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "credit_payments_credit_idx";--> statement-breakpoint
CREATE INDEX "debts_org_idx" ON "debts" USING btree ("organization_id","direction","sort_order");--> statement-breakpoint
CREATE INDEX "debt_payments_debt_idx" ON "debt_payments" USING btree ("debt_id","date");
