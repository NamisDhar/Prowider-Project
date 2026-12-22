import Link from "next/link";

export default function HomePage() {
  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-2xl font-semibold text-slate-900">
          Prowider — Lead Generation &amp; Automatic Distribution System
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-600">
          PostgreSQL-backed lead distribution engine with transactional row-level locking
          (<code className="rounded bg-slate-100 px-1 py-0.5 text-xs">SELECT ... FOR UPDATE</code>),
          persistent round-robin rotation cursors, Server-Sent Events (SSE) live dashboard updates,
          and HMAC-SHA256 verified idempotent payment webhooks.
        </p>

        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            href="/request-service"
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Request Service
          </Link>
          <Link
            href="/dashboard"
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Provider Dashboard
          </Link>
          <Link
            href="/test-tools"
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            Test Tools (Protected)
          </Link>
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">
          Exact Lead Allocation Rules (3 Providers per Assigned Lead)
        </h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2 pr-4">Service</th>
                <th className="py-2 pr-4">Mandatory Provider(s)</th>
                <th className="py-2 pr-4">Round-Robin Pool</th>
                <th className="py-2">Quota Limit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              <tr>
                <td className="py-2.5 pr-4 font-medium">Service 1</td>
                <td className="py-2.5 pr-4">Provider 1 (1)</td>
                <td className="py-2.5 pr-4">2 from Providers 2, 3, 4</td>
                <td className="py-2.5">10 / month per provider</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">Service 2</td>
                <td className="py-2.5 pr-4">Provider 5 (1)</td>
                <td className="py-2.5 pr-4">2 from Providers 6, 7, 8</td>
                <td className="py-2.5">10 / month per provider</td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">Service 3</td>
                <td className="py-2.5 pr-4">Provider 1 &amp; Provider 4 (2)</td>
                <td className="py-2.5 pr-4">1 from Providers 2, 3, 5, 6, 7, 8</td>
                <td className="py-2.5">10 / month per provider</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-xs text-slate-500">
          If any mandatory provider is inactive/exhausted or insufficient rotational providers are
          available, leads are never partially assigned — they are persisted as{" "}
          <code className="rounded bg-slate-100 px-1 py-0.5">PENDING_ALLOCATION</code> with the
          exact reason for retry once capacity is restored.
        </p>
      </section>
    </div>
  );
}
