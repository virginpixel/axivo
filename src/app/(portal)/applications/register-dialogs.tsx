"use client";

import { useState } from "react";
import { FileText, Link2, Pencil, Unlink, Wallet } from "lucide-react";
import {
  updateApplicationDetailsAction,
  linkApplicationContractAction,
  unlinkApplicationContractAction,
  linkApplicationBudgetLineAction,
  unlinkApplicationBudgetLineAction,
} from "@/modules/applications/actions";
import {
  COST_PERIODS,
  COST_PERIOD_LABELS,
  HOSTING_LABELS,
  HOSTING_TYPES,
  ON_OUR_SERVERS,
  type CostPeriod,
  type HostingType,
} from "@/modules/applications/validators";
import { useAction } from "@/shared/ui/use-action";
import { Button } from "@/shared/ui/button";
import { Input, Select, Label, FieldError, HelperText } from "@/shared/ui/input";
import { Combobox } from "@/shared/ui/combobox";
import { MultiSelect } from "@/shared/ui/multi-select";
import { Dialog, DialogContent, DialogTrigger, ConfirmDialog } from "@/shared/ui/dialog";

interface Option {
  id: string;
  name: string;
  hint?: string;
}

export interface ApplicationDetails {
  id: string;
  isShared: boolean;
  usedAtCompanyIds: string[];
  hostingType: HostingType | null;
  serverIds: string[];
  loginUrl: string | null;
  vendorId: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  costAmount: number | null;
  costCurrency: string | null;
  costPeriod: CostPeriod | null;
}

