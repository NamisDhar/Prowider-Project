import crypto from "node:crypto";
import { PaymentStatus, Prisma, WebhookOutcome } from "@prisma/client";
import { NextResponse } from "next/server";
import { emitProwiderEvent } from "@/lib/events";
import { prisma } from "@/lib/prisma";
import { verifyWebhookSignature, WEBHOOK_SIGNATURE_HEADER } from "@/lib/security";
import { webhookPayloadSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
  );
}

export async function POST(req: Request) {
  const rawBody = await req.text();
  const signatureHeader = req.headers.get(WEBHOOK_SIGNATURE_HEADER);

  let parsedJson: Record<string, unknown> = {};
  let jsonValid = false;
  try {
    const candidate = JSON.parse(rawBody);
    if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
      parsedJson = candidate as Record<string, unknown>;
      jsonValid = true;
    }
  } catch {
    parsedJson = { rawBody };
  }

  // 1. Verify HMAC-SHA256 signature against the exact raw request body.
  const isSignatureValid = verifyWebhookSignature(rawBody, signatureHeader);
  if (!isSignatureValid) {
    const claimedEventId =
      typeof parsedJson.eventId === "string" ? parsedJson.eventId : "unknown";

    // Use a unique synthetic eventId so an unauthenticated caller cannot poison
    // a legitimate eventId before the real payment gateway delivers it.
    const auditEventId = `invalid:${claimedEventId}:${crypto.randomUUID().slice(0, 8)}`;

    await prisma.paymentWebhookEvent
      .create({
        data: {
          eventId: auditEventId,
          eventType:
            typeof parsedJson.eventType === "string"
              ? parsedJson.eventType
              : "payment.webhook",
          signatureValid: false,
          payload: {
            claimedEventId,
            signatureProvided: Boolean(signatureHeader),
            body: parsedJson,
          } as Prisma.InputJsonValue,
          outcome: WebhookOutcome.INVALID_SIGNATURE,
        },
      })
      .catch((err) => {
        console.error("[Webhook] Failed to log invalid signature attempt:", err);
      });

    return NextResponse.json(
      {
        error: "Invalid or missing webhook signature.",
        outcome: WebhookOutcome.INVALID_SIGNATURE,
      },
      { status: 401 }
    );
  }

  if (!jsonValid) {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = webhookPayloadSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid webhook payload.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { eventId, externalPaymentId, providerId, status } = parsed.data;
  const eventType =
    parsed.data.eventType ??
    (status === "SUCCEEDED" ? "payment.succeeded" : "payment.failed");

  try {
    const outcomeResult = await prisma.$transaction(
      async (tx) => {
        // 2. Idempotency check inside the DB transaction.
        const existingEvent = await tx.paymentWebhookEvent.findUnique({
          where: { eventId },
        });
        if (existingEvent) {
          return {
            duplicate: true,
            status: "duplicate_ignored" as const,
            eventId,
            originalOutcome: existingEvent.outcome,
            providerId: null as string | null,
            providerName: null as string | null,
            leadsReceivedThisMonth: null as number | null,
            monthlyQuota: null as number | null,
          };
        }

        const payment = await tx.subscriptionPayment.findUnique({
          where: { externalPaymentId },
        });

        if (payment && payment.providerId !== providerId) {
          throw new Error("PROVIDER_MISMATCH");
        }

        // 3. Handle FAILED payment — leave provider quota untouched.
        if (status === "FAILED") {
          if (payment) {
            await tx.subscriptionPayment.update({
              where: { id: payment.id },
              data: { status: PaymentStatus.FAILED },
            });
          }

          await tx.paymentWebhookEvent.create({
            data: {
              eventId,
              paymentId: payment?.id ?? null,
              eventType,
              signatureValid: true,
              payload: parsedJson as Prisma.InputJsonValue,
              outcome: WebhookOutcome.PAYMENT_FAILED,
            },
          });

          return {
            duplicate: false,
            status: "payment_failed" as const,
            outcome: WebhookOutcome.PAYMENT_FAILED,
            eventId,
            paymentId: payment?.id ?? null,
            providerId,
            providerName: null as string | null,
            leadsReceivedThisMonth: null as number | null,
            monthlyQuota: null as number | null,
          };
        }

        // 4. Handle SUCCEEDED payment — lock provider row, activate subscription, reset quota atomically.
        const lockedProviders = await tx.$queryRaw<
          Array<{ id: string; name: string }>
        >`
          SELECT "id", "name" FROM "Provider" WHERE "id" = ${providerId} FOR UPDATE
        `;
        const provider = lockedProviders[0];
        if (!provider) {
          throw new Error("PROVIDER_NOT_FOUND");
        }

        if (payment) {
          await tx.subscriptionPayment.update({
            where: { id: payment.id },
            data: { status: PaymentStatus.SUCCEEDED },
          });
        }

        const updatedProvider = await tx.provider.update({
          where: { id: provider.id },
          data: {
            subscriptionActive: true,
            leadsReceivedThisMonth: 0,
            monthlyQuota: 10,
          },
        });

        await tx.paymentWebhookEvent.create({
          data: {
            eventId,
            paymentId: payment?.id ?? null,
            eventType,
            signatureValid: true,
            payload: parsedJson as Prisma.InputJsonValue,
            outcome: WebhookOutcome.PROCESSED,
          },
        });

        return {
          duplicate: false,
          status: "processed" as const,
          outcome: WebhookOutcome.PROCESSED,
          eventId,
          paymentId: payment?.id ?? null,
          providerId: updatedProvider.id,
          providerName: updatedProvider.name,
          leadsReceivedThisMonth: updatedProvider.leadsReceivedThisMonth,
          monthlyQuota: updatedProvider.monthlyQuota,
        };
      },
      { maxWait: 10000, timeout: 15000 }
    );

    if (outcomeResult.duplicate) {
      return NextResponse.json(
        {
          status: "duplicate_ignored",
          eventId: outcomeResult.eventId,
          originalOutcome: outcomeResult.originalOutcome,
          message: "Duplicate webhook event safely ignored; quota was NOT reset again.",
        },
        { status: 200 }
      );
    }

    if (outcomeResult.status === "processed" && outcomeResult.providerId) {
      emitProwiderEvent("quota_reset", {
        providerId: outcomeResult.providerId,
        providerName: outcomeResult.providerName,
        leadsReceivedThisMonth: outcomeResult.leadsReceivedThisMonth,
        monthlyQuota: outcomeResult.monthlyQuota,
        eventId: outcomeResult.eventId,
      });
    }

    return NextResponse.json(outcomeResult, { status: 200 });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return NextResponse.json(
        {
          status: "duplicate_ignored",
          eventId,
          message: "Concurrent duplicate webhook event safely ignored.",
        },
        { status: 200 }
      );
    }

    if (error instanceof Error && error.message === "PROVIDER_MISMATCH") {
      return NextResponse.json(
        { error: "Webhook providerId does not match the referenced payment." },
        { status: 400 }
      );
    }

    if (error instanceof Error && error.message === "PROVIDER_NOT_FOUND") {
      return NextResponse.json(
        { error: "Provider specified in webhook does not exist." },
        { status: 404 }
      );
    }

    console.error("[POST /api/webhook/payment-success] Error:", error);
    return NextResponse.json(
      { error: "Internal server error processing webhook." },
      { status: 500 }
    );
  }
}
