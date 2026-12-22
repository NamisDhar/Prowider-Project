"use client";

import { FormEvent, useState } from "react";
import { leadInputSchema } from "@/lib/validation";

interface AssignedProviderSummary {
  providerId: string;
  providerName: string;
  leadsReceivedThisMonth: number;
  monthlyQuota: number;
  remainingQuota: number;
  notificationStatus: string;
  notificationError: string | null;
}

interface LeadApiResponse {
  lead: {
    id: string;
    customerName: string;
    mobile: string;
    city: string;
    serviceCode: string;
    serviceName: string;
    description: string;
    status: "ASSIGNED" | "PENDING_ALLOCATION";
    pendingReason: string | null;
    createdAt: string;
  };
  assignedProviders: AssignedProviderSummary[];
}

export default function RequestServicePage() {
  const [customerName, setCustomerName] = useState("");
  const [mobile, setMobile] = useState("");
  const [city, setCity] = useState("");
  const [serviceCode, setServiceCode] = useState("");
  const [description, setDescription] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<LeadApiResponse | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setResult(null);
    setFieldErrors({});

    const parsed = leadInputSchema.safeParse({
      customerName,
      mobile,
      city,
      serviceCode,
      description,
    });

    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const [key, messages] of Object.entries(parsed.error.flatten().fieldErrors)) {
        if (messages && messages.length > 0) {
          nextErrors[key] =
            key === "serviceCode" ? "Please select a service type." : messages[0];
        }
      }
      setFieldErrors(nextErrors);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      const data = await res.json();

      if (!res.ok) {
        if (res.status === 409) {
          setErrorMessage(
            data.error ??
              "An enquiry for this service has already been submitted with this mobile number"
          );
        } else {
          setErrorMessage(data.error ?? "Unable to submit enquiry. Please try again.");
        }
        return;
      }

      setResult(data as LeadApiResponse);
      setCustomerName("");
      setMobile("");
      setCity("");
      setServiceCode("");
      setDescription("");
    } catch {
      setErrorMessage("Network error while submitting your enquiry.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-xl font-semibold text-slate-900">Request a Service</h1>
        <p className="mt-1 text-sm text-slate-600">
          Submit your requirement below. Eligible requests are automatically matched to 3 active
          providers.
        </p>

        <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="customerName"
              className="block text-sm font-medium text-slate-700"
            >
              Customer Name <span className="text-red-600">*</span>
            </label>
            <input
              id="customerName"
              name="customerName"
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="e.g. Aarav Sharma"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              required
            />
            {fieldErrors.customerName && (
              <p className="mt-1 text-xs text-red-600">{fieldErrors.customerName}</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="mobile" className="block text-sm font-medium text-slate-700">
                Mobile Number (10 digits) <span className="text-red-600">*</span>
              </label>
              <input
                id="mobile"
                name="mobile"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                value={mobile}
                onChange={(e) => setMobile(e.target.value.replace(/\D/g, "").slice(0, 10))}
                placeholder="9876543210"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                required
              />
              {fieldErrors.mobile && (
                <p className="mt-1 text-xs text-red-600">{fieldErrors.mobile}</p>
              )}
            </div>

            <div>
              <label htmlFor="city" className="block text-sm font-medium text-slate-700">
                City <span className="text-red-600">*</span>
              </label>
              <input
                id="city"
                name="city"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g. Mumbai"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                required
              />
              {fieldErrors.city && (
                <p className="mt-1 text-xs text-red-600">{fieldErrors.city}</p>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="serviceCode"
              className="block text-sm font-medium text-slate-700"
            >
              Service Type <span className="text-red-600">*</span>
            </label>
            <select
              id="serviceCode"
              name="serviceCode"
              value={serviceCode}
              onChange={(e) => setServiceCode(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              required
            >
              <option value="">-- Select a service --</option>
              <option value="SERVICE_1">Service 1</option>
              <option value="SERVICE_2">Service 2</option>
              <option value="SERVICE_3">Service 3</option>
            </select>
            {fieldErrors.serviceCode && (
              <p className="mt-1 text-xs text-red-600">{fieldErrors.serviceCode}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="description"
              className="block text-sm font-medium text-slate-700"
            >
              Description of Requirement <span className="text-red-600">*</span>
            </label>
            <textarea
              id="description"
              name="description"
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe what you need in a few words..."
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
              required
            />
            {fieldErrors.description && (
              <p className="mt-1 text-xs text-red-600">{fieldErrors.description}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "Submitting Enquiry..." : "Submit Enquiry"}
          </button>
        </form>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          <p className="font-semibold">Enquiry Rejected</p>
          <p className="mt-1">{errorMessage}</p>
        </div>
      )}

      {result && result.lead.status === "ASSIGNED" && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <p className="font-semibold">
            Enquiry Submitted &amp; ASSIGNED to {result.assignedProviders.length} Providers
          </p>
          <p className="mt-1 text-emerald-800">
            Lead ID: <code className="rounded bg-white px-1 py-0.5 text-xs">{result.lead.id}</code>{" "}
            &middot; {result.lead.serviceName} &middot; {result.lead.city}
          </p>
          <ul className="mt-3 space-y-1 text-xs">
            {result.assignedProviders.map((p) => (
              <li
                key={p.providerId}
                className="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-3 py-1.5"
              >
                <span className="font-medium">{p.providerName}</span>
                <span className="text-slate-600">
                  Quota: {p.leadsReceivedThisMonth}/{p.monthlyQuota} (Remaining:{" "}
                  {p.remainingQuota}) &middot; Notification:{" "}
                  <strong
                    className={
                      p.notificationStatus === "SENT" ? "text-emerald-700" : "text-amber-700"
                    }
                  >
                    {p.notificationStatus}
                  </strong>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {result && result.lead.status === "PENDING_ALLOCATION" && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">Enquiry Saved — PENDING_ALLOCATION</p>
          <p className="mt-1">
            Lead ID: <code className="rounded bg-white px-1 py-0.5 text-xs">{result.lead.id}</code>{" "}
            &middot; {result.lead.serviceName}
          </p>
          <p className="mt-2">
            <span className="font-medium">Reason:</span>{" "}
            {result.lead.pendingReason ?? "Required providers are currently unavailable."}
          </p>
          <p className="mt-1 text-xs text-amber-800">
            No partial assignment was made. An administrator can retry allocation from Test Tools
            once provider capacity is restored.
          </p>
        </div>
      )}
    </div>
  );
}
