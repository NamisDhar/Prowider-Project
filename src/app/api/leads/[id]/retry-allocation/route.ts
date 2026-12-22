import { NextResponse } from "next/server";
import {
  LeadAlreadyAssignedError,
  LeadNotFoundError,
  retryPendingLeadAllocation,
} from "@/lib/distribution";
import { verifyTestToolsSecret } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = verifyTestToolsSecret(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  let simulateNotificationFailure = false;
  try {
    const text = await req.text();
    if (text.trim()) {
      const json = JSON.parse(text) as { simulateNotificationFailure?: boolean };
      simulateNotificationFailure = Boolean(json.simulateNotificationFailure);
    }
  } catch {
    // Empty or non-JSON body defaults to simulateNotificationFailure = false.
  }

  try {
    const result = await retryPendingLeadAllocation(id, simulateNotificationFailure);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof LeadNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof LeadAlreadyAssignedError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("[POST /api/leads/[id]/retry-allocation] Error:", error);
    return NextResponse.json(
      { error: "Failed to retry lead allocation." },
      { status: 500 }
    );
  }
}
