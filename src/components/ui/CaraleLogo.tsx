import React from "react";

/**
 * Logo oficial de CARALE Comunicaciones renderizado directamente desde `public/logo-carale.png`.
 */
export function CaraleLogo({
  className = "h-9 w-auto object-contain rounded-md",
}: {
  className?: string;
}) {
  return (
    <img
      src="/logo-carale.png"
      alt="CARALE Comunicaciones"
      className={`block shrink-0 object-contain rounded-md ${className}`}
    />
  );
}

export function CaraleBrand({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const imgClasses =
    size === "lg"
      ? "h-11 sm:h-12 w-auto object-contain rounded-lg"
      : size === "sm"
      ? "h-9 w-auto object-contain rounded-md"
      : "h-10 w-auto object-contain rounded-md";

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
      <div className="relative flex items-center justify-center rounded-xl overflow-hidden bg-[#001760] border border-violet-400/35 shadow-lg shadow-[#5B21B6]/35 group-hover:border-cyan-300/60 transition-all duration-300 shrink-0">
        <CaraleLogo className={imgClasses} />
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
