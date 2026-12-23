-- Who uses a shared account, from when until when (Doc 10 Ch4). Everyone on
-- the list is equal, so the single responsible person becomes its first user.
CREATE TABLE "shared_account_users" (
    "id" UUID NOT NULL,
    "shared_account_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_by" UUID,
    "ended_at" TIMESTAMP(3),
    "ended_by" UUID,

    CONSTRAINT "shared_account_users_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "shared_account_users_shared_account_id_ended_at_idx" ON "shared_account_users"("shared_account_id", "ended_at");
CREATE INDEX "shared_account_users_person_id_ended_at_idx" ON "shared_account_users"("person_id", "ended_at");
-- Nobody is on the same account twice at once.
CREATE UNIQUE INDEX "shared_account_users_current_key" ON "shared_account_users"("shared_account_id", "person_id") WHERE "ended_at" IS NULL;

ALTER TABLE "shared_account_users" ADD CONSTRAINT "shared_account_users_shared_account_id_fkey" FOREIGN KEY ("shared_account_id") REFERENCES "shared_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shared_account_users" ADD CONSTRAINT "shared_account_users_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "people"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "shared_account_users" ("id", "shared_account_id", "person_id", "started_at", "started_by")
SELECT gen_random_uuid(), "id", "responsible_id", "created_at", "created_by"
FROM "shared_accounts" WHERE "deleted_at" IS NULL AND "is_active";

ALTER TABLE "shared_accounts" DROP CONSTRAINT "shared_accounts_responsible_id_fkey";
DROP INDEX "shared_accounts_responsible_id_idx";
ALTER TABLE "shared_accounts" DROP COLUMN "responsible_id";

-- An account nobody uses for now, kept with its licenses for a replacement.
ALTER TABLE "shared_accounts" ADD COLUMN "held_since" TIMESTAMP(3);
ALTER TABLE "shared_accounts" ADD COLUMN "held_from_id" UUID;
ALTER TABLE "shared_accounts" ADD COLUMN "held_position_id" UUID;
ALTER TABLE "shared_accounts" ADD COLUMN "given_to_id" UUID;
ALTER TABLE "shared_accounts" ADD COLUMN "given_at" TIMESTAMP(3);
CREATE INDEX "shared_accounts_held_since_idx" ON "shared_accounts"("held_since");
ALTER TABLE "shared_accounts" ADD CONSTRAINT "shared_accounts_held_from_id_fkey" FOREIGN KEY ("held_from_id") REFERENCES "people"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "shared_accounts" ADD CONSTRAINT "shared_accounts_held_position_id_fkey" FOREIGN KEY ("held_position_id") REFERENCES "positions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "shared_accounts" ADD CONSTRAINT "shared_accounts_given_to_id_fkey" FOREIGN KEY ("given_to_id") REFERENCES "people"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A license a clearance keeps for the replacement, and the address it stays with.
ALTER TYPE "ClearanceItemStatus" ADD VALUE 'KEPT';
ALTER TABLE "clearance_items" ADD COLUMN "kept_email" TEXT;
