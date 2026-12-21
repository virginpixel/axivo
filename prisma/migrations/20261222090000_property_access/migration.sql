-- Property access (Doc 00 §7): an account can cover several properties, or
-- every one. Ticket properties become property access: one setting for
-- records, budgets and tickets.
ALTER TABLE "system_user_ticket_companies" RENAME TO "system_user_companies";
ALTER TABLE "system_user_companies" RENAME CONSTRAINT "system_user_ticket_companies_pkey" TO "system_user_companies_pkey";
ALTER TABLE "system_user_companies" RENAME CONSTRAINT "system_user_ticket_companies_system_user_id_fkey" TO "system_user_companies_system_user_id_fkey";
ALTER TABLE "system_user_companies" RENAME CONSTRAINT "system_user_ticket_companies_company_id_fkey" TO "system_user_companies_company_id_fkey";
ALTER INDEX "system_user_ticket_companies_company_id_idx" RENAME TO "system_user_companies_company_id_idx";

-- An account's own company is implied, so a row for it is not needed.
DELETE FROM "system_user_companies" suc
USING "system_users" su, "people" p
WHERE su."id" = suc."system_user_id" AND p."id" = su."person_id" AND p."company_id" = suc."company_id";

ALTER TABLE "system_users" ADD COLUMN "all_companies" BOOLEAN NOT NULL DEFAULT false;
