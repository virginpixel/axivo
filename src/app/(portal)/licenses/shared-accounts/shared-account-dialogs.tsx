"use client";

import { useState } from "react";
import { History, Lock, LockOpen, Pencil, Plus, Trash2, UserCheck } from "lucide-react";
import {
  closeSharedAccountAction,
  createSharedAccountAction,
  deleteSharedAccountAction,
  giveSharedAccountAction,
  reopenSharedAccountAction,
  updateSharedAccountAction,
} from "@/modules/licenses/actions";
import { useAction } from "@/shared/ui/use-action";
import { ActionMenu, ActionMenuItem } from "@/shared/ui/dropdown";
import { Button } from "@/shared/ui/button";
import { Combobox } from "@/shared/ui/combobox";
import { PersonPicker, type PersonOption } from "@/shared/ui/person-picker";
import { PersonMultiPicker } from "@/shared/ui/person-multi-picker";
import { Input, Select, Label, FieldError, HelperText } from "@/shared/ui/input";
import { ConfirmDialog, Dialog, DialogContent } from "@/shared/ui/dialog";
import { SharedEmailWarning, useSharedEmailWarning } from "@/shared/ui/shared-email-warning";
import { cn, todayForInput } from "@/shared/utils";
import { listNames, NO_CHECKS, ResetChecks, resetConfirmed, Tick, type Checks } from "./account-checks";

export interface SharedAccountRecord {
  id: string;
  companyId: string;
  departmentId: string | null;
  name: string;
  email: string;
  isActive: boolean;
  /** Everyone on it now. */
  users: { id: string; name: string }[];
  /** YYYY-MM-DD while it is on hold. */
  heldSince: string | null;
  heldPositionId: string | null;
  licenses: string[];
  history: AccountHistory;
}

export interface AccountHistory {
  users: { id: string; name: string; from: string; until: string | null }[];
  events: { id: string; at: string; action: string; by: string }[];
}

export interface AccountOptions {
  companies: { id: string; name: string }[];
  departments: { id: string; name: string; companyId: string }[];
  positions: { id: string; name: string; companyId: string }[];
  people: GivePerson[];
}

export type GivePerson = PersonOption & { email: string };

