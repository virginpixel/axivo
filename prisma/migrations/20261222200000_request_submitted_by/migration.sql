-- The account a request was sent from, so staff can follow what they sent
-- even when the form named somebody else as the requester.
ALTER TABLE "requests" ADD COLUMN "submitted_by" UUID;

UPDATE "requests" r
SET "submitted_by" = a."actor_user_id"
FROM "audit_events" a
WHERE a."target_id" = r."id"
  AND a."event_type" = 'request.submitted'
  AND a."actor_user_id" IS NOT NULL;

CREATE INDEX "requests_submitted_by_idx" ON "requests"("submitted_by");
CREATE INDEX "requests_requester_person_id_idx" ON "requests"("requester_person_id");
CREATE INDEX "requests_requested_for_person_id_idx" ON "requests"("requested_for_person_id");
