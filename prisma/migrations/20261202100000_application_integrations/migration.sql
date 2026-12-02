-- CreateEnum
CREATE TYPE "IntegrationDirection" AS ENUM ('SENDS', 'RECEIVES', 'BOTH');

-- AlterEnum
ALTER TYPE "CatalogKind" ADD VALUE 'INTEGRATION_TYPE';

-- CreateTable
CREATE TABLE "application_integrations" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "target_application_id" UUID,
    "target_name" TEXT,
    "type_id" UUID NOT NULL,
    "direction" "IntegrationDirection" NOT NULL DEFAULT 'BOTH',
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "application_integrations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "application_integrations_application_id_idx" ON "application_integrations"("application_id");

-- CreateIndex
CREATE INDEX "application_integrations_target_application_id_idx" ON "application_integrations"("target_application_id");

-- CreateIndex
CREATE INDEX "application_integrations_type_id_idx" ON "application_integrations"("type_id");

-- AddForeignKey
ALTER TABLE "application_integrations" ADD CONSTRAINT "application_integrations_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_integrations" ADD CONSTRAINT "application_integrations_target_application_id_fkey" FOREIGN KEY ("target_application_id") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_integrations" ADD CONSTRAINT "application_integrations_type_id_fkey" FOREIGN KEY ("type_id") REFERENCES "catalog_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