/** Add or change a shared account (SDS Doc 10 Ch4). */
function AccountForm({ options, account, onClose }: { options: AccountOptions; account?: SharedAccountRecord; onClose: () => void }) {
  const { run, loading, fieldErrors } = useAction();
  const [form, setForm] = useState({
    companyId: account?.companyId ?? options.companies[0]?.id ?? "",
    departmentId: account?.departmentId ?? "",
    name: account?.name ?? "",
    email: account?.email ?? "",
    onHold: !!account?.heldSince,
    heldSince: account?.heldSince ?? todayForInput(),
    heldPositionId: account?.heldPositionId ?? "",
  });
  const [userIds, setUserIds] = useState(account?.users.map((user) => user.id) ?? []);
  const [checks, setChecks] = useState<Checks>(NO_CHECKS);
  const shared = useSharedEmailWarning(fieldErrors.sharedEmail, `${form.email} ${form.onHold} ${userIds.join()}`);

  // Those on it now stay pickable even when they left or are from a property
  // this user does not cover.
  const people = [
    ...(account?.users ?? []).filter((user) => !options.people.some((person) => person.id === user.id)),
    ...options.people,
  ];
  const nextIds = form.onHold ? [] : userIds;
  const removed = (account?.users ?? []).filter((user) => !nextIds.includes(user.id));
  const remaining = nextIds.map((id) => people.find((person) => person.id === id)?.name ?? "the new person");
  const confirmed = removed.length === 0 || (form.onHold ? checks.signInBlocked : resetConfirmed(checks, remaining.length));
  const inCompany = (rows: { id: string; name: string; companyId: string }[]) =>
    rows.filter((row) => row.companyId === form.companyId).map((row) => ({ value: row.id, label: row.name }));

  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="sa-name" required>Name</Label>
          <Input id="sa-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <FieldError message={fieldErrors.name} />
        </div>
        <div>
          <Label htmlFor="sa-email" required>Email</Label>
          <Input id="sa-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <FieldError message={fieldErrors.email} />
        </div>
        <div>
          <Label htmlFor="sa-company" required>Company</Label>
          <Combobox
            id="sa-company"
            value={form.companyId}
            placeholder="Select company"
            options={options.companies.map((company) => ({ value: company.id, label: company.name }))}
            onChange={(companyId) =>
              setForm((f) => (companyId === f.companyId ? f : { ...f, companyId, departmentId: "", heldPositionId: "" }))
            }
          />
          <FieldError message={fieldErrors.companyId} />
        </div>
        <div>
          <Label htmlFor="sa-department">Department</Label>
          <Combobox
            id="sa-department"
            value={form.departmentId}
            placeholder="No department"
            emptyLabel="No department"
            options={inCompany(options.departments)}
            onChange={(departmentId) => setForm((f) => ({ ...f, departmentId }))}
          />
          <FieldError message={fieldErrors.departmentId} />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="sa-status" required>Status</Label>
          <Select
            id="sa-status"
            value={form.onHold ? "hold" : "use"}
            onChange={(e) => {
              setForm({ ...form, onHold: e.target.value === "hold" });
              setChecks(NO_CHECKS);
            }}
          >
            <option value="use">In use</option>
            <option value="hold">On hold for a replacement</option>
          </Select>
          {form.onHold ? <HelperText>Sign-in is blocked and nobody uses it. It keeps its licenses.</HelperText> : null}
        </div>
        {form.onHold ? (
          <>
            <div>
              <Label htmlFor="sa-held" required>On hold since</Label>
              <Input
                id="sa-held"
                type="date"
                max={todayForInput()}
                value={form.heldSince}
                onChange={(e) => setForm({ ...form, heldSince: e.target.value })}
              />
              <FieldError message={fieldErrors.heldSince} />
            </div>
            <div>
              <Label htmlFor="sa-position">Position</Label>
              <Combobox
                id="sa-position"
                value={form.heldPositionId}
                placeholder="No position"
                emptyLabel="No position"
                options={inCompany(options.positions)}
                onChange={(heldPositionId) => setForm((f) => ({ ...f, heldPositionId }))}
              />
              <FieldError message={fieldErrors.heldPositionId} />
              <HelperText>A new person in this position gets a reminder about it.</HelperText>
            </div>
          </>
        ) : (
          <div className="sm:col-span-2">
            <Label htmlFor="sa-users">Used by</Label>
            <PersonMultiPicker
              id="sa-users"
              values={userIds}
              people={people}
              companyId={form.companyId}
              placeholder="Add people who use it"
              onChange={setUserIds}
            />
            <FieldError message={fieldErrors.userIds} />
            <HelperText>Everyone who has the password. When one of them leaves, their clearance asks you to reset it.</HelperText>
          </div>
        )}
        {removed.length > 0 ? (
          <div className="rounded-md border border-warning/40 bg-warning/5 p-3 sm:col-span-2">
            <p className="mb-2 text-sm font-medium">
              {listNames(removed.map((user) => user.name))} {removed.length === 1 ? "comes" : "come"} off this account
            </p>
            {form.onHold ? (
              <Tick checked={checks.signInBlocked} onChange={(signInBlocked) => setChecks({ ...NO_CHECKS, signInBlocked })}>
                Sign-in is blocked
              </Tick>
            ) : (
              <ResetChecks value={checks} onChange={setChecks} remaining={remaining} allowMistake />
            )}
            <FieldError message={fieldErrors.checks} />
          </div>
        ) : null}
      </div>
      <SharedEmailWarning message={shared.message} className="mt-4" />
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button
          loading={loading}
          disabled={!confirmed}
          onClick={() => {
            const payload = {
              companyId: form.companyId,
              departmentId: form.departmentId || null,
              name: form.name,
              email: form.email,
              onHold: form.onHold,
              userIds: nextIds,
              ...(form.onHold ? { heldSince: form.heldSince, heldPositionId: form.heldPositionId || null } : {}),
              ...(removed.length > 0 ? { checks } : {}),
              sharedEmailOk: shared.confirmed,
            };
            shared.submitted();
            run(() => (account ? updateSharedAccountAction(account.id, payload) : createSharedAccountAction(payload)), {
              successMessage: account ? "Shared account updated." : "Shared account added.",
              onSuccess: onClose,
            });
          }}
        >
          {shared.message ? "Save anyway" : account ? "Save changes" : "Add shared account"}
        </Button>
      </div>
    </>
  );
}

