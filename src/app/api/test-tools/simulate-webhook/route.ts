import { NextResponse } from "next/server";
import { z } from "zod";
import {
  computeWebhookSignature,
  TEST_TOOLS_HEADER,
  verifyTestToolsSecret,
  WEBHOOK_SIGNATURE_HEADER,
} from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const simulateWebhookSchema = z.object({
  mode: z.enum(["valid_success", "valid_failed", "duplicate", "invalid_signature"]),
  providerId: z.string().trim().min(1),
  amount: z.number().positive().optional().default(999),
  eventId: z.string().trim().min(1).optional(),
  externalPaymentId: z.string().trim().min(1).optional(),
});

/**
 * Server-side simulator helper so WEBHOOK_SECRET is never exposed to the browser.
 * Computes HMAC-SHA256 signatures server-side and invokes /api/webhook/payment-success.
 */
export async function POST(req: Request) {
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

  const parsed = simulateWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { mode, providerId, amount } = parsed.data;
  const origin = new URL(req.url).origin;
  const secretHeaderValue = req.headers.get(TEST_TOOLS_HEADER) ?? process.env.TEST_TOOLS_SECRET ?? "";

  try {
    let externalPaymentId = parsed.data.externalPaymentId;
    let subscribeResponse: unknown = null;

    // For fresh valid_success / valid_failed / invalid_signature runs, first call /api/subscribe.
    if (mode !== "duplicate" && !externalPaymentId) {
      const subRes = await fetch(`${origin}/api/subscribe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [TEST_TOOLS_HEADER]: secretHeaderValue,
        },
        body: JSON.stringify({ providerId, amount }),
        cache: "no-store",
      });
      subscribeResponse = await subRes.json();
      if (!subRes.ok) {
        return NextResponse.json(
          { error: "Failed to create pending subscription payment", subscribeResponse },
          { status: subRes.status }
        );
      }
      externalPaymentId = (subscribeResponse as { externalPaymentId: string }).externalPaymentId;
    }

    if (!externalPaymentId) {
      return NextResponse.json(
        { error: "externalPaymentId is required for duplicate replay." },
        { status: 400 }
      );
    }

    const eventId =
      parsed.data.eventId ??
      `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const webhookPayload = {
      eventId,
      externalPaymentId,
      providerId,
      status: mode === "valid_failed" ? "FAILED" : "SUCCEEDED",
      eventType: mode === "valid_failed" ? "payment.failed" : "payment.succeeded",
    };

    const rawWebhookBody = JSON.stringify(webhookPayload);
    const signature =
      mode === "invalid_signature"
        ? "deadbeef".repeat(8) // 64 hex chars, intentionally wrong HMAC signature
        : computeWebhookSignature(rawWebhookBody);

    const webhookRes = await fetch(`${origin}/api/webhook/payment-success`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [WEBHOOK_SIGNATURE_HEADER]: signature,
      },
      body: rawWebhookBody,
      cache: "no-store",
    });

    const webhookBody = await webhookRes.json();

    return NextResponse.json({
      mode,
      eventId,
      externalPaymentId,
      webhookHttpStatus: webhookRes.status,
      signatureSent: `${signature.slice(0, 16)}...`,
      subscribeResponse,
      webhookResponse: webhookBody,
    });
  } catch (error) {
    console.error("[POST /api/test-tools/simulate-webhook] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to simulate webhook call.",
      },
      { status: 500 }
    );
  }
}
