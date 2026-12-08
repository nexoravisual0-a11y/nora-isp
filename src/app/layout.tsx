import type { Metadata } from "next";
import "./globals.css";
import DashboardLayout from "@/components/DashboardLayout";

export const metadata: Metadata = {
  title: "CARALE Comunicaciones · Internet de Fibra Óptica",
  description:
    "Internet de fibra óptica de alta velocidad para hogares y comercios. Consultá cobertura, planes, pagos y atención inmediata con Caralita.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className="scroll-smooth">
      <body className="bg-slate-950 text-slate-100 min-h-screen antialiased selection:bg-cyan-500/30 selection:text-cyan-200">
        <DashboardLayout>{children}</DashboardLayout>
      </body>
    </html>
  );
}