export function NewSharedAccountButton({ options }: { options: AccountOptions }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" /> New shared account
      </Button>
      {/* The form is built when it opens, so it always starts empty. */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="New shared account" wide>
          <AccountForm options={options} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

export interface GivenAccount {
  id: string;
  name: string;
  email: string;
  companyId: string;
  departmentId: string | null;
  licenses: string[];
}

/** Give an account on hold to one person as their own, or to several to share (SDS Doc 10 Ch4). */
export function GiveAccountButton({
  account,
  people,
  personId: presetId,
  canChangeEmail,
  canShare,
}: {
  account: GivenAccount;
  people: GivePerson[];
  /** Set on a person's own page: they are the one it goes to. */
  personId?: string;
  canChangeEmail: boolean;
  /** Putting it back in use for several people changes the account itself. */
  canShare: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        title="Give it to a replacement"
        aria-label={presetId ? undefined : `Give ${account.name} to a replacement`}
        onClick={() => setOpen(true)}
      >
        <UserCheck className="h-4 w-4" /> {presetId ? "Give to them" : <span className="hidden xl:inline">Give to…</span>}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={`Give ${account.name} to a replacement`}>
          <GiveForm account={account} people={people} presetId={presetId} canChangeEmail={canChangeEmail} canShare={canShare} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function GiveForm({
  account,
  people,
  presetId,
  canChangeEmail,
  canShare,
  onClose,
}: {
  account: GivenAccount;
  people: GivePerson[];
  presetId?: string;
  canChangeEmail: boolean;
  canShare: boolean;
  onClose: () => void;
}) {
  const { run, loading, fieldErrors } = useAction();
  const emailOf = (id: string) => people.find((person) => person.id === id)?.email ?? "";
  // Nothing is chosen for them: a mailbox others read must not become a
  // primary email because somebody clicked through.
  const [use, setUse] = useState<"own" | "shared" | null>(canShare ? null : "own");
  const [personId, setPersonId] = useState(presetId ?? "");
  const [ownEmail, setOwnEmail] = useState(emailOf(presetId ?? ""));
  const [team, setTeam] = useState({ name: account.name, email: account.email, userIds: presetId ? [presetId] : [] });
  const shared = useSharedEmailWarning(
    fieldErrors.sharedEmail,
    use === "own" ? `${personId} ${ownEmail}` : `${team.email} ${team.userIds.join()}`,
  );
  const ready = use === "own" ? !!personId && !!ownEmail : use === "shared" && !!team.name && !!team.email && team.userIds.length > 0;

  function submit() {
    shared.submitted();
    if (use === "own") {
      run(() => giveSharedAccountAction(account.id, { personId, email: ownEmail, sharedEmailOk: shared.confirmed }), {
        successMessage: `${account.name} given to them.`,
        onSuccess: onClose,
      });
    } else {
      run(
        () =>
          updateSharedAccountAction(account.id, {
            companyId: account.companyId,
            departmentId: account.departmentId,
            ...team,
            onHold: false,
            sharedEmailOk: shared.confirmed,
          }),
        { successMessage: `${team.name} is in use again.`, onSuccess: onClose },
      );
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {account.email}
        {account.licenses.length > 0 ? `, with ${listNames(account.licenses)}. The same license stays in use.` : ". It holds no license."}
      </p>
      {canShare ? (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-medium">Who will read this mailbox?</legend>
          {(
            [
              ["own", "Only one person", "It becomes their own. Their primary email changes and the license moves to them."],
              ["shared", "It is shared, or an extra mailbox", "It stays under Shared accounts with its license. Nobody's primary email changes."],
            ] as const
          ).map(([value, label, hint]) => (
            <label
              key={value}
              className={cn(
                "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm",
                use === value ? "border-primary bg-primary/5" : "hover:bg-accent/50",
              )}
            >
              <input type="radio" name="give-use" className="mt-0.5 h-4 w-4 shrink-0" checked={use === value} onChange={() => setUse(value)} />
              <span>
                <span className="font-medium">{label}</span>
                <span className="block text-muted-foreground">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {use === "own" ? (
        <>
          <div>
            <Label htmlFor="give-person" required>Person</Label>
            {presetId ? (
              <Input id="give-person" value={people.find((person) => person.id === presetId)?.name ?? ""} readOnly />
            ) : (
              <PersonPicker
                id="give-person"
                value={personId}
                people={people}
                companyId={account.companyId}
                onChange={(id) => {
                  setPersonId(id);
                  setOwnEmail(emailOf(id));
                }}
              />
            )}
            <FieldError message={fieldErrors.personId} />
          </div>
          <div>
            <Label htmlFor="give-email" required>Email after renaming</Label>
            <Input
              id="give-email"
              type="email"
              value={ownEmail}
              disabled={!canChangeEmail}
              onChange={(event) => setOwnEmail(event.target.value)}
            />
            <FieldError message={fieldErrors.email} />
            <HelperText>
              This becomes their primary email, which gets their credentials, sign-in codes and approval links. Rename the
              mailbox in its own system too.
            </HelperText>
          </div>
        </>
      ) : null}
      {use === "shared" ? (
        <>
          <div>
            <Label htmlFor="give-users" required>Used by</Label>
            <PersonMultiPicker
              id="give-users"
              values={team.userIds}
              people={people}
              companyId={account.companyId}
              placeholder="Add people who use it"
              onChange={(userIds) => setTeam((current) => ({ ...current, userIds }))}
            />
            <FieldError message={fieldErrors.userIds} />
          </div>
          <div>
            <Label htmlFor="give-name" required>Name</Label>
            <Input id="give-name" value={team.name} onChange={(event) => setTeam({ ...team, name: event.target.value })} />
            <FieldError message={fieldErrors.name} />
          </div>
          <div>
            <Label htmlFor="give-shared-email" required>Email</Label>
            <Input
              id="give-shared-email"
              type="email"
              value={team.email}
              onChange={(event) => setTeam({ ...team, email: event.target.value })}
            />
            <FieldError message={fieldErrors.email} />
            <HelperText>Change it here if you rename the mailbox.</HelperText>
          </div>
        </>
      ) : null}
      <SharedEmailWarning message={shared.message} />
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button loading={loading} disabled={!ready} onClick={submit}>
          {shared.message ? "Save anyway" : "Give account"}
        </Button>
      </div>
    </div>
  );
}

/** Edit, history, close, reopen and delete, for one row of the list. */
export function SharedAccountMenu({
  account,
  options,
  canManage,
  canClose,
}: {
  account: SharedAccountRecord;
  options: AccountOptions;
  canManage: boolean;
  /** Closing frees its licenses, which needs that right as well. */
  canClose: boolean;
}) {
  const { run, loading } = useAction();
  const [dialog, setDialog] = useState<"edit" | "history" | "close" | "delete" | null>(null);
  const [blocked, setBlocked] = useState(false);
  const close = () => setDialog(null);
  const isOpen = (name: typeof dialog) => ({ open: dialog === name, onOpenChange: (next: boolean) => (next ? undefined : close()) });

  return (
    <>
      <ActionMenu label={`Actions for ${account.name}`}>
        {canManage && account.isActive ? (
          <ActionMenuItem icon={<Pencil className="h-4 w-4" />} onClick={() => setDialog("edit")}>Edit</ActionMenuItem>
        ) : null}
        <ActionMenuItem icon={<History className="h-4 w-4" />} onClick={() => setDialog("history")}>History</ActionMenuItem>
        {canClose && account.isActive ? (
          <ActionMenuItem
            icon={<Lock className="h-4 w-4" />}
            onClick={() => {
              setBlocked(false);
              setDialog("close");
            }}
          >
            Close account
          </ActionMenuItem>
        ) : null}
        {canManage && !account.isActive ? (
          <ActionMenuItem
            icon={<LockOpen className="h-4 w-4" />}
            onClick={() => run(() => reopenSharedAccountAction(account.id), { successMessage: "Shared account reopened." })}
          >
            Reopen
          </ActionMenuItem>
        ) : null}
        {canManage && account.licenses.length === 0 ? (
          <ActionMenuItem icon={<Trash2 className="h-4 w-4" />} tone="destructive" onClick={() => setDialog("delete")}>Delete</ActionMenuItem>
        ) : null}
      </ActionMenu>

      <Dialog {...isOpen("edit")}>
        <DialogContent title="Edit shared account" wide>
          <AccountForm options={options} account={account} onClose={close} />
        </DialogContent>
      </Dialog>

      <Dialog {...isOpen("history")}>
        <DialogContent title={`History: ${account.name}`} wide>
          <AccountHistoryView history={account.history} />
        </DialogContent>
      </Dialog>

      <Dialog {...isOpen("close")}>
        <DialogContent title={`Close ${account.name}?`}>
          <ul className="mb-3 list-disc space-y-1 pl-5 text-sm">
            <li>
              {account.licenses.length > 0
                ? `Frees ${listNames(account.licenses)} for someone else.`
                : "It holds no license, so nothing is freed."}
            </li>
            {account.users.length > 0 ? <li>Takes {listNames(account.users.map((user) => user.name))} off it.</li> : null}
            <li>Its history is kept, and you can reopen it.</li>
          </ul>
          <Tick checked={blocked} onChange={setBlocked}>Sign-in is blocked</Tick>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={close}>Cancel</Button>
            <Button
              variant="destructive"
              loading={loading}
              disabled={!blocked}
              onClick={() =>
                run(() => closeSharedAccountAction(account.id, { checks: { signInBlocked: true } }), {
                  successMessage: "Shared account closed.",
                  onSuccess: close,
                })
              }
            >
              Close account
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        {...isOpen("delete")}
        title={`Delete ${account.name}?`}
        message="Use this for one added by mistake. To stop using an account but keep its history in the list, close it instead."
        confirmLabel="Delete"
        loading={loading}
        onConfirm={() =>
          run(() => deleteSharedAccountAction(account.id), { successMessage: "Shared account deleted.", onSuccess: close })
        }
      />
    </>
  );
}

function AccountHistoryView({ history }: { history: AccountHistory }) {
  return (
    <div className="max-h-[60vh] space-y-5 overflow-y-auto text-sm">
      <div>
        <h3 className="mb-1.5 label-caps text-muted-foreground">Used by</h3>
        {history.users.length === 0 ? (
          <p className="text-muted-foreground">Nobody has been listed on it.</p>
        ) : (
          <ul className="divide-y">
            {history.users.map((user) => (
              <li key={user.id} className="flex flex-wrap justify-between gap-x-4 py-1.5">
                <span className="font-medium">{user.name}</span>
                <span className="text-muted-foreground">{user.from} to {user.until ?? "now"}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h3 className="mb-1.5 label-caps text-muted-foreground">What happened</h3>
        <ul className="divide-y">
          {history.events.map((event) => (
            <li key={event.id} className="py-1.5">
              <p>{event.action}</p>
              <p className="text-xs text-muted-foreground">{event.at} · {event.by}</p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
