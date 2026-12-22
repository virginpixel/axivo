import Link from "next/link";
import { db } from "@/shared/db";
import { getSetting, SETTING_KEYS } from "@/shared/settings/settings";
import { ChevronRight, ArrowLeft, Building2 } from "lucide-react";
import { staffPageUser } from "@/app/me/staff-page";
import { servesCompany } from "@/shared/auth/sharing";
import { companyLogoUrl } from "@/shared/company-logo";
import { CompanyLogo } from "@/shared/ui/company-logo";

export const dynamic = "force-dynamic";
export const metadata = { title: "Submit a request" };

/**
 * The request forms (SDS Doc 22), behind sign-in since Doc 26: only people IT
 * has given access can raise requests, and the form fills in who they are.
 * When more than one company publishes forms the page is a company chooser
 * first. Selection rides in the "c" query param so it never collides with a
 * form slug at /r/<slug>.
 */
export default async function RequestFormsPage({
  searchParams,
}: {
  searchParams: Promise<{ c?: string }>;
}) {
  const { c: selected } = await searchParams;
  await staffPageUser(selected ? `/r?c=${selected}` : "/r");
  const [companies, forms, branding] = await Promise.all([
    db.company.findMany({
      where: { isActive: true, deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, logoPath: true },
    }),
    db.form.findMany({
      // Include shared forms (companyId null) alongside company-bound ones.
      where: {
        status: "PUBLISHED",
        isActive: true,
        deletedAt: null,
        OR: [{ companyId: null }, { company: { isActive: true } }],
      },
      orderBy: { name: "asc" },
      include: {
        company: { select: { id: true, name: true } },
        companies: { select: { companyId: true } },
        requestType: { select: { name: true, kind: true } },
      },
    }),
    getSetting<{ systemName?: string; logoStorageKey?: string }>(SETTING_KEYS.BRANDING),
  ]);

  // A shared form belongs under every company it serves, so a requester finds
  // it whichever of them they pick. Forms arrive sorted by name.
  const groups: Group[] = [];
  for (const company of companies) {
    const groupForms = forms.filter((form) => servesCompany(form, company.id));
    if (groupForms.length > 0) groups.push({ id: company.id, name: company.name, logo: companyLogoUrl(company), forms: groupForms });
  }

  // The chooser only earns its place when more than one company has forms.
  const showChooser = groups.length > 1;

  const activeGroup =
    showChooser && selected ? (groups.find((group) => group.id === selected) ?? null) : null;

  // One company's list carries that company's logo: the one picked, or the
  // only one with forms. The chooser itself belongs to nobody in particular, so
  // it keeps the brand logo, as does everything until a company has its own.
  const heading = activeGroup ?? (showChooser ? null : (groups[0] ?? null));

  const subtitle =
    forms.length === 0
      ? "No request forms are published yet."
      : showChooser && !activeGroup
        ? "Select your company to see its request forms."
        : "Choose a form below.";

  return (
    <main className="min-h-screen bg-background py-10">
      <div className="mx-auto w-full max-w-2xl px-4">
        <Link
          href="/"
          className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden /> Home
        </Link>
        <div className="mb-8 text-center">
          {heading?.logo ? (
            <CompanyLogo src={heading.logo} name={heading.name} className="mx-auto mb-3 h-20" />
          ) : branding.logoStorageKey && (!heading || !companies.some((company) => company.logoPath)) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/api/branding/logo" alt="" className="mx-auto mb-3 max-h-16 w-auto dark:brightness-0 dark:invert" />
          ) : null}
          <p className="label-caps text-accent-foreground">{heading?.name ?? branding.systemName ?? "Axivo"}</p>
          <h1 className="mt-1.5 text-3xl font-semibold">Submit a request</h1>
          <p className="mx-auto mt-2 max-w-[52ch] text-sm leading-relaxed text-muted-foreground">
            {subtitle}
          </p>
        </div>

        {forms.length === 0 ? (
          <div className="rounded-lg border bg-card p-10 text-center text-sm text-muted-foreground">
            No request forms are published yet. Please contact your IT department.
          </div>
        ) : !showChooser ? (
          <ul className="space-y-2">
            {forms.map((form) => (
              <li key={form.id}>
                <FormLink form={form} companyId={heading?.id} />
              </li>
            ))}
          </ul>
        ) : activeGroup ? (
          <div className="space-y-4">
            <Link
              href="/r"
              className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" /> All companies
            </Link>
            <ul className="space-y-2">
              {activeGroup.forms.map((form) => (
                <li key={form.id}>
                  <FormLink form={form} companyId={activeGroup.id} />
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ul className="space-y-2">
            {groups.map((group) => (
              <li key={group.id}>
                <Link
                  href={`/r?c=${group.id}`}
                  prefetch={false}
                  className="flex items-center justify-between gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary/60"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="flex h-12 w-24 shrink-0 items-center justify-center">
                      {group.logo ? (
                        <CompanyLogo src={group.logo} name="" className="max-h-12" />
                      ) : (
                        <Building2 className="h-5 w-5 text-muted-foreground" aria-hidden />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{group.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {group.forms.length} form{group.forms.length === 1 ? "" : "s"}
                      </span>
                    </span>
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

interface Group {
  id: string;
  name: string;
  /** Address of the company's logo, when it has one. */
  logo: string | null;
  forms: {
    id: string;
    slug: string;
    name: string;
    description: string | null;
    requestType: { kind: string };
  }[];
}

/** One selectable form. */
function FormLink({ form, companyId }: { form: Group["forms"][number]; companyId?: string }) {
  const kindLabel =
    form.requestType.kind === "ASSET_REQUEST"
      ? "Asset request"
      : form.requestType.kind === "ASSET_CHECKOUT"
        ? "Asset checkout"
        : form.requestType.kind === "ROLE_CHANGE"
          ? "Access change"
          : "Application access";
  return (
    <Link
      // nginx limits how often these pages are opened; fetching every form on
      // the list ahead of time would use that up before one is chosen.
      prefetch={false}
      href={companyId ? `/r/${form.slug}?c=${companyId}` : `/r/${form.slug}`}
      className="flex items-center justify-between gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary/60"
    >
      <span>
        <span className="block font-semibold">{form.name}</span>
        <span className="block text-xs text-muted-foreground">
          {kindLabel}
          {form.description ? ` · ${form.description}` : ""}
        </span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}
