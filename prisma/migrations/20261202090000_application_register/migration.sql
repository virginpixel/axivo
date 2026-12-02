-- CreateEnum
CREATE TYPE "ApplicationHosting" AS ENUM ('CLOUD', 'VENDOR_HOSTED', 'ON_PREMISES', 'HYBRID');

-- CreateEnum
CREATE TYPE "ApplicationCostPeriod" AS ENUM ('MONTHLY', 'YEARLY', 'ONE_OFF');

-- AlterTable
ALTER TABLE "applications" ADD COLUMN     "contact_email" TEXT,
ADD COLUMN     "contact_name" TEXT,
ADD COLUMN     "contact_phone" TEXT,
ADD COLUMN     "cost_amount" DECIMAL(14,2),
ADD COLUMN     "cost_currency" TEXT,
ADD COLUMN     "cost_period" "ApplicationCostPeriod",
ADD COLUMN     "hosting_type" "ApplicationHosting",
ADD COLUMN     "requestable" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "vendor_id" UUID;

-- AlterTable
ALTER TABLE "budget_lines" ADD COLUMN     "application_id" UUID;

-- CreateTable
CREATE TABLE "application_properties" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "application_properties_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "application_properties_company_id_idx" ON "application_properties"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "application_properties_application_id_company_id_key" ON "application_properties"("application_id", "company_id");

-- CreateIndex
CREATE INDEX "budget_lines_application_id_idx" ON "budget_lines"("application_id");

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_properties" ADD CONSTRAINT "application_properties_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_properties" ADD CONSTRAINT "application_properties_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "budget_lines" ADD CONSTRAINT "budget_lines_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;