/** Where it is used and hosted, the vendor's contact and what it costs. */
export function ApplicationDetailsDialog({
  application,
  companies,
  servers,
  vendors,
  currencies,
}: {
  application: ApplicationDetails;
  companies: Option[];
  servers: Option[];
  vendors: Option[];
  currencies: string[];
}) {
  const { run, loading, fieldErrors } = useAction();
  const [open, setOpen] = useState(false);
  const initial = () => ({
    usedAtCompanyIds: application.usedAtCompanyIds,
    hostingType: application.hostingType ?? "",
    serverIds: application.serverIds,
    loginUrl: application.loginUrl ?? "",
    vendorId: application.vendorId ?? "",
    contactName: application.contactName ?? "",
    contactEmail: application.contactEmail ?? "",
    contactPhone: application.contactPhone ?? "",
    costAmount: application.costAmount !== null ? String(application.costAmount) : "",
    // Budgets are kept in USD, so a new cost starts there.
    costCurrency: application.costCurrency ?? (currencies.includes("USD") ? "USD" : currencies[0] ?? "USD"),
    costPeriod: application.costPeriod ?? "YEARLY",
  });
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<ReturnType<typeof initial>>) => setForm((f) => ({ ...f, ...patch }));
  const onOurServers = ON_OUR_SERVERS.includes(form.hostingType as HostingType);

  function save() {
    run(
      () =>
        updateApplicationDetailsAction(application.id, {
          usedAtCompanyIds: application.isShared ? form.usedAtCompanyIds : [],
          hostingType: form.hostingType || null,
          serverIds: onOurServers ? form.serverIds : [],
          loginUrl: form.loginUrl,
          vendorId: form.vendorId || null,
          contactName: form.contactName,
          contactEmail: form.contactEmail,
          contactPhone: form.contactPhone,
          costAmount: form.costAmount,
          costCurrency: form.costAmount ? form.costCurrency : null,
          costPeriod: form.costAmount ? form.costPeriod : null,
        }),
      { successMessage: "Details saved.", onSuccess: () => setOpen(false) },
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) setForm(initial()); setOpen(next); }}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline"><Pencil className="h-4 w-4" /> Edit details</Button>
      </DialogTrigger>
      <DialogContent title="Application details" description="Where it is used and hosted, who supports it and what it costs." wide>
        <div className="grid gap-4 sm:grid-cols-2">
          {application.isShared ? (
            <div className="sm:col-span-2">
              <Label htmlFor="reg-used-at">Used at</Label>
              <MultiSelect
                id="reg-used-at"
                values={form.usedAtCompanyIds}
                placeholder="Every property"
                options={companies.map((c) => ({ value: c.id, label: c.name }))}
                onChange={(values) => set({ usedAtCompanyIds: values })}
              />
              <FieldError message={fieldErrors.usedAtCompanyIds} />
              <HelperText>Leave empty when every property uses it.</HelperText>
            </div>
          ) : null}

          <div>
            <Label htmlFor="reg-hosting">Hosting</Label>
            <Select id="reg-hosting" value={form.hostingType} onChange={(e) => set({ hostingType: e.target.value })}>
              <option value="">Not recorded</option>
              {HOSTING_TYPES.map((type) => (
                <option key={type} value={type}>{HOSTING_LABELS[type]}</option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="reg-url">Link</Label>
            <Input id="reg-url" value={form.loginUrl} placeholder="https://" onChange={(e) => set({ loginUrl: e.target.value })} />
            <FieldError message={fieldErrors.loginUrl} />
          </div>
          {onOurServers ? (
            <div className="sm:col-span-2">
              <Label htmlFor="reg-servers">Servers it runs on</Label>
              <MultiSelect
                id="reg-servers"
                values={form.serverIds}
                placeholder="Select servers"
                options={servers.map((s) => ({ value: s.id, label: s.name, hint: s.hint }))}
                onChange={(values) => set({ serverIds: values })}
              />
              <FieldError message={fieldErrors.serverIds} />
              <HelperText>The server&apos;s own page lists this application too.</HelperText>
            </div>
          ) : null}

          <div className="sm:col-span-2">
            <Label htmlFor="reg-vendor">Vendor</Label>
            <Combobox
              id="reg-vendor"
              value={form.vendorId}
              placeholder="Select vendor"
              emptyLabel="None"
              options={vendors.map((v) => ({ value: v.id, label: v.name }))}
              onChange={(value) => set({ vendorId: value })}
            />
            <FieldError message={fieldErrors.vendorId} />
          </div>
          <div>
            <Label htmlFor="reg-contact-name">Vendor contact</Label>
            <Input id="reg-contact-name" value={form.contactName} placeholder="Name" onChange={(e) => set({ contactName: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="reg-contact-phone">Phone</Label>
            <Input id="reg-contact-phone" value={form.contactPhone} onChange={(e) => set({ contactPhone: e.target.value })} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="reg-contact-email">Email</Label>
            <Input id="reg-contact-email" type="email" value={form.contactEmail} onChange={(e) => set({ contactEmail: e.target.value })} />
            <FieldError message={fieldErrors.contactEmail} />
          </div>

          <div className="sm:col-span-2 grid gap-3 sm:grid-cols-[1fr_7rem_9rem]">
            <div>
              <Label htmlFor="reg-cost">Cost</Label>
              <Input
                id="reg-cost"
                type="number"
                min={0}
                step="0.01"
                value={form.costAmount}
                placeholder="From the linked contracts"
                onChange={(e) => set({ costAmount: e.target.value })}
              />
              <FieldError message={fieldErrors.costAmount} />
            </div>
            <div>
              <Label htmlFor="reg-currency">Currency</Label>
              <Select id="reg-currency" value={form.costCurrency} disabled={!form.costAmount} onChange={(e) => set({ costCurrency: e.target.value })}>
                {currencies.map((code) => (
                  <option key={code} value={code}>{code}</option>
                ))}
              </Select>
              <FieldError message={fieldErrors.costCurrency} />
            </div>
            <div>
              <Label htmlFor="reg-period">Paid</Label>
              <Select id="reg-period" value={form.costPeriod} disabled={!form.costAmount} onChange={(e) => set({ costPeriod: e.target.value as CostPeriod })}>
                {COST_PERIODS.map((period) => (
                  <option key={period} value={period}>{COST_PERIOD_LABELS[period]}</option>
                ))}
              </Select>
              <FieldError message={fieldErrors.costPeriod} />
            </div>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground sm:col-span-2">
            Leave the cost empty to show what the linked contracts cost. An amount typed here takes their place.
          </p>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button loading={loading} onClick={save}>Save</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Pick one of the contracts not linked yet. */
export function LinkContractDialog({ applicationId, contracts }: { applicationId: string; contracts: Option[] }) {
  const { run, loading, fieldErrors } = useAction();
  const [open, setOpen] = useState(false);
  const [contractId, setContractId] = useState("");
  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) setContractId(""); setOpen(next); }}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline"><FileText className="h-4 w-4" /> Link contract</Button>
      </DialogTrigger>
      <DialogContent title="Link a contract" description="Its cost is shown on the application unless a cost is typed in there.">
        <Label htmlFor="link-contract" required>Contract</Label>
        <Combobox
          id="link-contract"
          value={contractId}
          placeholder="Select contract"
          options={contracts.map((c) => ({ value: c.id, label: c.name, hint: c.hint }))}
          onChange={setContractId}
        />
        <FieldError message={fieldErrors.contractId} />
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            loading={loading}
            disabled={!contractId}
            onClick={() =>
              run(() => linkApplicationContractAction({ applicationId, contractId }), {
                successMessage: "Contract linked.",
                onSuccess: () => setOpen(false),
              })
            }
          >
            Link
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Pick one of the OPEX lines that pays for nothing yet. */
export function LinkBudgetLineDialog({ applicationId, lines }: { applicationId: string; lines: Option[] }) {
  const { run, loading, fieldErrors } = useAction();
  const [open, setOpen] = useState(false);
  const [budgetLineId, setBudgetLineId] = useState("");
  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) setBudgetLineId(""); setOpen(next); }}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline"><Wallet className="h-4 w-4" /> Link budget line</Button>
      </DialogTrigger>
      <DialogContent title="Link an OPEX line" description="The budget line that pays for this application.">
        <Label htmlFor="link-budget-line" required>Budget line</Label>
        <Combobox
          id="link-budget-line"
          value={budgetLineId}
          placeholder="Select budget line"
          options={lines.map((l) => ({ value: l.id, label: l.name, hint: l.hint }))}
          onChange={setBudgetLineId}
        />
        <FieldError message={fieldErrors.budgetLineId} />
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            loading={loading}
            disabled={!budgetLineId}
            onClick={() =>
              run(() => linkApplicationBudgetLineAction({ applicationId, budgetLineId }), {
                successMessage: "Budget line linked.",
                onSuccess: () => setOpen(false),
              })
            }
          >
            <Link2 className="h-4 w-4" /> Link
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function UnlinkButton({
  kind,
  applicationId,
  targetId,
  label,
}: {
  kind: "contract" | "budget";
  applicationId: string;
  targetId: string;
  label: string;
}) {
  const { run, loading } = useAction();
  const [open, setOpen] = useState(false);
  const noun = kind === "contract" ? "contract" : "budget line";
  return (
    <>
      <Button variant="ghost" size="icon" aria-label={`Unlink ${label}`} title="Unlink" onClick={() => setOpen(true)}>
        <Unlink className="h-4 w-4" />
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Unlink this ${noun}?`}
        message={`${label} stays as it is; only its link to this application goes.`}
        confirmLabel="Unlink"
        loading={loading}
        onConfirm={() =>
          run(
            () =>
              kind === "contract"
                ? unlinkApplicationContractAction({ applicationId, contractId: targetId })
                : unlinkApplicationBudgetLineAction({ applicationId, budgetLineId: targetId }),
            { successMessage: `${noun[0]!.toUpperCase()}${noun.slice(1)} unlinked.`, onSuccess: () => setOpen(false) },
          )
        }
      />
    </>
  );
}
