import { NotificationStatus } from "@prisma/client";
import { emitProwiderEvent } from "@/lib/events";
import { prisma } from "@/lib/prisma";

export interface AssignmentNotificationTarget {
  assignmentId: string;
  leadId: string;
  providerId: string;
  providerName: string;
  providerEmail: string;
  customerName: string;
  serviceCode: string;
}

export interface NotificationResult {
  assignmentId: string;
  providerId: string;
  providerName: string;
  notificationStatus: NotificationStatus;
  notificationError: string | null;
  retryCount: number;
}

/**
 * Simulates sending an email notification for a single lead assignment.
 * Never throws: failures are persisted on LeadAssignment so the lead is never lost.
 */
async function simulateSendEmail(
  target: AssignmentNotificationTarget,
  simulateFailure: boolean
): Promise<{ ok: boolean; error: string | null }> {
  if (simulateFailure) {
    return {
      ok: false,
      error: `Simulated email delivery failure to ${target.providerEmail} (SMTP 503)`,
    };
  }

  // Deterministic lightweight simulation — no external SMTP required.
  console.info(
    `[Notification SENT] To=${target.providerEmail} (${target.providerName}) Lead=${target.leadId} Service=${target.serviceCode} Customer=${target.customerName}`
  );
  return { ok: true, error: null };
}

export async function dispatchAssignmentNotifications(
  targets: AssignmentNotificationTarget[],
  simulateFailure = false
): Promise<NotificationResult[]> {
  const results: NotificationResult[] = [];

  for (const target of targets) {
    try {
      const delivery = await simulateSendEmail(target, simulateFailure);
      const updated = await prisma.leadAssignment.update({
        where: { id: target.assignmentId },
        data: {
          notificationStatus: delivery.ok ? NotificationStatus.SENT : NotificationStatus.FAILED,
          notificationError: delivery.error,
        },
      });

      results.push({
        assignmentId: updated.id,
        providerId: target.providerId,
        providerName: target.providerName,
        notificationStatus: updated.notificationStatus,
        notificationError: updated.notificationError,
        retryCount: updated.retryCount,
      });

      emitProwiderEvent("notification_updated", {
        assignmentId: updated.id,
        leadId: updated.leadId,
        providerId: updated.providerId,
        notificationStatus: updated.notificationStatus,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown notification error";
      const fallback = await prisma.leadAssignment
        .update({
          where: { id: target.assignmentId },
          data: {
            notificationStatus: NotificationStatus.FAILED,
            notificationError: message,
          },
        })
        .catch(() => null);

      results.push({
        assignmentId: target.assignmentId,
        providerId: target.providerId,
        providerName: target.providerName,
        notificationStatus: NotificationStatus.FAILED,
        notificationError: message,
        retryCount: fallback?.retryCount ?? 0,
      });
    }
  }

  return results;
}

export async function retryAssignmentNotification(
  assignmentId: string,
  simulateFailure = false
): Promise<NotificationResult> {
  const assignment = await prisma.leadAssignment.findUnique({
    where: { id: assignmentId },
    include: {
      provider: true,
      lead: { include: { service: true } },
    },
  });

  if (!assignment) {
    throw new Error("NOT_FOUND");
  }

  const delivery = await simulateSendEmail(
    {
      assignmentId: assignment.id,
      leadId: assignment.leadId,
      providerId: assignment.providerId,
      providerName: assignment.provider.name,
      providerEmail: assignment.provider.email,
      customerName: assignment.lead.customerName,
      serviceCode: assignment.lead.service.code,
    },
    simulateFailure
  );

  const updated = await prisma.leadAssignment.update({
    where: { id: assignment.id },
    data: {
      notificationStatus: delivery.ok ? NotificationStatus.SENT : NotificationStatus.FAILED,
      notificationError: delivery.error,
      retryCount: { increment: 1 },
    },
  });

  emitProwiderEvent("notification_updated", {
    assignmentId: updated.id,
    leadId: updated.leadId,
    providerId: updated.providerId,
    notificationStatus: updated.notificationStatus,
    retryCount: updated.retryCount,
  });

  return {
    assignmentId: updated.id,
    providerId: updated.providerId,
    providerName: assignment.provider.name,
    notificationStatus: updated.notificationStatus,
    notificationError: updated.notificationError,
    retryCount: updated.retryCount,
  };
}
