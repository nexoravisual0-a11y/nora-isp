import React from "react";

/**
 * Monograma oficial de CARALE INTERNET:
 * - Letra "A" geométrica redondeada en blanco
 * - Arco curvo hacia arriba abrazando la base de la "A"
 * - Dos ondas concéntricas de señal Wi-Fi sobre el vértice
 */
export function CaraleLogo({ className = "h-8 w-8 text-white" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`block shrink-0 ${className}`}
      aria-hidden="true"
    >
      {/* Onda Wi-Fi superior externa */}
      <path
        d="M30 20C41 10 59 10 70 20"
        stroke="currentColor"
        strokeWidth="6.2"
        strokeLinecap="round"
      />
      {/* Onda Wi-Fi superior interna */}
      <path
        d="M38 29C45 23 55 23 62 29"
        stroke="currentColor"
        strokeWidth="6.2"
        strokeLinecap="round"
      />
      {/* Letra "A" geométrica redondeada */}
      <path
        d="M32 72L47.8 39.2C48.7 37.3 51.3 37.3 52.2 39.2L68 72"
        stroke="currentColor"
        strokeWidth="7.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Barra transversal redondeada de la "A" */}
      <path
        d="M38.5 60.5H61.5"
        stroke="currentColor"
        strokeWidth="6.6"
        strokeLinecap="round"
      />
      {/* Arco curvo hacia arriba que abraza la base de la "A" */}
      <path
        d="M17 65C29 88 71 88 83 65"
        stroke="currentColor"
        strokeWidth="6.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CaraleBrand({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const badgeClasses =
    size === "lg"
      ? "h-12 w-12 sm:h-[52px] sm:w-[52px] rounded-2xl p-2"
      : size === "sm"
      ? "h-10 w-10 rounded-xl p-1.5"
      : "h-11 w-11 rounded-xl p-1.5";

  const logoClasses =
    size === "lg"
      ? "h-8 w-8 sm:h-9 sm:w-9 text-white"
      : size === "sm"
      ? "h-7 w-7 text-white"
      : "h-7 w-7 text-white";

  const titleClasses =
    size === "lg"
      ? "text-2xl sm:text-[26px]"
      : size === "sm"
      ? "text-lg"
      : "text-xl";

  const subClasses =
    size === "lg"
      ? "text-[10px] sm:text-[11px]"
      : size === "sm"
      ? "text-[9px]"
      : "text-[9.5px]";

  return (
    <div className="flex items-center gap-3.5 group shrink-0">
      <div
        className={`relative flex items-center justify-center bg-gradient-to-br from-[#5B21B6] via-[#7C3AED] to-[#2563EB] border border-violet-300/35 shadow-lg shadow-[#5B21B6]/35 group-hover:shadow-[#7C3AED]/50 group-hover:border-cyan-300/60 transition-all duration-300 shrink-0 ${badgeClasses}`}
      >
        <div className="absolute inset-0 rounded-[inherit] bg-gradient-to-tr from-transparent via-white/5 to-cyan-300/20 pointer-events-none" />
        <CaraleLogo className={`${logoClasses} relative z-10 drop-shadow-[0_1px_6px_rgba(15,23,42,0.35)]`} />
      </div>
      <div className="flex flex-col leading-none">
        <span
          className={`font-brand font-black tracking-[0.16em] text-white uppercase leading-none group-hover:text-violet-100 transition-colors ${titleClasses}`}
        >
          CARALE
        </span>
        <span
          className={`font-brand font-bold tracking-[0.26em] text-sky-200/95 uppercase mt-1 leading-none ${subClasses}`}
        >
          INTERNET
        </span>
      </div>
    </div>
  );
}

export default CaraleLogo;
