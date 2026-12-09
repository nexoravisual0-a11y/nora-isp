import type { Metadata } from "next";
import { Inter, Montserrat, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import DashboardLayout from "@/components/DashboardLayout";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  variable: "--font-jakarta",
  display: "swap",
});

const montserrat = Montserrat({
  subsets: ["latin"],
  weight: ["600", "700", "800", "900"],
  variable: "--font-montserrat",
  display: "swap",
});

export const metadata: Metadata = {
  title: "CARALE Comunicaciones · Internet de Fibra Óptica",
  description:
    "Internet de fibra óptica de alta velocidad para hogares, comercios y empresas. Consultá factibilidad, planes, pagos y atención inmediata con Caralita.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="es"
      className={`scroll-smooth ${inter.variable} ${plusJakartaSans.variable} ${montserrat.variable}`}
    >
      <body className="bg-slate-950 text-slate-100 font-sans min-h-screen antialiased selection:bg-cyan-500/30 selection:text-cyan-200">
        <DashboardLayout>{children}</DashboardLayout>
      </body>
    </html>
  );
}
