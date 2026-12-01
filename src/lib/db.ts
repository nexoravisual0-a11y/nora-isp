import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

export const isDemoMode =
  process.env.DEMO_MODE === "true" ||
  process.env.NEXT_PUBLIC_DEMO_MODE === "true" ||
  process.env.NEXT_PUBLIC_MOCK_DATA === "true" ||
  !process.env.DATABASE_URL ||
  process.env.DATABASE_URL.includes("mock");

if (!process.env.DATABASE_URL && !isDemoMode) {
  console.warn("⚠️ DATABASE_URL no está definida en las variables de entorno.");
}

// Cliente Neon Postgres con fallback seguro si se ejecuta en modo demo/sin DATABASE_URL
export const sql: NeonQueryFunction<false, false> = isDemoMode
  ? (((() => Promise.resolve([])) as unknown) as NeonQueryFunction<false, false>)
  : neon(process.env.DATABASE_URL || "");
