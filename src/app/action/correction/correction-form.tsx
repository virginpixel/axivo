"use client";

import { unexpectedErrorMessage } from "@/shared/ui/use-action";
import { focusFirstError } from "@/shared/ui/field-error";
import { useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { submitCorrectionAction } from "@/modules/requests/actions";
import { Button } from "@/shared/ui/button";
import { Input, Textarea, Select, Label, FieldError } from "@/shared/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { useToast } from "@/shared/ui/toast";

interface CorrectionField {
  fieldKey: string;
  label: string;
  fieldType: string;
  isRequired: boolean;
  options: string[];
}

export interface CorrectionParticipant {
  requesterName: string;
  requesterEmail: string;
  requesterEmployeeId: string;
  requesterDepartment: string;
  requesterPosition: string;
  requestedForName: string;
  requestedForEmail: string;
  requestedForEmployeeId: string;
  requestedForDepartment: string;
  requestedForPosition: string;
}

export function CorrectionForm({
  token,
  itemDescription,
  fields,
  currentValues,
  itemFields,
  currentItemValues,
  itemLabel,
  participant: initialParticipant,
  showRequestedFor,
  followHref,
  requesterDepartments,
  requestedForDepartments,
}: {
  token: string;
  itemDescription: string | null;
  fields: CorrectionField[];
  currentValues: Record<string, string | string[]>;
  /** Request fields belonging to the application or asset category asked for. */
  itemFields: CorrectionField[];
  currentItemValues: Record<string, string | string[]>;
  itemLabel: string;
  /** Current requester / requested-for details, editable to fix typos. */
  participant: CorrectionParticipant;
  /** Self-service forms have no separate "requested for". */
  showRequestedFor: boolean;
  /** Their list of requests, when they are signed in. */
  followHref: string | null;
  requesterDepartments: string[];
  /** Null for a third party, who has no department here. */
  requestedForDepartments: string[] | null;
}) {
  const { toast } = useToast();
  const [values, setValues] = useState<Record<string, string | string[]>>(currentValues);
  const [itemValues, setItemValues] = useState<Record<string, string | string[]>>(currentItemValues);
  const [participant, setParticipant] = useState<CorrectionParticipant>(initialParticipant);
  const [description, setDescription] = useState(itemDescription ?? "");
  const [comments, setComments] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  const setField = (key: keyof CorrectionParticipant) => (value: string) =>
    setParticipant((current) => ({ ...current, [key]: value }));

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    try {
      // Self-service: requested-for mirrors the requester (no separate section).
      const participantPayload = showRequestedFor
        ? participant
        : {
            ...participant,
            requestedForName: participant.requesterName,
            requestedForEmail: participant.requesterEmail,
            requestedForEmployeeId: participant.requesterEmployeeId,
            requestedForDepartment: participant.requesterDepartment,
            requestedForPosition: participant.requesterPosition,
          };
      const result = await submitCorrectionAction(token, {
        fieldValues: values,
        itemFieldValues: itemValues,
        itemDescription: description || undefined,
        comments: comments || undefined,
        participant: {
          requesterName: participantPayload.requesterName,
          requesterEmail: participantPayload.requesterEmail,
          requesterEmployeeId: participantPayload.requesterEmployeeId || undefined,
          requesterDepartment: participantPayload.requesterDepartment || undefined,
          requesterPosition: participantPayload.requesterPosition || undefined,
          requestedForName: participantPayload.requestedForName,
          requestedForEmail: participantPayload.requestedForEmail,
          requestedForEmployeeId: participantPayload.requestedForEmployeeId || undefined,
          requestedForDepartment: participantPayload.requestedForDepartment || undefined,
          requestedForPosition: participantPayload.requestedForPosition || undefined,
        },
      });
      if (result.ok) {
        setDone(true);
      } else {
        setErrors(result.fieldErrors ?? {});
        toast("error", result.error);
        if (result.fieldErrors) setTimeout(() => focusFirstError(), 60);
      }
    } catch {
      toast("error", unexpectedErrorMessage());
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-success" aria-hidden />
          <h2 className="mt-3 text-lg font-semibold">Correction submitted</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            The corrected item has been returned to the approval workflow. You will receive further
            updates by email.
          </p>
          {followHref ? (
            <p className="mt-5">
              <Link
                href={followHref}
                className="inline-flex h-9 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                My requests
              </Link>
            </p>
          ) : null}
        </CardContent>
      </Card>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{showRequestedFor ? "Requester" : "Your details"}</CardTitle>
          <CardDescription>Correct any details that were entered wrong, such as a misspelled name.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <ParticipantInputs prefix="requester" departments={requesterDepartments} participant={participant} setField={setField} errors={errors} />
        </CardContent>
      </Card>

      {showRequestedFor ? (
        <Card>
          <CardHeader>
            <CardTitle>Requested for</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <ParticipantInputs prefix="requestedFor" departments={requestedForDepartments} participant={participant} setField={setField} errors={errors} />
          </CardContent>
        </Card>
      ) : null}

      {fields.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Request details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FieldGroup fields={fields} values={values} onChange={setValues} errors={errors} />
          </CardContent>
        </Card>
      ) : null}

      {itemFields.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{itemLabel}</CardTitle>
            <CardDescription>
              What was asked for. If the approver objected to one of these, change it here.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FieldGroup
              fields={itemFields}
              values={itemValues}
              onChange={setItemValues}
              errors={errors}
              errorPrefix="item_"
              idPrefix="item-field-"
            />
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Item details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label htmlFor="item-description">Item notes</Label>
            <Textarea
              id="item-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="correction-comments">Message to the approver (optional)</Label>
            <Textarea
              id="correction-comments"
              value={comments}
              onChange={(event) => setComments(event.target.value)}
              placeholder="Describe what you corrected"
            />
          </div>
        </CardContent>
      </Card>

      <Button type="submit" size="lg" className="w-full" loading={loading}>
        Resubmit corrected item
      </Button>
    </form>
  );
}

/** The five editable text fields for one participant (requester / requested-for). */
function ParticipantInputs({
  prefix,
  departments,
  participant,
  setField,
  errors,
}: {
  prefix: "requester" | "requestedFor";
  departments: string[] | null;
  participant: CorrectionParticipant;
  setField: (key: keyof CorrectionParticipant) => (value: string) => void;
  errors: Record<string, string>;
}) {
  const key = (suffix: string) => `${prefix}${suffix}` as keyof CorrectionParticipant;
  const department = participant[key("Department")];
  // One that has since been renamed or closed stays until another is picked.
  const [initial] = useState(department);
  const options = initial && departments && !departments.includes(initial) ? [initial, ...departments] : departments;
  return (
    <>
      <div>
        <Label htmlFor={`${prefix}-name`} required>Full name</Label>
        <Input
          id={`${prefix}-name`}
          value={participant[key("Name")]}
          onChange={(event) => setField(key("Name"))(event.target.value)}
        />
        <FieldError message={errors[`${prefix}Name`]} />
      </div>
      <div>
        <Label htmlFor={`${prefix}-email`} required>Primary email</Label>
        <Input
          id={`${prefix}-email`}
          type="email"
          value={participant[key("Email")]}
          onChange={(event) => setField(key("Email"))(event.target.value)}
        />
        <FieldError message={errors[`${prefix}Email`]} />
      </div>
      <div>
        <Label htmlFor={`${prefix}-employee`}>Employee ID</Label>
        <Input
          id={`${prefix}-employee`}
          value={participant[key("EmployeeId")]}
          onChange={(event) => setField(key("EmployeeId"))(event.target.value)}
        />
        <FieldError message={errors[`${prefix}EmployeeId`]} />
      </div>
      {options ? (
        <div>
          <Label htmlFor={`${prefix}-department`}>Department</Label>
          <Select
            id={`${prefix}-department`}
            value={department}
            onChange={(event) => setField(key("Department"))(event.target.value)}
          >
            {department ? null : <option value="">Select…</option>}
            {options.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
          <FieldError message={errors[`${prefix}Department`]} />
        </div>
      ) : null}
      <div>
        <Label htmlFor={`${prefix}-position`}>Position</Label>
        <Input
          id={`${prefix}-position`}
          value={participant[key("Position")]}
          onChange={(event) => setField(key("Position"))(event.target.value)}
        />
      </div>
    </>
  );
}

/**
 * One editable group of dynamic fields. Both the form's own questions and the
 * requested item's request fields render through here, so the two can never
 * drift apart in behaviour or appearance.
 */
function FieldGroup({
  fields,
  values,
  onChange,
  errors,
  errorPrefix = "",
  idPrefix = "field-",
}: {
  fields: CorrectionField[];
  values: Record<string, string | string[]>;
  onChange: React.Dispatch<React.SetStateAction<Record<string, string | string[]>>>;
  errors: Record<string, string>;
  errorPrefix?: string;
  idPrefix?: string;
}) {
  return (
    <>
      {fields
        // A file cannot be re-attached through a one-time correction link.
        .filter((field) => field.fieldType !== "FILE_UPLOAD")
        .map((field) => {
          const id = `${idPrefix}${field.fieldKey}`;
          const value = values[field.fieldKey];
          const set = (next: string) => onChange((current) => ({ ...current, [field.fieldKey]: next }));
          const isMulti = field.fieldType === "MULTI_SELECT" || field.fieldType === "CHECKBOX";
          return (
            <div
              key={field.fieldKey}
              className={
                field.fieldType === "PARAGRAPH" || isMulti ? "sm:col-span-2" : undefined
              }
            >
              <Label id={`${id}-label`} htmlFor={isMulti ? undefined : id} required={field.isRequired}>
                {field.label}
              </Label>
              {field.fieldType === "PARAGRAPH" ? (
                <Textarea id={id} value={(value as string) ?? ""} onChange={(e) => set(e.target.value)} />
              ) : isMulti ? (
                // Multi-value answers (several outlets, several cost centres)
                // need every option visible, not a single-choice dropdown.
                <div role="group" aria-labelledby={`${id}-label`} className="mt-1 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {field.options.map((option) => {
                    const selected = Array.isArray(value) ? value : [];
                    return (
                      <label key={option} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-input"
                          checked={selected.includes(option)}
                          onChange={(event) =>
                            onChange((current) => {
                              const list = Array.isArray(current[field.fieldKey])
                                ? (current[field.fieldKey] as string[])
                                : [];
                              return {
                                ...current,
                                [field.fieldKey]: event.target.checked
                                  ? [...list, option]
                                  : list.filter((entry) => entry !== option),
                              };
                            })
                          }
                        />
                        {option}
                      </label>
                    );
                  })}
                </div>
              ) : field.fieldType === "DROPDOWN" || field.fieldType === "RADIO" ? (
                <Select id={id} value={(value as string) ?? ""} onChange={(e) => set(e.target.value)}>
                  <option value="">Select…</option>
                  {field.options.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </Select>
              ) : field.fieldType === "YES_NO" ? (
                <Select id={id} value={String(value ?? "")} onChange={(e) => set(e.target.value)}>
                  <option value="">Select…</option>
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </Select>
              ) : (
                <Input
                  id={id}
                  type={field.fieldType === "NUMBER" ? "number" : field.fieldType === "DATE" ? "date" : "text"}
                  value={Array.isArray(value) ? value.join(", ") : ((value as string) ?? "")}
                  onChange={(e) => set(e.target.value)}
                />
              )}
              <FieldError message={errors[`${errorPrefix}${field.fieldKey}`]} />
            </div>
          );
        })}
    </>
  );
}
