-- Sharing with chosen companies (Doc 00 §7): a license, a credential set or a
-- form shared with more than one company can now name them. No rows means every
-- company, so everything shared today keeps working as it did.
CREATE TABLE "license_properties" (
    "id" UUID NOT NULL,
    "license_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "license_properties_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "credential_set_properties" (
    "id" UUID NOT NULL,
    "credential_set_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credential_set_properties_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "form_properties" (
    "id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_properties_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "license_properties_company_id_idx" ON "license_properties"("company_id");
CREATE UNIQUE INDEX "license_properties_license_id_company_id_key" ON "license_properties"("license_id", "company_id");
CREATE INDEX "credential_set_properties_company_id_idx" ON "credential_set_properties"("company_id");
CREATE UNIQUE INDEX "credential_set_properties_credential_set_id_company_id_key" ON "credential_set_properties"("credential_set_id", "company_id");
CREATE INDEX "form_properties_company_id_idx" ON "form_properties"("company_id");
CREATE UNIQUE INDEX "form_properties_form_id_company_id_key" ON "form_properties"("form_id", "company_id");

ALTER TABLE "license_properties" ADD CONSTRAINT "license_properties_license_id_fkey" FOREIGN KEY ("license_id") REFERENCES "licenses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "license_properties" ADD CONSTRAINT "license_properties_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credential_set_properties" ADD CONSTRAINT "credential_set_properties_credential_set_id_fkey" FOREIGN KEY ("credential_set_id") REFERENCES "credential_sets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "credential_set_properties" ADD CONSTRAINT "credential_set_properties_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "form_properties" ADD CONSTRAINT "form_properties_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_properties" ADD CONSTRAINT "form_properties_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
