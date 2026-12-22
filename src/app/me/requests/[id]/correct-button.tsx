"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { openMyCorrectionAction } from "@/modules/requests/actions";
import { Button } from "@/shared/ui/button";
import { useToast } from "@/shared/ui/toast";

/** Opens the correction page for an item an approver sent back. */
export function CorrectButton({ requestItemId }: { requestItemId: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);

  async function open() {
    setLoading(true);
    try {
      const result = await openMyCorrectionAction(requestItemId);
      if (result.ok) {
        router.push(result.data.href);
        return;
      }
      toast("error", result.error);
    } catch {
      toast("error", "The correction page could not be opened. Please try again.");
    }
    setLoading(false);
  }

  return (
    <Button type="button" onClick={open} loading={loading}>
      Correct and send again
    </Button>
  );
}
