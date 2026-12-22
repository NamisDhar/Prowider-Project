import { LeadStatus, NotificationStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyTestToolsSecret } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function providerSortKey(name: string): number {
  const match = name.match(/(\d+)$/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

export async function GET(req: Request) {
  const auth = verifyTestToolsSecret(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const [providers, pendingLeads, failedNotifications, rotationStates, webhookEvents, payments] =
      await Promise.all([
        prisma.provider.findMany({
          include: {
            providerServices: { include: { service: true } },
          },
        }),
        prisma.lead.findMany({
          where: { status: LeadStatus.PENDING_ALLOCATION },
          include: { service: true },
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
        prisma.leadAssignment.findMany({
          where: { notificationStatus: NotificationStatus.FAILED },
          include: {
            provider: true,
            lead: { include: { service: true } },
          },
          orderBy: { assignedAt: "desc" },
          take: 50,
        }),
        prisma.rotationState.findMany({ orderBy: { poolKey: "asc" } }),
        prisma.paymentWebhookEvent.findMany({
          orderBy: { processedAt: "desc" },
          take: 15,
        }),
        prisma.subscriptionPayment.findMany({
          include: { provider: true },
          orderBy: { createdAt: "desc" },
          take: 15,
        }),
      ]);

    const sortedProviders = [...providers].sort(
      (a, b) => providerSortKey(a.name) - providerSortKey(b.name)
    );

    return NextResponse.json({
      providers: sortedProviders.map((p) => ({
        id: p.id,
        name: p.name,
        email: p.email,
        isActive: p.isActive,
        subscriptionActive: p.subscriptionActive,
        monthlyQuota: p.monthlyQuota,
        leadsReceivedThisMonth: p.leadsReceivedThisMonth,
        remainingQuota: Math.max(0, p.monthlyQuota - p.leadsReceivedThisMonth),
        services: p.providerServices
          .map((ps) => ps.service.code)
          .sort(),
      })),
      pendingLeads: pendingLeads.map((l) => ({
        id: l.id,
        customerName: l.customerName,
        mobile: l.mobile,
        city: l.city,
        serviceCode: l.service.code,
        serviceName: l.service.name,
        description: l.description,
        pendingReason: l.pendingReason,
        createdAt: l.createdAt.toISOString(),
      })),
      failedNotifications: failedNotifications.map((a) => ({
        assignmentId: a.id,
        leadId: a.leadId,
        providerId: a.providerId,
        providerName: a.provider.name,
        providerEmail: a.provider.email,
        customerName: a.lead.customerName,
        serviceCode: a.lead.service.code,
        notificationError: a.notificationError,
        retryCount: a.retryCount,
        assignedAt: a.assignedAt.toISOString(),
      })),
      rotationStates: rotationStates.map((r) => ({
        poolKey: r.poolKey,
        cursorIndex: r.cursorIndex,
        lastProviderId: r.lastProviderId,
        updatedAt: r.updatedAt.toISOString(),
      })),
      webhookEvents: webhookEvents.map((e) => ({
        id: e.id,
        eventId: e.eventId,
        eventType: e.eventType,
        signatureValid: e.signatureValid,
        outcome: e.outcome,
        processedAt: e.processedAt.toISOString(),
      })),
      payments: payments.map((p) => ({
        id: p.id,
        providerId: p.providerId,
        providerName: p.provider.name,
        amount: Number(p.amount),
        status: p.status,
        externalPaymentId: p.externalPaymentId,
        createdAt: p.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error("[GET /api/test-tools/overview] Error:", error);
    return NextResponse.json(
      { error: "Failed to load test tools overview." },
      { status: 500 }
    );
  }
}
