import { NextResponse } from "next/server";
import { db } from "@/shared/db";
import { storage } from "@/shared/storage/storage";

/**
 * A company's logo. Open to everyone, like the brand logo: it heads the emails
 * sent about that company, and a mail program loads it without signing in.
 * Nothing but the picture is given out, and only to who knows the company's id.
 */
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "No logo." }, { status: 404 });
  const company = await db.company.findFirst({ where: { id, deletedAt: null }, select: { logoPath: true } });
  if (!company?.logoPath) return NextResponse.json({ error: "No logo." }, { status: 404 });
  try {
    const content = await storage.read(company.logoPath);
    return new Response(new Uint8Array(content), {
      headers: {
        "Content-Type": company.logoPath.endsWith(".png") ? "image/png" : "image/jpeg",
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "Logo not available." }, { status: 404 });
  }
}
