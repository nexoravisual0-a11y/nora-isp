"use client";

import React, { useMemo } from "react";
import { buildQrSvgPath, generateQrMatrix } from "@/lib/local-qr-svg";

interface LocalQrSvgProps {
  value: string;
  size?: number;
  title?: string;
  className?: string;
}

export default function LocalQrSvg({
  value,
  size = 68,
  title = "Código QR",
  className = "",
}: LocalQrSvgProps) {
  const { viewBoxSize, pathD } = useMemo(() => {
    const matrix = generateQrMatrix(value);
    return buildQrSvgPath(matrix, 2);
  }, [value]);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={title}
      className={className}
    >
      <title>{title}</title>
      <rect width={viewBoxSize} height={viewBoxSize} rx={1.5} fill="#ffffff" />
      <path d={pathD} fill="#050b18" />
    </svg>
  );
}
