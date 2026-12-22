import { NextResponse } from "next/server";
import { emitProwiderEvent } from "@/lib/events";
import { prisma } from "@/lib/prisma";
import { verifyTestToolsSecret } from "@/lib/security";
import { toggleProviderSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = verifyTestToolsSecret(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = toggleProviderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { id } = await context.params;
  try {
    const updated = await prisma.provider.update({
      where: { id },
      data: { isActive: parsed.data.isActive },
    });

    emitProwiderEvent("provider_updated", {
      providerId: updated.id,
      providerName: updated.name,
      isActive: updated.isActive,
    });

    return NextResponse.json({
      id: updated.id,
      name: updated.name,
      isActive: updated.isActive,
      leadsReceivedThisMonth: updated.leadsReceivedThisMonth,
      monthlyQuota: updated.monthlyQuota,
    });
  } catch (error) {
    console.error("[PATCH /api/test-tools/providers/[id]] Error:", error);
    return NextResponse.json({ error: "Provider not found or update failed." }, { status: 404 });
  }
}
