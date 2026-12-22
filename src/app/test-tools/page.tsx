"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

const SECRET_STORAGE_KEY = "prowider_test_tools_secret";

interface ProviderRow {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  subscriptionActive: boolean;
  monthlyQuota: number;
  leadsReceivedThisMonth: number;
  remainingQuota: number;
  services: string[];
}

interface PendingLeadRow {
  id: string;
  customerName: string;
  mobile: string;
  city: string;
  serviceCode: string;
  serviceName: string;
  description: string;
  pendingReason: string | null;
  createdAt: string;
}

interface FailedNotificationRow {
  assignmentId: string;
  leadId: string;
  providerId: string;
  providerName: string;
  providerEmail: string;
  customerName: string;
  serviceCode: string;
  notificationError: string | null;
  retryCount: number;
  assignedAt: string;
}

interface WebhookEventRow {
  id: string;
  eventId: string;
  eventType: string;
  signatureValid: boolean;
  outcome: string;
  processedAt: string;
}

interface OverviewResponse {
  providers: ProviderRow[];
  pendingLeads: PendingLeadRow[];
  failedNotifications: FailedNotificationRow[];
  rotationStates: Array<{
    poolKey: string;
    cursorIndex: number;
    lastProviderId: string | null;
    updatedAt: string;
  }>;
  webhookEvents: WebhookEventRow[];
}

interface LastWebhookMeta {
  eventId: string;
  externalPaymentId: string;
  providerId: string;
}

type ServiceChoice = "RANDOM" | "SERVICE_1" | "SERVICE_2" | "SERVICE_3";

const CITIES = ["Mumbai", "Delhi", "Bengaluru", "Pune", "Hyderabad", "Chennai"];
const SERVICES = ["SERVICE_1", "SERVICE_2", "SERVICE_3"] as const;

function randomMobile(): string {
  // Always 10 digits starting with 9/8/7 to match validation cleanly.
  const first = String(7 + Math.floor(Math.random() * 3));
  let rest = "";
  for (let i = 0; i < 9; i++) {
    rest += Math.floor(Math.random() * 10);
  }
  return first + rest;
}

function pickService(choice: ServiceChoice, index: number): (typeof SERVICES)[number] {
  if (choice === "RANDOM") {
    return SERVICES[index % SERVICES.length];
  }
  return choice;
}

