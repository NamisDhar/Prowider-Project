import { LeadStatus, NotificationStatus, Prisma, ServiceCode } from "@prisma/client";
import { emitProwiderEvent } from "@/lib/events";
import {
  dispatchAssignmentNotifications,
  NotificationResult,
} from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import type { LeadInput } from "@/lib/validation";

export class DuplicateLeadError extends Error {
  constructor(message = "An enquiry for this service has already been submitted with this mobile number") {
    super(message);
    this.name = "DuplicateLeadError";
  }
}

export class LeadNotFoundError extends Error {
  constructor(message = "Lead not found") {
    super(message);
    this.name = "LeadNotFoundError";
  }
}

export class LeadAlreadyAssignedError extends Error {
  constructor(message = "Lead is already assigned") {
    super(message);
    this.name = "LeadAlreadyAssignedError";
  }
}

export interface ServicePoolRule {
  poolKey: string;
  mandatoryNames: readonly string[];
  rotationalNames: readonly string[];
  rotationalCount: number;
}

export const SERVICE_POOL_RULES: Record<ServiceCode, ServicePoolRule> = {
  [ServiceCode.SERVICE_1]: {
    poolKey: "SERVICE_1_POOL",
    mandatoryNames: ["Provider 1"],
    rotationalNames: ["Provider 2", "Provider 3", "Provider 4"],
    rotationalCount: 2,
  },
  [ServiceCode.SERVICE_2]: {
    poolKey: "SERVICE_2_POOL",
    mandatoryNames: ["Provider 5"],
    rotationalNames: ["Provider 6", "Provider 7", "Provider 8"],
    rotationalCount: 2,
  },
  [ServiceCode.SERVICE_3]: {
    poolKey: "SERVICE_3_POOL",
    mandatoryNames: ["Provider 1", "Provider 4"],
    rotationalNames: [
      "Provider 2",
      "Provider 3",
      "Provider 5",
      "Provider 6",
      "Provider 7",
      "Provider 8",
    ],
    rotationalCount: 1,
  },
};

interface LockedProviderRow {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  monthlyQuota: number;
  leadsReceivedThisMonth: number;
  subscriptionActive: boolean;
}

interface LockedRotationRow {
  id: string;
  poolKey: string;
  cursorIndex: number;
  lastProviderId: string | null;
}

interface DistributionDecision {
  assigned: boolean;
  pendingReason: string | null;
  selectedProviders: LockedProviderRow[];
  nextCursorIndex: number;
  nextLastProviderId: string | null;
}

function getIneligibilityReason(provider: LockedProviderRow): string | null {
  if (!provider.isActive) {
    return `${provider.name} is inactive`;
  }
  if (provider.leadsReceivedThisMonth >= provider.monthlyQuota) {
    return `${provider.name} has exhausted monthly quota (${provider.leadsReceivedThisMonth}/${provider.monthlyQuota})`;
  }
  return null;
}

