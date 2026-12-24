"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { raiseTicketAction, logTicketAction } from "@/modules/tickets/actions";
import { useAction } from "@/shared/ui/use-action";
import { Button } from "@/shared/ui/button";
import { Combobox, type ComboboxOption } from "@/shared/ui/combobox";
import { Input, Label, FieldError, HelperText, Select, Textarea } from "@/shared/ui/input";
import {
  CHANNEL_LABELS,
  PRIORITY_LABELS,
  TICKET_PRIORITIES,
  type TicketChannelValue,
  type TicketPriorityValue,
} from "@/modules/tickets/labels";
import { PhotoInput, ticketFormData } from "./photo-input";

export interface TicketFormOptions {
  companies: { id: string; name: string }[];
  categories: { id: string; name: string; kind: "STANDARD" | "APPLICATIONS" | "OTHER" }[];
  locations: { id: string; name: string; companyId: string }[];
  applications: { id: string; name: string; companyIds: string[] | null }[];
  assets: { id: string; label: string }[];
  people: ComboboxOption[];
}

/**
 * New ticket form (Doc 26). Staff raise their own; IT uses the same form to
 * log a ticket for someone who phoned, walked in or emailed.
 */
export function TicketForm({
  mode,
  options,
  defaultCompanyId,
  selfPersonId,
  related,
}: {
  mode: "staff" | "it";
  options: TicketFormOptions;
  defaultCompanyId: string;
  selfPersonId: string;
  related?: { id: string; number: string; title: string; companyId: string; categoryId: string; applicationId: string | null; topic: string | null };
}) {
  const router = useRouter();
  const { run, loading, fieldErrors } = useAction();
  const [companyId, setCompanyId] = useState(related?.companyId ?? defaultCompanyId);
  const [categoryId, setCategoryId] = useState(related?.categoryId ?? "");
  const [applicationId, setApplicationId] = useState(related?.applicationId ?? "");
  const [typeApp, setTypeApp] = useState(!!related && !related.applicationId && !!related.topic);
  const [topic, setTopic] = useState(related?.topic ?? "");
  const [locationId, setLocationId] = useState("");
  const [assetId, setAssetId] = useState("");
  const [title, setTitle] = useState(related ? `REF: ${related.title}`.slice(0, 150) : "");
  const [description, setDescription] = useState("");
  const [forSomeoneElse, setForSomeoneElse] = useState(false);
  const [requestedForPersonId, setRequestedForPersonId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  // IT only
  const [requesterPersonId, setRequesterPersonId] = useState("");
  const [channel, setChannel] = useState<TicketChannelValue>("PHONE");
  const [priority, setPriority] = useState<TicketPriorityValue>("NORMAL");
  const [acknowledge, setAcknowledge] = useState(true);

  const category = options.categories.find((item) => item.id === categoryId);
  const applications = useMemo(
    () => options.applications.filter((item) => item.companyIds === null || item.companyIds.includes(companyId)),
    [options.applications, companyId],
  );
  const locations = options.locations.filter((item) => item.companyId === companyId);
  const otherPeople = options.people.filter((person) => person.value !== selfPersonId);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const payload: Record<string, unknown> = {
      companyId,
      categoryId,
      applicationId: category?.kind === "APPLICATIONS" && !typeApp ? applicationId || null : null,
      topic: category?.kind === "OTHER" || (category?.kind === "APPLICATIONS" && typeApp) ? topic : null,
      locationId: locationId || null,
      assetId: assetId || null,
      title,
      description,
      requestedForPersonId: forSomeoneElse ? requestedForPersonId || null : null,
      relatedTicketId: related?.id ?? null,
    };
    if (mode === "staff") payload.forSomeoneElse = forSomeoneElse;
    if (mode === "it") Object.assign(payload, { requesterPersonId, channel, priority, acknowledge });
    const data = ticketFormData(payload, files);
    await run(() => (mode === "it" ? logTicketAction(data) : raiseTicketAction(data)), {
      successMessage: "Ticket raised.",
      onSuccess: (result) => router.push(mode === "it" ? `/tickets/${result.id}` : `/me/tickets/${result.id}`),
    });
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {related ? (
        <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
          This new ticket will be linked to <span className="font-medium">{related.number}</span>: {related.title}
        </p>
      ) : null}

      {mode === "it" ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="requesterPersonId" required>
              Who is it from?
            </Label>
            <Combobox
              id="requesterPersonId"
              value={requesterPersonId}
              onChange={setRequesterPersonId}
              options={options.people}
              placeholder="Search people…"
              aria-invalid={!!fieldErrors.requesterPersonId}
            />
            <FieldError message={fieldErrors.requesterPersonId} />
          </div>
          <div>
            <Label htmlFor="channel" required>
              How did it come in?
            </Label>
            <Select id="channel" value={channel} onChange={(event) => setChannel(event.target.value as TicketChannelValue)}>
              {(["PHONE", "WALK_IN", "EMAIL"] as const).map((value) => (
                <option key={value} value={value}>
                  {CHANNEL_LABELS[value]}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="priority" required>
              Priority
            </Label>
            <Select id="priority" value={priority} onChange={(event) => setPriority(event.target.value as TicketPriorityValue)}>
              {TICKET_PRIORITIES.map((value) => (
                <option key={value} value={value}>
                  {PRIORITY_LABELS[value]}
                </option>
              ))}
            </Select>
          </div>
        </div>
      ) : null}

      <div>
        <Label htmlFor="companyId" required>
          Property
        </Label>
        <Select
          id="companyId"
          value={companyId}
          onChange={(event) => {
            setCompanyId(event.target.value);
            setLocationId("");
            setApplicationId("");
          }}
          aria-invalid={!!fieldErrors.companyId}
        >
          {options.companies.map((company) => (
            <option key={company.id} value={company.id}>
              {company.name}
            </option>
          ))}
        </Select>
        <HelperText>The ticket goes to IT at this property.</HelperText>
        <FieldError message={fieldErrors.companyId} />
      </div>

      <div>
        <Label htmlFor="categoryId" required>
          What is it about?
        </Label>
        <Select
          id="categoryId"
          value={categoryId}
          onChange={(event) => setCategoryId(event.target.value)}
          aria-invalid={!!fieldErrors.categoryId}
        >
          <option value="">Pick a category</option>
          {options.categories.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </Select>
        <FieldError message={fieldErrors.categoryId} />
      </div>

      {category?.kind === "APPLICATIONS" ? (
        <div>
          <Label htmlFor="applicationId" required>
            Application
          </Label>
          {typeApp ? (
            <Input
              id="applicationId"
              value={topic}
              maxLength={120}
              onChange={(event) => setTopic(event.target.value)}
              placeholder="Type the application's name"
              aria-invalid={!!fieldErrors.applicationId}
            />
          ) : (
            <Combobox
              id="applicationId"
              value={applicationId}
              onChange={setApplicationId}
              options={applications.map((item) => ({ value: item.id, label: item.name }))}
              placeholder="Search applications…"
              aria-invalid={!!fieldErrors.applicationId}
            />
          )}
          <button
            type="button"
            onClick={() => setTypeApp(!typeApp)}
            className="mt-1.5 rounded text-xs text-link underline decoration-link/40 underline-offset-4 hover:decoration-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {typeApp ? "Pick from the list instead" : "Not in the list? Type it"}
          </button>
          <FieldError message={fieldErrors.applicationId} />
        </div>
      ) : null}

      {category?.kind === "OTHER" ? (
        <div>
          <Label htmlFor="topic" required>
            Topic
          </Label>
          <Input
            id="topic"
            value={topic}
            maxLength={120}
            onChange={(event) => setTopic(event.target.value)}
            placeholder="For example: door access card"
            aria-invalid={!!fieldErrors.topic}
          />
          <FieldError message={fieldErrors.topic} />
        </div>
      ) : null}

      <div>
        <Label htmlFor="title" required>
          Title
        </Label>
        <Input
          id="title"
          value={title}
          maxLength={150}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="For example: printer at front desk is not printing"
          aria-invalid={!!fieldErrors.title}
        />
        <FieldError message={fieldErrors.title} />
      </div>

      <div>
        <Label htmlFor="description" required>
          What is happening?
        </Label>
        <Textarea
          id="description"
          rows={5}
          value={description}
          maxLength={5000}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="What did you try? Any error message?"
          aria-invalid={!!fieldErrors.description}
        />
        <FieldError message={fieldErrors.description} />
      </div>

      <div>
        <Label htmlFor="photos">Pictures</Label>
        <PhotoInput files={files} onChange={setFiles} />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="locationId">Location</Label>
          <Combobox
            id="locationId"
            value={locationId}
            onChange={setLocationId}
            options={locations.map((item) => ({ value: item.id, label: item.name }))}
            placeholder="Where is it?"
            emptyLabel="Not set"
            aria-invalid={!!fieldErrors.locationId}
          />
          <FieldError message={fieldErrors.locationId} />
        </div>
        {mode === "staff" && options.assets.length > 0 ? (
          <div>
            <Label htmlFor="assetId">Which device?</Label>
            <Select id="assetId" value={assetId} onChange={(event) => setAssetId(event.target.value)}>
              <option value="">Not sure, or not mine</option>
              {options.assets.map((asset) => (
                <option key={asset.id} value={asset.id}>
                  {asset.label}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>

      {/* IT already picks who the ticket is from, so only staff get this. */}
      {mode === "staff" ? (
      <div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={forSomeoneElse}
            onChange={(event) => setForSomeoneElse(event.target.checked)}
            className="h-4 w-4 rounded border-input"
          />
          It is for someone else
        </label>
        {forSomeoneElse ? (
          <div className="mt-2">
            <Combobox
              id="requestedForPersonId"
              value={requestedForPersonId}
              onChange={setRequestedForPersonId}
              options={otherPeople}
              placeholder="Search people…"
              aria-invalid={!!fieldErrors.requestedForPersonId}
            />
            <FieldError message={fieldErrors.requestedForPersonId} />
          </div>
        ) : null}
      </div>
      ) : null}

      {mode === "it" ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={acknowledge}
            onChange={(event) => setAcknowledge(event.target.checked)}
            className="h-4 w-4 rounded border-input"
          />
          Acknowledge it now and assign it to me
        </label>
      ) : null}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" loading={loading}>
          {mode === "it" ? "Log ticket" : "Send to IT"}
        </Button>
      </div>
    </form>
  );
}