export default function TestToolsPage() {
  const [secretInput, setSecretInput] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [serviceChoice, setServiceChoice] = useState<ServiceChoice>("SERVICE_1");
  const [simulateNotifFailure, setSimulateNotifFailure] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [lastWebhook, setLastWebhook] = useState<LastWebhookMeta | null>(null);

  const [lastResult, setLastResult] = useState<{
    action: string;
    timestamp: string;
    ok: boolean;
    summary: string;
    data: unknown;
  } | null>(null);

  const loadOverview = useCallback(
    async (activeSecret: string) => {
      const res = await fetch("/api/test-tools/overview", {
        headers: { "x-test-tools-secret": activeSecret },
        cache: "no-store",
      });
      if (res.status === 401) {
        setSecret(null);
        sessionStorage.removeItem(SECRET_STORAGE_KEY);
        setAuthError("Session secret rejected. Please enter TEST_TOOLS_SECRET again.");
        return;
      }
      const data = (await res.json()) as OverviewResponse;
      if (res.ok) {
        setOverview(data);
        setSelectedProviderId((prev) => prev || data.providers[0]?.id || "");
      }
    },
    []
  );

  // Restore saved secret from sessionStorage if present
  useEffect(() => {
    const saved = sessionStorage.getItem(SECRET_STORAGE_KEY);
    if (saved) {
      fetch("/api/test-tools/verify", {
        method: "POST",
        headers: { "x-test-tools-secret": saved },
      })
        .then((res) => {
          if (res.ok) {
            setSecret(saved);
            return loadOverview(saved);
          }
          sessionStorage.removeItem(SECRET_STORAGE_KEY);
        })
        .catch(() => {});
    }
  }, [loadOverview]);

  async function handleUnlock(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setVerifying(true);
    try {
      const trimmed = secretInput.trim();
      const res = await fetch("/api/test-tools/verify", {
        method: "POST",
        headers: { "x-test-tools-secret": trimmed },
      });
      const json = await res.json();
      if (!res.ok) {
        setAuthError(json.error ?? "Invalid TEST_TOOLS_SECRET.");
        return;
      }
      sessionStorage.setItem(SECRET_STORAGE_KEY, trimmed);
      setSecret(trimmed);
      setSecretInput("");
      await loadOverview(trimmed);
    } catch {
      setAuthError("Network error while verifying secret.");
    } finally {
      setVerifying(false);
    }
  }

  function handleLock() {
    sessionStorage.removeItem(SECRET_STORAGE_KEY);
    setSecret(null);
    setOverview(null);
    setLastResult(null);
  }

  function recordResult(action: string, ok: boolean, summary: string, data: unknown) {
    setLastResult({
      action,
      timestamp: new Date().toLocaleTimeString(),
      ok,
      summary,
      data,
    });
  }

  async function runGenerateLeads(count: number) {
    if (!secret) return;
    const actionLabel = `Generate ${count} Lead${count > 1 ? "s" : ""} Simultaneously`;
    setBusyAction(actionLabel);
    const runTag = Date.now().toString(36).slice(-4);
    const usedMobiles = new Set<string>();

    const makeUniqueMobile = () => {
      let m = randomMobile();
      while (usedMobiles.has(m)) {
        m = randomMobile();
      }
      usedMobiles.add(m);
      return m;
    };

    try {
      const requests = Array.from({ length: count }, (_, idx) => {
        const svc = pickService(serviceChoice, idx);
        const payload = {
          customerName: `Test Customer ${runTag}-${idx + 1}`,
          mobile: makeUniqueMobile(),
          city: CITIES[idx % CITIES.length],
          serviceCode: svc,
          description: `Automated ${count}-lead concurrency test (${svc}) #${idx + 1}`,
          simulateNotificationFailure: simulateNotifFailure,
        };
        return fetch("/api/leads", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-test-tools-secret": secret,
          },
          body: JSON.stringify(payload),
        }).then(async (res) => ({
          status: res.status,
          serviceCode: svc,
          body: await res.json(),
        }));
      });

      const results = await Promise.all(requests);
      let assignedCount = 0;
      let pendingCount = 0;
      let conflictCount = 0;
      let errorCount = 0;
      const providerHits: Record<string, number> = {};

      for (const r of results) {
        if (r.status === 201) {
          if (r.body.lead?.status === "ASSIGNED") {
            assignedCount++;
            for (const p of r.body.assignedProviders ?? []) {
              providerHits[p.providerName] = (providerHits[p.providerName] ?? 0) + 1;
            }
          } else if (r.body.lead?.status === "PENDING_ALLOCATION") {
            pendingCount++;
          }
        } else if (r.status === 409) {
          conflictCount++;
        } else {
          errorCount++;
        }
      }

      recordResult(
        actionLabel,
        errorCount === 0,
        `Assigned: ${assignedCount}, Pending: ${pendingCount}, Conflicts (409): ${conflictCount}, Errors: ${errorCount}`,
        {
          summary: { assignedCount, pendingCount, conflictCount, errorCount },
          providerDistributionThisRun: providerHits,
          sampleResponses: results.slice(0, 5),
        }
      );
      await loadOverview(secret);
    } catch (err) {
      recordResult(actionLabel, false, "Request batch failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function runWebhookSimulation(
    mode: "valid_success" | "valid_failed" | "duplicate" | "invalid_signature"
  ) {
    if (!secret) return;
    if (mode === "duplicate" && !lastWebhook) {
      recordResult(
        "Duplicate Webhook Replay",
        false,
        "Run 'Simulate Successful Payment' or 'Simulate Failed Payment' first to capture an eventId.",
        null
      );
      return;
    }

    const providerId =
      mode === "duplicate" ? lastWebhook!.providerId : selectedProviderId;
    if (!providerId) {
      recordResult("Webhook Simulation", false, "Select a provider first.", null);
      return;
    }

    const labels = {
      valid_success: "Simulate Successful Payment",
      valid_failed: "Simulate Failed Payment",
      duplicate: "Trigger Duplicate Webhook Event",
      invalid_signature: "Test Invalid Webhook Signature",
    };

    setBusyAction(labels[mode]);
    try {
      const res = await fetch("/api/test-tools/simulate-webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-test-tools-secret": secret,
        },
        body: JSON.stringify({
          mode,
          providerId,
          ...(mode === "duplicate" && lastWebhook
            ? {
                eventId: lastWebhook.eventId,
                externalPaymentId: lastWebhook.externalPaymentId,
              }
            : {}),
        }),
      });
      const json = await res.json();

      if (mode === "valid_success" || mode === "valid_failed") {
        if (json.eventId && json.externalPaymentId) {
          setLastWebhook({
            eventId: json.eventId,
            externalPaymentId: json.externalPaymentId,
            providerId,
          });
        }
      }

      const ok =
        mode === "invalid_signature"
          ? json.webhookHttpStatus === 401
          : res.ok && json.webhookHttpStatus === 200;

      recordResult(
        labels[mode],
        ok,
        `HTTP ${json.webhookHttpStatus ?? res.status} — ${
          json.webhookResponse?.status ?? json.webhookResponse?.outcome ?? json.error ?? "done"
        }`,
        json
      );
      await loadOverview(secret);
    } catch (err) {
      recordResult(labels[mode], false, "Simulation request failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleToggleProvider(provider: ProviderRow) {
    if (!secret) return;
    setBusyAction(`Toggle ${provider.name}`);
    try {
      const res = await fetch(`/api/test-tools/providers/${provider.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-test-tools-secret": secret,
        },
        body: JSON.stringify({ isActive: !provider.isActive }),
      });
      const json = await res.json();
      recordResult(
        `Toggle ${provider.name}`,
        res.ok,
        `${provider.name} is now ${json.isActive ? "ACTIVE" : "INACTIVE"}`,
        json
      );
      await loadOverview(secret);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRetryAllocation(leadId: string) {
    if (!secret) return;
    setBusyAction(`Retry Allocation ${leadId}`);
    try {
      const res = await fetch(`/api/leads/${leadId}/retry-allocation`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-test-tools-secret": secret,
        },
        body: JSON.stringify({ simulateNotificationFailure: false }),
      });
      const json = await res.json();
      recordResult(
        `Retry Allocation`,
        res.ok && json.lead?.status === "ASSIGNED",
        json.lead
          ? `Lead status: ${json.lead.status}${
              json.lead.pendingReason ? ` — ${json.lead.pendingReason}` : ""
            }`
          : json.error ?? "Retry finished",
        json
      );
      await loadOverview(secret);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRetryNotification(assignmentId: string) {
    if (!secret) return;
    setBusyAction(`Retry Notification ${assignmentId}`);
    try {
      const res = await fetch(`/api/assignments/${assignmentId}/retry-notification`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-test-tools-secret": secret,
        },
        body: JSON.stringify({ simulateFailure: false }),
      });
      const json = await res.json();
      recordResult(
        "Retry Notification",
        res.ok && json.notificationStatus === "SENT",
        `Notification status: ${json.notificationStatus ?? json.error} (retries: ${
          json.retryCount ?? 0
        })`,
        json
      );
      await loadOverview(secret);
    } finally {
      setBusyAction(null);
    }
  }

  if (!secret) {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-lg font-semibold text-slate-900">Protected Test Tools</h1>
        <p className="mt-1 text-sm text-slate-600">
          Enter the shared <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">TEST_TOOLS_SECRET</code>{" "}
          to unlock concurrency tests, payment webhook simulators, and recovery controls.
        </p>

        <form onSubmit={handleUnlock} className="mt-5 space-y-3">
          <input
            type="password"
            value={secretInput}
            onChange={(e) => setSecretInput(e.target.value)}
            placeholder="Enter TEST_TOOLS_SECRET"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
            required
          />
          {authError && <p className="text-xs text-red-600">{authError}</p>}
          <button
            type="submit"
            disabled={verifying}
            className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {verifying ? "Verifying..." : "Unlock Test Tools"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-5">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Prowider Test Tools</h1>
          <p className="mt-1 text-sm text-slate-600">
            Authenticated via <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">x-test-tools-secret</code>.{" "}
            <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">WEBHOOK_SECRET</code> stays
            server-side only.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => loadOverview(secret)}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Refresh Data
          </button>
          <button
            type="button"
            onClick={handleLock}
            className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-100"
          >
            Lock
          </button>
        </div>
      </div>

      {/* Action Controls */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Lead Generation & Concurrency Stress Tests */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-slate-900">
            1. Lead Generation &amp; Concurrency Tests
          </h2>

          <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="text-xs font-medium text-slate-600" htmlFor="sim-service">
              Service:
            </label>
            <select
              id="sim-service"
              value={serviceChoice}
              onChange={(e) => setServiceChoice(e.target.value as ServiceChoice)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            >
              <option value="SERVICE_1">Service 1</option>
              <option value="SERVICE_2">Service 2</option>
              <option value="SERVICE_3">Service 3</option>
              <option value="RANDOM">Mixed / Round-Robin</option>
            </select>

            <label className="flex items-center gap-1.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={simulateNotifFailure}
                onChange={(e) => setSimulateNotifFailure(e.target.checked)}
              />
              Simulate notification failure
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => runGenerateLeads(1)}
              className="rounded-md bg-slate-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Generate 1 Test Lead
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => runGenerateLeads(10)}
              className="rounded-md bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              Generate 10 Simultaneously
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => runGenerateLeads(20)}
              className="rounded-md bg-purple-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-purple-800 disabled:opacity-50"
            >
              Generate 20 Simultaneously
            </button>
          </div>
        </section>

        {/* Subscription & Webhook Simulators */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-slate-900">
            2. Subscription &amp; Webhook Simulator
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-medium text-slate-600" htmlFor="sim-provider">
              Target Provider:
            </label>
            <select
              id="sim-provider"
              value={selectedProviderId}
              onChange={(e) => setSelectedProviderId(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            >
              {overview?.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.leadsReceivedThisMonth}/{p.monthlyQuota})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => runWebhookSimulation("valid_success")}
              className="rounded-md bg-emerald-700 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              Simulate Successful Payment
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => runWebhookSimulation("valid_failed")}
              className="rounded-md bg-amber-600 px-3 py-2 text-sm font-medium text-white hover:bg-amber-700 disabled:opacity-50"
            >
              Simulate Failed Payment
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction) || !lastWebhook}
              onClick={() => runWebhookSimulation("duplicate")}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              Trigger Duplicate Webhook
            </button>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => runWebhookSimulation("invalid_signature")}
              className="rounded-md bg-red-700 px-3 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50"
            >
              Test Invalid Signature (401)
            </button>
          </div>

          {lastWebhook && (
            <p className="text-[11px] text-slate-500">
              Last captured eventId:{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5">{lastWebhook.eventId}</code>
            </p>
          )}
        </section>
      </div>

      {/* Live Result Card */}
      {(busyAction || lastResult) && (
        <section
          className={`rounded-lg border p-4 ${
            busyAction
              ? "border-slate-200 bg-white"
              : lastResult?.ok
              ? "border-emerald-200 bg-emerald-50"
              : "border-red-200 bg-red-50"
          }`}
        >
          {busyAction ? (
            <p className="text-sm font-medium text-slate-700">Running: {busyAction}...</p>
          ) : (
            lastResult && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">
                    {lastResult.action}{" "}
                    <span className="text-xs font-normal text-slate-600">
                      ({lastResult.timestamp})
                    </span>
                  </p>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                      lastResult.ok
                        ? "bg-emerald-200 text-emerald-900"
                        : "bg-red-200 text-red-900"
                    }`}
                  >
                    {lastResult.ok ? "OK" : "ERROR / REJECTED"}
                  </span>
                </div>
                <p className="text-sm text-slate-800">{lastResult.summary}</p>
                {lastResult.data !== null && (
                  <pre className="max-h-72 overflow-auto rounded bg-slate-900 p-3 text-xs text-slate-100">
                    {JSON.stringify(lastResult.data, null, 2)}
                  </pre>
                )}
              </div>
            )
          )}
        </section>
      )}

      {/* Provider Quotas Table */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3">
          <h2 className="text-base font-semibold text-slate-900">
            3. Live Provider Quotas &amp; Status
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <th className="px-4 py-2">Provider</th>
                <th className="px-4 py-2">Services</th>
                <th className="px-4 py-2">Quota</th>
                <th className="px-4 py-2">Received</th>
                <th className="px-4 py-2">Remaining</th>
                <th className="px-4 py-2">Active</th>
                <th className="px-4 py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview?.providers.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{p.name}</td>
                  <td className="px-4 py-2.5 text-slate-600">{p.services.join(", ")}</td>
                  <td className="px-4 py-2.5">{p.monthlyQuota}</td>
                  <td className="px-4 py-2.5 font-semibold">{p.leadsReceivedThisMonth}</td>
                  <td className="px-4 py-2.5">{p.remainingQuota}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        p.isActive
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-red-100 text-red-800"
                      }`}
                    >
                      {p.isActive ? "ACTIVE" : "INACTIVE"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => handleToggleProvider(p)}
                      className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium hover:bg-slate-50 disabled:opacity-50"
                    >
                      {p.isActive ? "Deactivate" : "Reactivate"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Pending Allocations & Failed Notifications */}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3">
            <h2 className="text-base font-semibold text-slate-900">
              4. Pending Lead Allocations ({overview?.pendingLeads.length ?? 0})
            </h2>
          </div>
          {overview && overview.pendingLeads.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">No pending lead allocations.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {overview?.pendingLeads.map((lead) => (
                <li key={lead.id} className="flex flex-wrap items-start justify-between gap-2 p-4">
                  <div className="space-y-1">
                    <p className="font-semibold text-slate-900">
                      {lead.customerName} &middot; {lead.serviceName} &middot; {lead.mobile}
                    </p>
                    <p className="text-amber-800">
                      Reason: {lead.pendingReason ?? "Unavailable providers"}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleRetryAllocation(lead.id)}
                    className="rounded bg-slate-900 px-2.5 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Retry Allocation
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3">
            <h2 className="text-base font-semibold text-slate-900">
              5. Failed Notifications ({overview?.failedNotifications.length ?? 0})
            </h2>
          </div>
          {overview && overview.failedNotifications.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">No failed notifications.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {overview?.failedNotifications.map((item) => (
                <li
                  key={item.assignmentId}
                  className="flex flex-wrap items-start justify-between gap-2 p-4"
                >
                  <div className="space-y-1">
                    <p className="font-semibold text-slate-900">
                      {item.providerName} &middot; {item.customerName} ({item.serviceCode})
                    </p>
                    <p className="text-red-700">
                      {item.notificationError ?? "Delivery failed"} (retries: {item.retryCount})
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleRetryNotification(item.assignmentId)}
                    className="rounded bg-slate-900 px-2.5 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Retry Notification
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Recent Webhook Audit Log */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3">
          <h2 className="text-base font-semibold text-slate-900">
            6. Recent Payment Webhook Audit Log
          </h2>
        </div>
        {overview && overview.webhookEvents.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">No webhook events logged yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                  <th className="px-4 py-2">Event ID</th>
                  <th className="px-4 py-2">Type</th>
                  <th className="px-4 py-2">Signature</th>
                  <th className="px-4 py-2">Outcome</th>
                  <th className="px-4 py-2">Processed At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview?.webhookEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-4 py-2 font-mono">{ev.eventId}</td>
                    <td className="px-4 py-2">{ev.eventType}</td>
                    <td className="px-4 py-2">
                      {ev.signatureValid ? "VALID" : "INVALID"}
                    </td>
                    <td className="px-4 py-2 font-semibold">{ev.outcome}</td>
                    <td className="px-4 py-2 text-slate-500">
                      {new Date(ev.processedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
