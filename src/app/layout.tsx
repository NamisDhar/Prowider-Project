import Link from "next/link";
import type { Metadata } from "next";
import { Navbar } from "@/components/Navbar";
import "./globals.css";

export const metadata: Metadata = {
  title: "Prowider — Lead Generation & Automatic Distribution System",
  description:
    "Full-stack lead generation, concurrency-safe round-robin distribution, SSE dashboard, and HMAC-verified payment webhooks.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <Navbar />
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
        <footer className="mt-12 border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-500">
          Prowider Lead Distribution System &middot;{" "}
          <Link href="/dashboard" className="underline hover:text-slate-700">
            Dashboard
          </Link>{" "}
          &middot;{" "}
          <Link href="/request-service" className="underline hover:text-slate-700">
            Request Service
          </Link>{" "}
          &middot;{" "}
          <Link href="/test-tools" className="underline hover:text-slate-700">
            Test Tools
          </Link>
        </footer>
      </body>
    </html>
  );
}
