"use client";

import { useState } from "react";
import { CompanyLogo } from "@/shared/ui/company-logo";
import { PublicRequestForm } from "./request-form";

type FormProps = Omit<React.ComponentProps<typeof PublicRequestForm>, "onCompanyChange">;

/**
 * The form under its heading. A company's own form always carries that
 * company's logo, whoever the request is for. A shared form belongs to nobody,
 * so it follows the company of the person the request is for; until somebody is
 * named, `startCompanyId` stands in: the company the form was opened from.
 */
export function RequestFormPage({
  title,
  description,
  servesLabel,
  logos,
  startCompanyId,
  earlierLogos,
  form,
}: {
  title: string;
  description: string | null;
  /** Who the form is for, shown until the request names a company. */
  servesLabel: string;
  /** Logo address by company id; companies without a logo are left out. */
  logos: Record<string, string>;
  startCompanyId: string | null;
  /** The logos set for every form before each company had its own. */
  earlierLogos: string[];
  form: FormProps;
}) {
  const [chosenId, setChosenId] = useState("");
  const companyId = form.formCompanyId ?? (chosenId || startCompanyId);
  const company = form.companies.find((entry) => entry.id === companyId);
  const logo = company ? logos[company.id] : undefined;

  return (
    <>
      <div className="mb-6 text-center">
        {logo && company ? (
          <CompanyLogo key={company.id} src={logo} name={company.name} className="mx-auto mb-4 h-20" />
        ) : earlierLogos.length > 0 ? (
          <div className="mb-4 flex items-center justify-around gap-3">
            {earlierLogos.map((src) => (
              <CompanyLogo key={src} src={src} name="" className="max-h-14 min-w-0" />
            ))}
          </div>
        ) : null}
        <p className="label-caps text-accent-foreground">{company?.name ?? servesLabel}</p>
        <h1 className="mt-1.5 text-3xl font-semibold">{title}</h1>
        {description ? <p className="mt-2 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      <PublicRequestForm {...form} onCompanyChange={setChosenId} />
    </>
  );
}
