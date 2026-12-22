import { LeadStatus, NotificationStatus, Prisma, ServiceCode } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { dashboardQuerySchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function providerSortKey(name: string): number {
  const match = name.match(/(\d+)$/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const parsed = dashboardQuerySchema.safeParse({
    search: searchParams.get("search") ?? "",
    service: searchParams.get("service") ?? "ALL",
    page: searchParams.get("page") ?? 1,
    pageSize: searchParams.get("pageSize") ?? 5,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid query parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { search, service, page, pageSize } = parsed.data;

  try {
    const [providers, rotationStates, totalLeads, assignedLeads, pendingLeads, failedNotifications] =
      await Promise.all([
        prisma.provider.findMany({
          include: {
            providerServices: {
              include: { service: true },
            },
          },
        }),
        prisma.rotationState.findMany({ orderBy: { poolKey: "asc" } }),
        prisma.lead.count(),
        prisma.lead.count({ where: { status: LeadStatus.ASSIGNED } }),
        prisma.lead.count({ where: { status: LeadStatus.PENDING_ALLOCATION } }),
        prisma.leadAssignment.count({
          where: { notificationStatus: NotificationStatus.FAILED },
        }),
      ]);

    const sortedProviders = [...providers].sort(
      (a, b) => providerSortKey(a.name) - providerSortKey(b.name)
    );

    const leadFilter: Prisma.LeadWhereInput = {};
    if (service !== "ALL") {
      leadFilter.service = { code: service as ServiceCode };
    }
    if (search) {
      leadFilter.OR = [
        { customerName: { contains: search, mode: "insensitive" } },
        { mobile: { contains: search, mode: "insensitive" } },
        { city: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ];
    }

    const providerCards = await Promise.all(
      sortedProviders.map(async (provider) => {
        const assignmentWhere: Prisma.LeadAssignmentWhereInput = {
          providerId: provider.id,
          ...(Object.keys(leadFilter).length > 0 ? { lead: leadFilter } : {}),
        };

        const [filteredTotal, assignments] = await Promise.all([
          prisma.leadAssignment.count({ where: assignmentWhere }),
          prisma.leadAssignment.findMany({
            where: assignmentWhere,
            include: {
              lead: {
                include: { service: true },
              },
            },
            orderBy: { assignedAt: "desc" },
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
        ]);

        const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));

        return {
          id: provider.id,
          name: provider.name,
          email: provider.email,
          isActive: provider.isActive,
          subscriptionActive: provider.subscriptionActive,
          monthlyQuota: provider.monthlyQuota,
          leadsReceivedThisMonth: provider.leadsReceivedThisMonth,
          remainingQuota: Math.max(0, provider.monthlyQuota - provider.leadsReceivedThisMonth),
          services: provider.providerServices
            .map((ps) => ({ code: ps.service.code, name: ps.service.name }))
            .sort((a, b) => a.code.localeCompare(b.code)),
          pagination: {
            page,
            pageSize,
            filteredTotal,
            totalPages,
          },
          leads: assignments.map((a) => ({
            assignmentId: a.id,
            leadId: a.lead.id,
            customerName: a.lead.customerName,
            mobile: a.lead.mobile,
            city: a.lead.city,
            serviceCode: a.lead.service.code,
            serviceName: a.lead.service.name,
            description: a.lead.description,
            assignedAt: a.assignedAt.toISOString(),
            notificationStatus: a.notificationStatus,
            notificationError: a.notificationError,
            retryCount: a.retryCount,
          })),
        };
      })
    );

    return NextResponse.json({
      summary: {
        totalLeads,
        assignedLeads,
        pendingLeads,
        failedNotifications,
      },
      filters: { search, service, page, pageSize },
      rotationStates: rotationStates.map((r) => ({
        poolKey: r.poolKey,
        cursorIndex: r.cursorIndex,
        lastProviderId: r.lastProviderId,
        updatedAt: r.updatedAt.toISOString(),
      })),
      providers: providerCards,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[GET /api/dashboard] Error:", error);
    return NextResponse.json(
      { error: "Failed to load dashboard data from PostgreSQL." },
      { status: 500 }
    );
  }
}