function evaluateAllocation(
  serviceCode: ServiceCode,
  rule: ServicePoolRule,
  providerMap: Map<string, LockedProviderRow>,
  rotation: LockedRotationRow
): DistributionDecision {
  const mandatoryProviders: LockedProviderRow[] = [];
  const mandatoryIssues: string[] = [];

  for (const name of rule.mandatoryNames) {
    const provider = providerMap.get(name);
    if (!provider) {
      mandatoryIssues.push(`Mandatory ${name} does not exist`);
      continue;
    }
    const reason = getIneligibilityReason(provider);
    if (reason) {
      mandatoryIssues.push(`Mandatory ${reason}`);
    } else {
      mandatoryProviders.push(provider);
    }
  }

  if (mandatoryIssues.length > 0) {
    return {
      assigned: false,
      pendingReason: mandatoryIssues.join("; "),
      selectedProviders: [],
      nextCursorIndex: rotation.cursorIndex,
      nextLastProviderId: rotation.lastProviderId,
    };
  }

  // Round-robin selection across ordered rotational pool.
  const poolProviders = rule.rotationalNames
    .map((name) => providerMap.get(name))
    .filter((p): p is LockedProviderRow => Boolean(p));

  const poolLength = poolProviders.length;
  if (poolLength === 0) {
    return {
      assigned: false,
      pendingReason: `No rotational providers configured for ${serviceCode}`,
      selectedProviders: [],
      nextCursorIndex: rotation.cursorIndex,
      nextLastProviderId: rotation.lastProviderId,
    };
  }

  let startIndex = rotation.cursorIndex % poolLength;
  if (rotation.lastProviderId) {
    const lastIdx = poolProviders.findIndex((p) => p.id === rotation.lastProviderId);
    if (lastIdx !== -1) {
      startIndex = (lastIdx + 1) % poolLength;
    }
  }

  const chosenRotational: LockedProviderRow[] = [];
  const skippedReasons: string[] = [];
  let lastPickedIdx = -1;

  for (let offset = 0; offset < poolLength && chosenRotational.length < rule.rotationalCount; offset++) {
    const idx = (startIndex + offset) % poolLength;
    const candidate = poolProviders[idx];
    const reason = getIneligibilityReason(candidate);
    if (reason) {
      skippedReasons.push(reason);
      continue;
    }
    chosenRotational.push(candidate);
    lastPickedIdx = idx;
  }

  if (chosenRotational.length < rule.rotationalCount) {
    const details = skippedReasons.length > 0 ? ` (${skippedReasons.join("; ")})` : "";
    return {
      assigned: false,
      pendingReason: `Insufficient eligible rotational providers for ${serviceCode}: needed ${rule.rotationalCount} from [${rule.rotationalNames.join(", ")}], found ${chosenRotational.length}${details}`,
      selectedProviders: [],
      nextCursorIndex: rotation.cursorIndex,
      nextLastProviderId: rotation.lastProviderId,
    };
  }

  const nextCursorIndex = (lastPickedIdx + 1) % poolLength;
  const nextLastProviderId = chosenRotational[chosenRotational.length - 1].id;

  return {
    assigned: true,
    pendingReason: null,
    selectedProviders: [...mandatoryProviders, ...chosenRotational],
    nextCursorIndex,
    nextLastProviderId,
  };
}

export interface LeadDistributionResult {
  lead: {
    id: string;
    customerName: string;
    mobile: string;
    city: string;
    serviceCode: ServiceCode;
    serviceName: string;
    description: string;
    status: LeadStatus;
    pendingReason: string | null;
    createdAt: string;
  };
  assignedProviders: Array<{
    providerId: string;
    providerName: string;
    leadsReceivedThisMonth: number;
    monthlyQuota: number;
    remainingQuota: number;
    notificationStatus: NotificationStatus;
    notificationError: string | null;
    assignmentId: string;
  }>;
  notifications: NotificationResult[];
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
  );
}

/**
 * Locks RotationState and candidate Provider rows inside a single PostgreSQL transaction
 * using SELECT ... FOR UPDATE, preventing race conditions, quota overflows, partial assignments,
 * and duplicate assignments under high concurrency (e.g., 20+ simultaneous requests).
 */
