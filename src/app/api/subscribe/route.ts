import crypto from "node:crypto";
import { PaymentStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyTestToolsSecret } from "@/lib/security";
import { subscribeSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const auth = verifyTestToolsSecret(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsed = subscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { providerId, amount } = parsed.data;

  try {
    const provider = await prisma.provider.findUnique({ where: { id: providerId } });
    if (!provider) {
      return NextResponse.json({ error: "Provider not found." }, { status: 404 });
    }

    const externalPaymentId = `pay_${crypto.randomBytes(10).toString("hex")}`;

    // IMPORTANT: Must NOT activate subscription or reset quota here.
    // Only the signed payment webhook resets quota upon verified SUCCEEDED status.
    const payment = await prisma.subscriptionPayment.create({
      data: {
        providerId: provider.id,
        amount,
        status: PaymentStatus.PENDING,
        externalPaymentId,
      },
    });

    return NextResponse.json(
      {
        paymentId: payment.id,
        externalPaymentId: payment.externalPaymentId,
        providerId: provider.id,
        providerName: provider.name,
        amount: Number(payment.amount),
        status: payment.status,
        note: "Payment initialized as PENDING. Provider quota will only reset after a verified SUCCEEDED webhook.",
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("[POST /api/subscribe] Error:", error);
    return NextResponse.json(
      { error: "Failed to initiate subscription payment." },
      { status: 500 }
    );
  }
}
