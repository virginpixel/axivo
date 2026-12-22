import { NextResponse } from "next/server";
import { getCurrentUser } from "@/shared/auth/session";
import { db } from "@/shared/db";
import { storage } from "@/shared/storage/storage";
import { pictureResponse } from "@/shared/images";

/** Authorized asset-model image (session-gated internal route). */
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  const model = await db.assetModel.findFirst({ where: { id, deletedAt: null }, select: { imagePath: true } });
  if (!model?.imagePath) return NextResponse.json({ error: "No image." }, { status: 404 });
  try {
    const content = await storage.read(model.imagePath);
    return pictureResponse(content, model.imagePath, "private, max-age=300");
  } catch {
    return NextResponse.json({ error: "Image not available." }, { status: 404 });
  }
}
