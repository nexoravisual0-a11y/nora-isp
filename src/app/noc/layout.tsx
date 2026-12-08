import React from "react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, isNocSessionTokenValid } from "@/lib/noc-auth";
import NocAccessGate from "@/components/NocAccessGate";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "CARALE NOC Command · Consola Operativa ISPCube",
  description: "Consola operativa interna de monitoreo FTTH, cuadrillas y tickets sincronizados con ISPCube.",
  robots: { index: false, follow: false },
};

export default async function NocLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const isAuthenticated = isNocSessionTokenValid(sessionCookie);

  if (!isAuthenticated) {
    return <NocAccessGate />;
  }

  return (
    <div className="min-h-screen w-full bg-[#040a17] text-slate-100 antialiased selection:bg-cyan-500/35 selection:text-white">
      {children}
    </div>
  );
}