export async function createAndDistributeLead(
  input: LeadInput
): Promise<LeadDistributionResult> {
  const serviceCode = input.serviceCode as ServiceCode;
  const rule = SERVICE_POOL_RULES[serviceCode];

  const allCandidateNames = Array.from(
    new Set([...rule.mandatoryNames, ...rule.rotationalNames])
  ).sort((a, b) => a.localeCompare(b));

  const txResult = await prisma.$transaction(
    async (tx) => {
      const service = await tx.service.findUnique({
        where: { code: serviceCode },
      });
      if (!service) {
        throw new Error(`Service ${serviceCode} is not seeded in the database.`);
      }

      // Fast check before acquiring row locks
      const existing = await tx.lead.findUnique({
        where: {
          mobile_serviceId: {
            mobile: input.mobile,
            serviceId: service.id,
          },
        },
      });
      if (existing) {
        throw new DuplicateLeadError();
      }

      // 1. Ensure RotationState row exists, then lock it with FOR UPDATE.
      await tx.$executeRaw`
        INSERT INTO "RotationState" ("id", "poolKey", "cursorIndex", "updatedAt")
        VALUES (${`rot_${rule.poolKey.toLowerCase()}`}, ${rule.poolKey}, 0, NOW())
        ON CONFLICT ("poolKey") DO NOTHING
      `;

      const lockedRotationRows = await tx.$queryRaw<LockedRotationRow[]>`
        SELECT "id", "poolKey", "cursorIndex", "lastProviderId"
        FROM "RotationState"
        WHERE "poolKey" = ${rule.poolKey}
        FOR UPDATE
      `;
      const rotation = lockedRotationRows[0];
      if (!rotation) {
        throw new Error(`Failed to lock RotationState for ${rule.poolKey}`);
      }

      // 2. Lock all candidate Provider rows in deterministic ascending name order to avoid deadlocks.
      const lockedProviders = await tx.$queryRaw<LockedProviderRow[]>`
        SELECT "id", "name", "email", "isActive", "monthlyQuota", "leadsReceivedThisMonth", "subscriptionActive"
        FROM "Provider"
        WHERE "name" = ANY(${allCandidateNames}::text[])
        ORDER BY "name" ASC
        FOR UPDATE
      `;

      const providerMap = new Map(lockedProviders.map((p) => [p.name, p]));
      const decision = evaluateAllocation(serviceCode, rule, providerMap, rotation);

      // 3. Create Lead (DB unique constraint @@unique([mobile, serviceId]) catches concurrent duplicates).
      let createdLead;
      try {
        createdLead = await tx.lead.create({
          data: {
            customerName: input.customerName,
            mobile: input.mobile,
            city: input.city,
            serviceId: service.id,
            description: input.description,
            status: decision.assigned ? LeadStatus.ASSIGNED : LeadStatus.PENDING_ALLOCATION,
            pendingReason: decision.pendingReason,
          },
        });
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          throw new DuplicateLeadError();
        }
        throw err;
      }

      if (!decision.assigned) {
        return {
          service,
          lead: createdLead,
          assignments: [] as Array<{
            assignmentId: string;
            providerId: string;
            providerName: string;
            providerEmail: string;
            leadsReceivedThisMonth: number;
            monthlyQuota: number;
          }>,
        };
      }

      // 4. Atomically update all 3 providers' quotas, create 3 LeadAssignments, and advance RotationState.
      const assignments = [];
      for (const provider of decision.selectedProviders) {
        const updatedProvider = await tx.provider.update({
          where: { id: provider.id },
          data: {
            leadsReceivedThisMonth: { increment: 1 },
          },
        });

        const assignment = await tx.leadAssignment.create({
          data: {
            leadId: createdLead.id,
            providerId: provider.id,
            notificationStatus: NotificationStatus.PENDING,
          },
        });

        assignments.push({
          assignmentId: assignment.id,
          providerId: provider.id,
          providerName: provider.name,
          providerEmail: provider.email,
          leadsReceivedThisMonth: updatedProvider.leadsReceivedThisMonth,
          monthlyQuota: updatedProvider.monthlyQuota,
        });
      }

      await tx.rotationState.update({
        where: { id: rotation.id },
        data: {
          cursorIndex: decision.nextCursorIndex,
          lastProviderId: decision.nextLastProviderId,
        },
      });

      return { service, lead: createdLead, assignments };
    },
    { maxWait: 15000, timeout: 20000 }
  );

  // 5. Dispatch notifications AFTER transaction commit so email failures never roll back the lead.
  const notifications =
    txResult.assignments.length > 0
      ? await dispatchAssignmentNotifications(
          txResult.assignments.map((a) => ({
            assignmentId: a.assignmentId,
            leadId: txResult.lead.id,
            providerId: a.providerId,
            providerName: a.providerName,
            providerEmail: a.providerEmail,
            customerName: txResult.lead.customerName,
            serviceCode: txResult.service.code,
          })),
          input.simulateNotificationFailure
        )
      : [];

  const notifByAssignment = new Map(notifications.map((n) => [n.assignmentId, n]));

  emitProwiderEvent(
    txResult.lead.status === LeadStatus.ASSIGNED ? "lead_assigned" : "lead_pending",
    {
      leadId: txResult.lead.id,
      serviceCode: txResult.service.code,
      status: txResult.lead.status,
      providerIds: txResult.assignments.map((a) => a.providerId),
    }
  );

  return {
    lead: {
      id: txResult.lead.id,
      customerName: txResult.lead.customerName,
      mobile: txResult.lead.mobile,
      city: txResult.lead.city,
      serviceCode: txResult.service.code,
      serviceName: txResult.service.name,
      description: txResult.lead.description,
      status: txResult.lead.status,
      pendingReason: txResult.lead.pendingReason,
      createdAt: txResult.lead.createdAt.toISOString(),
    },
    assignedProviders: txResult.assignments.map((a) => {
      const notif = notifByAssignment.get(a.assignmentId);
      return {
        providerId: a.providerId,
        providerName: a.providerName,
        leadsReceivedThisMonth: a.leadsReceivedThisMonth,
        monthlyQuota: a.monthlyQuota,
        remainingQuota: Math.max(0, a.monthlyQuota - a.leadsReceivedThisMonth),
        notificationStatus: notif?.notificationStatus ?? NotificationStatus.PENDING,
        notificationError: notif?.notificationError ?? null,
        assignmentId: a.assignmentId,
      };
    }),
    notifications,
  };
}

