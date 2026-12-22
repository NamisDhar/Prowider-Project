import { NextResponse } from "next/server";
import { retryAssignmentNotification } from "@/lib/notifications";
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
  let simulateFailure = false;
  try {
    const text = await req.text();
    if (text.trim()) {
      const json = JSON.parse(text) as { simulateFailure?: boolean };
      simulateFailure = Boolean(json.simulateFailure);
    }
  } catch {
    // Default to real simulated success on retry.
  }

  try {
    const result = await retryAssignmentNotification(id, simulateFailure);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof Error && error.message === "NOT_FOUND") {
      return NextResponse.json({ error: "Lead assignment not found." }, { status: 404 });
    }
    console.error("[POST /api/assignments/[id]/retry-notification] Error:", error);
    return NextResponse.json(
      { error: "Failed to retry notification." },
      { status: 500 }
    );
  }
}
