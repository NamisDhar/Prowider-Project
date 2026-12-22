"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface ProviderLeadItem {
  assignmentId: string;
  leadId: string;
  customerName: string;
  mobile: string;
  city: string;
  serviceCode: string;
  serviceName: string;
  description: string;
  assignedAt: string;
  notificationStatus: "SENT" | "FAILED" | "PENDING";
  notificationError: string | null;
  retryCount: number;
}

interface ProviderDashboardCard {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  subscriptionActive: boolean;
  monthlyQuota: number;
  leadsReceivedThisMonth: number;
  remainingQuota: number;
  services: Array<{ code: string; name: string }>;
  pagination: {
    page: number;
    pageSize: number;
    filteredTotal: number;
    totalPages: number;
  };
  leads: ProviderLeadItem[];
}

interface DashboardApiResponse {
  summary: {
    totalLeads: number;
    assignedLeads: number;
    pendingLeads: number;
    failedNotifications: number;
  };
  rotationStates: Array<{
    poolKey: string;
    cursorIndex: number;
    lastProviderId: string | null;
    updatedAt: string;
  }>;
  providers: ProviderDashboardCard[];
  updatedAt: string;
}

type ConnectionState = "connecting" | "live" | "fallback";

export default function DashboardPage() {
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [serviceFilter, setServiceFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);

  const [data, setData] = useState<DashboardApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");
  const [lastEventNote, setLastEventNote] = useState<string | null>(null);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fallbackTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const refreshPendingRef = useRef(false);

  const fetchDashboard = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          search: searchQuery,
          service: serviceFilter,
          page: String(page),
          pageSize: String(pageSize),
        });
        const res = await fetch(`/api/dashboard?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error ?? "Failed to load dashboard.");
        }
        setData(json as DashboardApiResponse);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load dashboard.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [searchQuery, serviceFilter, page, pageSize]
  );

  // Debounce search input
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [searchInput]);

  useEffect(() => {
    fetchDashboard(false);
  }, [fetchDashboard]);

  // Real-time SSE subscription with automatic reconnect and polling fallback
  useEffect(() => {
    let source: EventSource | null = null;
    let disposed = false;

    const startFallbackPolling = () => {
      if (fallbackTimerRef.current) return;
      setConnectionState("fallback");
      fallbackTimerRef.current = setInterval(() => {
        if (!disposed) {
          fetchDashboard(true);
        }
      }, 5000);
    };

    const stopFallbackPolling = () => {
      if (fallbackTimerRef.current) {
        clearInterval(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    };

    const scheduleSilentRefresh = (eventLabel: string) => {
      setLastEventNote(eventLabel);
      if (refreshPendingRef.current) return;
      refreshPendingRef.current = true;
      setTimeout(() => {
        refreshPendingRef.current = false;
        if (!disposed) {
          fetchDashboard(true);
        }
      }, 150);
    };

    try {
      source = new EventSource("/api/events");

      source.addEventListener("connected", () => {
        if (disposed) return;
        stopFallbackPolling();
        setConnectionState("live");
      });

      source.addEventListener("prowider_update", (evt) => {
        if (disposed) return;
        try {
          const parsed = JSON.parse((evt as MessageEvent).data) as {
            type: string;
            timestamp: string;
          };
          scheduleSilentRefresh(
            `${parsed.type} at ${new Date(parsed.timestamp).toLocaleTimeString()}`
          );
        } catch {
          scheduleSilentRefresh(`update at ${new Date().toLocaleTimeString()}`);
        }
      });

      source.onopen = () => {
        if (disposed) return;
        stopFallbackPolling();
        setConnectionState("live");
      };

      source.onerror = () => {
        if (disposed) return;
        // EventSource automatically reconnects using server's retry: 3000 directive.
        // While disconnected, activate lightweight polling fallback.
        startFallbackPolling();
      };
    } catch {
      startFallbackPolling();
    }

    return () => {
      disposed = true;
      stopFallbackPolling();
      if (source) {
        source.close();
      }
    };
  }, [fetchDashboard]);

  const maxTotalPages = data
    ? Math.max(1, ...data.providers.map((p) => p.pagination.totalPages))
    : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-slate-200 bg-white p-5">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Provider Dashboard</h1>
          <p className="mt-1 text-sm text-slate-600">
            All 8 providers synced directly from PostgreSQL with real-time Server-Sent Events
            (SSE).
          </p>
        </div>

        <div className="flex flex-col items-end gap-1">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
              connectionState === "live"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : connectionState === "fallback"
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : "border-slate-200 bg-slate-50 text-slate-600"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                connectionState === "live"
                  ? "bg-emerald-500"
                  : connectionState === "fallback"
                  ? "bg-amber-500"
                  : "bg-slate-400"
              }`}
            />
            {connectionState === "live"
              ? "Live (SSE Connected)"
              : connectionState === "fallback"
              ? "Reconnecting (Polling Fallback)"
              : "Connecting..."}
          </span>
          {lastEventNote && (
            <span className="text-[11px] text-slate-500">Last event: {lastEventNote}</span>
          )}
        </div>
      </div>

      {/* Summary & Rotation State */}
      {data && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium uppercase text-slate-500">Total Leads</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900">{data.summary.totalLeads}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium uppercase text-slate-500">Assigned Leads</p>
            <p className="mt-1 text-2xl font-semibold text-emerald-700">
              {data.summary.assignedLeads}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium uppercase text-slate-500">Pending Allocation</p>
            <p className="mt-1 text-2xl font-semibold text-amber-700">
              {data.summary.pendingLeads}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium uppercase text-slate-500">Failed Notifications</p>
            <p className="mt-1 text-2xl font-semibold text-red-700">
              {data.summary.failedNotifications}
            </p>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="min-w-[220px] flex-1">
          <label htmlFor="dashboard-search" className="block text-xs font-medium text-slate-600">
            Search Leads (name, mobile, city, description)
          </label>
          <input
            id="dashboard-search"
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search enquiries..."
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
          />
        </div>

        <div>
          <label htmlFor="dashboard-service" className="block text-xs font-medium text-slate-600">
            Service Filter
          </label>
          <select
            id="dashboard-service"
            value={serviceFilter}
            onChange={(e) => {
              setServiceFilter(e.target.value);
              setPage(1);
            }}
            className="mt-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
          >
            <option value="ALL">All Services</option>
            <option value="SERVICE_1">Service 1</option>
            <option value="SERVICE_2">Service 2</option>
            <option value="SERVICE_3">Service 3</option>
          </select>
        </div>

        <div>
          <label htmlFor="dashboard-page-size" className="block text-xs font-medium text-slate-600">
            Leads / Page
          </label>
          <select
            id="dashboard-page-size"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className="mt-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
          >
            <option value={5}>5</option>
            <option value={10}>10</option>
            <option value={20}>20</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => fetchDashboard(false)}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Refresh
        </button>
      </div>

      {/* Persistent Round-Robin Cursors */}
      {data && data.rotationStates.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
          <span className="font-semibold text-slate-800">DB Rotation Cursors:</span>
          {data.rotationStates.map((rs) => (
            <span
              key={rs.poolKey}
              className="rounded bg-slate-100 px-2 py-0.5 font-mono text-slate-700"
            >
              {rs.poolKey}: nextIndex={rs.cursorIndex}
            </span>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading && !data && (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading providers and leads from PostgreSQL...
        </div>
      )}

      {/* Provider Cards */}
      {data && (
        <div className="space-y-4">
          {data.providers.map((provider) => {
            const utilizationPct =
              provider.monthlyQuota > 0
                ? Math.min(100, Math.round((provider.leadsReceivedThisMonth / provider.monthlyQuota) * 100))
                : 100;

            return (
              <section
                key={provider.id}
                className="overflow-hidden rounded-lg border border-slate-200 bg-white"
              >
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900">{provider.name}</h2>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          provider.isActive
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-red-100 text-red-800"
                        }`}
                      >
                        {provider.isActive ? "Active" : "Inactive"}
                      </span>
                      <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        {provider.subscriptionActive ? "Subscribed" : "No Subscription"}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      {provider.email} &middot; Services:{" "}
                      <strong>{provider.services.map((s) => s.name).join(", ")}</strong>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <div className="text-right">
                      <p className="text-slate-500">Monthly Quota</p>
                      <p className="text-sm font-semibold text-slate-900">
                        {provider.monthlyQuota}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-slate-500">Received</p>
                      <p className="text-sm font-semibold text-slate-900">
                        {provider.leadsReceivedThisMonth}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-slate-500">Remaining</p>
                      <p
                        className={`text-sm font-semibold ${
                          provider.remainingQuota === 0
                            ? "text-red-700"
                            : provider.remainingQuota <= 3
                            ? "text-amber-700"
                            : "text-emerald-700"
                        }`}
                      >
                        {provider.remainingQuota}
                      </p>
                    </div>
                    <div className="hidden w-24 sm:block">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className={`h-full transition-all ${
                            utilizationPct >= 100
                              ? "bg-red-500"
                              : utilizationPct >= 70
                              ? "bg-amber-500"
                              : "bg-slate-900"
                          }`}
                          style={{ width: `${utilizationPct}%` }}
                        />
                      </div>
                      <p className="mt-0.5 text-right text-[10px] text-slate-500">
                        {utilizationPct}% used
                      </p>
                    </div>
                  </div>
                </div>

                {provider.leads.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-slate-500">
                    No matching leads for this provider on page {provider.pagination.page}.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                          <th className="px-4 py-2">Customer</th>
                          <th className="px-4 py-2">Mobile</th>
                          <th className="px-4 py-2">City</th>
                          <th className="px-4 py-2">Service</th>
                          <th className="px-4 py-2">Description</th>
                          <th className="px-4 py-2">Received</th>
                          <th className="px-4 py-2">Notification</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {provider.leads.map((lead) => (
                          <tr key={lead.assignmentId} className="hover:bg-slate-50">
                            <td className="whitespace-nowrap px-4 py-2.5 font-medium text-slate-900">
                              {lead.customerName}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 font-mono">
                              {lead.mobile}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5">{lead.city}</td>
                            <td className="whitespace-nowrap px-4 py-2.5">
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-800">
                                {lead.serviceName}
                              </span>
                            </td>
                            <td className="max-w-xs truncate px-4 py-2.5" title={lead.description}>
                              {lead.description}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">
                              {new Date(lead.assignedAt).toLocaleString()}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5">
                              <span
                                title={lead.notificationError ?? undefined}
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  lead.notificationStatus === "SENT"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : lead.notificationStatus === "FAILED"
                                    ? "bg-red-100 text-red-800"
                                    : "bg-slate-100 text-slate-700"
                                }`}
                              >
                                {lead.notificationStatus}
                                {lead.retryCount > 0 ? ` (retries: ${lead.retryCount})` : ""}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="flex items-center justify-between border-t border-slate-100 px-5 py-2 text-[11px] text-slate-500">
                  <span>
                    Showing {provider.leads.length} of {provider.pagination.filteredTotal} matching
                    lead(s)
                  </span>
                  <span>
                    Page {provider.pagination.page} of {provider.pagination.totalPages}
                  </span>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Global Pagination */}
      {data && (
        <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Previous Page
          </button>
          <span className="text-xs text-slate-600">
            Page <strong>{page}</strong> of <strong>{maxTotalPages}</strong>
          </span>
          <button
            type="button"
            disabled={page >= maxTotalPages}
            onClick={() => setPage((p) => Math.min(maxTotalPages, p + 1))}
            className="rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Next Page
          </button>
        </div>
      )}
    </div>
  );
}