/**
 * Retries allocation for a PENDING_ALLOCATION lead using the exact same transactional locking rules.
 */
export async function retryPendingLeadAllocation(
  leadId: string,
  simulateNotificationFailure = false
): Promise<LeadDistributionResult> {
  const txResult = await prisma.$transaction(
    async (tx) => {
      const lockedLeads = await tx.$queryRaw<
        Array<{
          id: string;
          customerName: string;
          mobile: string;
          city: string;
          serviceId: string;
          description: string;
          status: LeadStatus;
          pendingReason: string | null;
          createdAt: Date;
        }>
      >`
        SELECT "id", "customerName", "mobile", "city", "serviceId", "description", "status", "pendingReason", "createdAt"
        FROM "Lead"
        WHERE "id" = ${leadId}
        FOR UPDATE
      `;

      const lead = lockedLeads[0];
      if (!lead) {
        throw new LeadNotFoundError();
      }
      if (lead.status === LeadStatus.ASSIGNED) {
        throw new LeadAlreadyAssignedError();
      }

      const service = await tx.service.findUnique({ where: { id: lead.serviceId } });
      if (!service) {
        throw new Error("Associated service not found");
      }

      const rule = SERVICE_POOL_RULES[service.code];
      const allCandidateNames = Array.from(
        new Set([...rule.mandatoryNames, ...rule.rotationalNames])
      ).sort((a, b) => a.localeCompare(b));

      await tx.$executeRaw`
        INSERT INTO "RotationState" ("id", "poolKey", "cursorIndex", "updatedAt")
        VALUES (${`rot_${rule.poolKey.toLowerCase()}`}, ${rule.poolKey}, 0, NOW())
        ON CONFLICT ("poolKey") DO NOTHING
      `;

      const lockedRotationRows = await tx.$queryRaw<LockedRotationRow[]>`
        SELECT "id", "poolKey", "cursorIndex", "lastProviderId"
        FROM "RotationState"
        WHERE "poolKey" = ${rule.poolKey}
        FOR UPDATE
      `;
      const rotation = lockedRotationRows[0];

      const lockedProviders = await tx.$queryRaw<LockedProviderRow[]>`
        SELECT "id", "name", "email", "isActive", "monthlyQuota", "leadsReceivedThisMonth", "subscriptionActive"
        FROM "Provider"
        WHERE "name" = ANY(${allCandidateNames}::text[])
        ORDER BY "name" ASC
        FOR UPDATE
      `;

      const providerMap = new Map(lockedProviders.map((p) => [p.name, p]));
      const decision = evaluateAllocation(service.code, rule, providerMap, rotation);

      if (!decision.assigned) {
        const updatedLead = await tx.lead.update({
          where: { id: lead.id },
          data: { pendingReason: decision.pendingReason },
        });
        return {
          service,
          lead: updatedLead,
          assignments: [] as Array<{
            assignmentId: string;
            providerId: string;
            providerName: string;
            providerEmail: string;
            leadsReceivedThisMonth: number;
            monthlyQuota: number;
          }>,
        };
      }

      const updatedLead = await tx.lead.update({
        where: { id: lead.id },
        data: {
          status: LeadStatus.ASSIGNED,
          pendingReason: null,
        },
      });

      const assignments = [];
      for (const provider of decision.selectedProviders) {
        const updatedProvider = await tx.provider.update({
          where: { id: provider.id },
          data: {
            leadsReceivedThisMonth: { increment: 1 },
          },
        });

        const assignment = await tx.leadAssignment.create({
          data: {
            leadId: updatedLead.id,
            providerId: provider.id,
            notificationStatus: NotificationStatus.PENDING,
          },
        });

        assignments.push({
          assignmentId: assignment.id,
          providerId: provider.id,
          providerName: provider.name,
          providerEmail: provider.email,
          leadsReceivedThisMonth: updatedProvider.leadsReceivedThisMonth,
          monthlyQuota: updatedProvider.monthlyQuota,
        });
      }

      await tx.rotationState.update({
        where: { id: rotation.id },
        data: {
          cursorIndex: decision.nextCursorIndex,
          lastProviderId: decision.nextLastProviderId,
        },
      });

      return { service, lead: updatedLead, assignments };
    },
    { maxWait: 15000, timeout: 20000 }
  );

  const notifications =
    txResult.assignments.length > 0
      ? await dispatchAssignmentNotifications(
          txResult.assignments.map((a) => ({
            assignmentId: a.assignmentId,
            leadId: txResult.lead.id,
            providerId: a.providerId,
            providerName: a.providerName,
            providerEmail: a.providerEmail,
            customerName: txResult.lead.customerName,
            serviceCode: txResult.service.code,
          })),
          simulateNotificationFailure
        )
      : [];

  const notifByAssignment = new Map(notifications.map((n) => [n.assignmentId, n]));

  emitProwiderEvent(
    txResult.lead.status === LeadStatus.ASSIGNED ? "lead_assigned" : "lead_pending",
    {
      leadId: txResult.lead.id,
      serviceCode: txResult.service.code,
      status: txResult.lead.status,
      retried: true,
    }
  );

  return {
    lead: {
      id: txResult.lead.id,
      customerName: txResult.lead.customerName,
      mobile: txResult.lead.mobile,
      city: txResult.lead.city,
      serviceCode: txResult.service.code,
      serviceName: txResult.service.name,
      description: txResult.lead.description,
      status: txResult.lead.status,
      pendingReason: txResult.lead.pendingReason,
      createdAt: txResult.lead.createdAt.toISOString(),
    },
    assignedProviders: txResult.assignments.map((a) => {
      const notif = notifByAssignment.get(a.assignmentId);
      return {
        providerId: a.providerId,
        providerName: a.providerName,
        leadsReceivedThisMonth: a.leadsReceivedThisMonth,
        monthlyQuota: a.monthlyQuota,
        remainingQuota: Math.max(0, a.monthlyQuota - a.leadsReceivedThisMonth),
        notificationStatus: notif?.notificationStatus ?? NotificationStatus.PENDING,
        notificationError: notif?.notificationError ?? null,
        assignmentId: a.assignmentId,
      };
    }),
    notifications,
  };
}
