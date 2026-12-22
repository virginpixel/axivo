import { NextResponse } from "next/server";
import { getCurrentUser } from "@/shared/auth/session";
import { db } from "@/shared/db";
import { storage } from "@/shared/storage/storage";

/**
 * A company's logo. Everyone signed in may see it: the request forms list
 * every company, whichever one the person works for.
 */
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "No logo." }, { status: 404 });
  const company = await db.company.findFirst({ where: { id, deletedAt: null }, select: { logoPath: true } });
  if (!company?.logoPath) return NextResponse.json({ error: "No logo." }, { status: 404 });
  try {
    const content = await storage.read(company.logoPath);
    return new Response(new Uint8Array(content), {
      headers: {
        "Content-Type": company.logoPath.endsWith(".png") ? "image/png" : "image/jpeg",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return NextResponse.json({ error: "Logo not available." }, { status: 404 });
  }
}
