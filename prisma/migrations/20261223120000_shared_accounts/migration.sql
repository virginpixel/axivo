-- Shared accounts (Doc 10 Ch4): a mailbox or sign-in several people use, which
-- can hold a license seat of its own. Every seat held today belongs to a
-- person and stays exactly as it is.
CREATE TABLE "shared_accounts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "department_id" UUID,
    "responsible_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "updated_by" UUID,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" UUID,

    CONSTRAINT "shared_accounts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "shared_accounts_company_id_email_key" ON "shared_accounts"("company_id", "email");
CREATE INDEX "shared_accounts_responsible_id_idx" ON "shared_accounts"("responsible_id");

ALTER TABLE "shared_accounts" ADD CONSTRAINT "shared_accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shared_accounts" ADD CONSTRAINT "shared_accounts_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "shared_accounts" ADD CONSTRAINT "shared_accounts_responsible_id_fkey" FOREIGN KEY ("responsible_id") REFERENCES "people"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A seat is held by a person or by a shared account, never both or neither.
ALTER TABLE "license_assignments" ALTER COLUMN "person_id" DROP NOT NULL;
ALTER TABLE "license_assignments" ADD COLUMN "shared_account_id" UUID;
CREATE INDEX "license_assignments_shared_account_id_status_idx" ON "license_assignments"("shared_account_id", "status");
ALTER TABLE "license_assignments" ADD CONSTRAINT "license_assignments_shared_account_id_fkey" FOREIGN KEY ("shared_account_id") REFERENCES "shared_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "license_assignments" ADD CONSTRAINT "license_assignments_one_holder" CHECK (num_nonnulls("person_id", "shared_account_id") = 1);

-- A clearance records the shared accounts the leaver handed to somebody else.
ALTER TYPE "ClearanceItemKind" ADD VALUE 'SHARED_ACCOUNT';
ALTER TABLE "clearance_items" ADD COLUMN "shared_account_id" UUID;
ALTER TABLE "clearance_items" ADD CONSTRAINT "clearance_items_shared_account_id_fkey" FOREIGN KEY ("shared_account_id") REFERENCES "shared_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
