import { NextResponse } from "next/server";
import {
  createAndDistributeLead,
  DuplicateLeadError,
} from "@/lib/distribution";
import { verifyTestToolsSecret } from "@/lib/security";
import { leadInputSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = leadInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  // Only allow simulated notification failures when called with a valid TEST_TOOLS_SECRET.
  const canSimulateFailure = verifyTestToolsSecret(req).ok;
  const simulateNotificationFailure =
    canSimulateFailure && Boolean(parsed.data.simulateNotificationFailure);

  try {
    const result = await createAndDistributeLead({
      ...parsed.data,
      simulateNotificationFailure,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof DuplicateLeadError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }

    console.error("[POST /api/leads] Error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Internal server error while processing lead.",
      },
      { status: 500 }
    );
  }
}
