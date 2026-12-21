import { NextResponse } from "next/server";
import { getCurrentUser } from "@/shared/auth/session";
import { storage } from "@/shared/storage/storage";
import { getAttachmentForUser } from "@/modules/tickets/service";

/**
 * A ticket picture (Doc 26). IT sees pictures for the properties they cover; the
 * requester sees their own ticket's pictures, never ones added with an
 * internal note.
 */
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const attachment = await getAttachmentForUser(user, id);
  if (!attachment) return NextResponse.json({ error: "Not found." }, { status: 404 });
  try {
    const content = await storage.read(attachment.storageKey);
    return new Response(new Uint8Array(content), {
      headers: {
        "Content-Type": attachment.mimeType,
        "Content-Disposition": `inline; filename="${attachment.fileName.replace(/[^\w.\- ]/g, "_")}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return NextResponse.json({ error: "Picture not available." }, { status: 404 });
  }
}
