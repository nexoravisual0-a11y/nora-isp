/**
 * Generador minimalista 100% local de matrices QR ISO/IEC 18004 (Modo Byte, ECC Nivel M, Versiones 1 a 10).
 * Sin dependencias ni llamadas a APIs externas; ideal para renderizar <svg> nítidos en cliente o servidor.
 */

// Tabla para ECC Nivel M (Versiones 1..10): [totalCodewords, ecCodewordsPerBlock, numBlocksGroup1, dataCwGroup1, numBlocksGroup2, dataCwGroup2]
const VERSION_M_SPECS: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [0, 0, 0, 0, 0, 0], // dummy v0
  [26, 10, 1, 16, 0, 0], // v1 (21x21)
  [44, 16, 1, 28, 0, 0], // v2 (25x25)
  [70, 26, 1, 44, 0, 0], // v3 (29x29)
  [100, 18, 2, 32, 0, 0], // v4 (33x33)
  [134, 24, 2, 43, 0, 0], // v5 (37x37)
  [172, 16, 4, 27, 0, 0], // v6 (41x41)
  [196, 18, 4, 31, 0, 0], // v7 (45x45)
  [242, 22, 2, 38, 2, 39], // v8 (49x49)
  [292, 22, 3, 36, 2, 37], // v9 (53x53)
  [346, 26, 4, 43, 1, 44], // v10 (57x57)
];

const ALIGNMENT_CENTERS: ReadonlyArray<readonly number[]> = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// GF(256) con polinomio primitivo 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data: Uint8Array, ecDegree: number): Uint8Array {
  const gen = rsGeneratorPoly(ecDegree);
  const rem = new Uint8Array(ecDegree);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecDegree - 1] = 0;
    for (let j = 0; j < ecDegree; j++) {
      rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function selectVersion(byteLength: number): number {
  for (let v = 1; v <= 10; v++) {
    const [, , b1, d1, b2, d2] = VERSION_M_SPECS[v];
    const dataCapacityBytes = b1 * d1 + b2 * d2;
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    const maxPayloadBytes = Math.floor((dataCapacityBytes * 8 - headerBits) / 8);
    if (byteLength <= maxPayloadBytes) return v;
  }
  throw new Error("Texto demasiado largo para QR local (máx. versión 10).");
}

function encodeCodewords(bytes: Uint8Array, version: number): Uint8Array {
  const [totalCw, ecPerBlock, b1, d1, b2, d2] = VERSION_M_SPECS[version];
  const totalDataCw = b1 * d1 + b2 * d2;
  const bits: number[] = [];

  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Modo Byte = 0100
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }

  // Terminador (hasta 4 ceros)
  const maxDataBits = totalDataCw * 8;
  const terminator = Math.min(4, maxDataBits - bits.length);
  pushBits(0, terminator);

  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const dataBytes = new Uint8Array(totalDataCw);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i + b];
    dataBytes[byteIdx++] = val;
  }

  const padBytes = [0xec, 0x11];
  let padToggle = 0;
  while (byteIdx < totalDataCw) {
    dataBytes[byteIdx++] = padBytes[padToggle % 2];
    padToggle++;
  }

  // Dividir en bloques y calcular ECC Reed-Solomon
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < b1; i++) {
    const blk = dataBytes.slice(offset, offset + d1);
    offset += d1;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeRemainder(blk, ecPerBlock));
  }
  for (let i = 0; i < b2; i++) {
    const blk = dataBytes.slice(offset, offset + d2);
    offset += d2;
    dataBlocks.push(blk);
    ecBlocks.push(rsComputeRemainder(blk, ecPerBlock));
  }

  // Intercalar bloques
  const result = new Uint8Array(totalCw);
  let outIdx = 0;
  const maxDataBlockLen = Math.max(d1, d2);
  for (let col = 0; col < maxDataBlockLen; col++) {
    for (const blk of dataBlocks) {
      if (col < blk.length) result[outIdx++] = blk[col];
    }
  }
  for (let col = 0; col < ecPerBlock; col++) {
    for (const blk of ecBlocks) {
      result[outIdx++] = blk[col];
    }
  }

  return result;
}

function computeFormatBits(eccLevelBits: number, mask: number): number {
  const data = (eccLevelBits << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) {
      rem ^= 0x1f25 << (i - 12);
    }
  }
  return (version << 12) | rem;
}

function applyMaskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function drawFormatModules(modules: boolean[][], isFunc: boolean[][], size: number, mask: number): void {
  // Nivel M en ISO/IEC 18004 = 00 (L=01, M=00, Q=11, H=10)
  const bits = computeFormatBits(0b00, mask);

  const setModule = (r: number, c: number, dark: boolean) => {
    modules[r][c] = dark;
    isFunc[r][c] = true;
  };

  // Primera copia (arriba-izquierda): bit 14 en (8,0) ... bit 0 en (0,8)
  for (let i = 0; i <= 5; i++) setModule(8, i, ((bits >>> (14 - i)) & 1) !== 0);
  setModule(8, 7, ((bits >>> 8) & 1) !== 0);
  setModule(8, 8, ((bits >>> 7) & 1) !== 0);
  setModule(7, 8, ((bits >>> 6) & 1) !== 0);
  for (let i = 0; i <= 5; i++) setModule(5 - i, 8, ((bits >>> (5 - i)) & 1) !== 0);

  // Segunda copia: vertical abajo-izquierda (bits 14..8) y horizontal arriba-derecha (bits 7..0)
  for (let i = 0; i < 7; i++) setModule(size - 1 - i, 8, ((bits >>> (14 - i)) & 1) !== 0);
  setModule(size - 8, 8, true); // dark module fijo
  for (let i = 0; i < 8; i++) setModule(8, size - 8 + i, ((bits >>> (7 - i)) & 1) !== 0);
}

function penaltyScore(modules: boolean[][]): number {
  const size = modules.length;
  let score = 0;

  // Regla 1: corridas >= 5
  const scoreLine = (getCell: (i: number) => boolean) => {
    let runColor = getCell(0);
    let runLen = 1;
    for (let i = 1; i < size; i++) {
      const c = getCell(i);
      if (c === runColor) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = c;
        runLen = 1;
      }
    }
  };

  for (let r = 0; r < size; r++) scoreLine((c) => modules[r][c]);
  for (let c = 0; c < size; c++) scoreLine((r) => modules[r][c]);

  // Regla 2: bloques 2x2
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  return score;
}

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version = selectVersion(bytes.length);
  const size = version * 4 + 17;

  const baseModules: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const isFunc: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    baseModules[r][c] = dark;
    isFunc[r][c] = true;
  };

  // Patrones de búsqueda (3 esquinas) + separadores blancos
  const drawFinder = (topR: number, leftC: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const rr = topR + dr;
        const cc = leftC + dc;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(rr, cc, inOuter && (onBorder || inCore));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Líneas de sincronismo
  for (let i = 8; i < size - 8; i++) {
    if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
    if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
  }

  // Patrones de alineación
  const centers = ALIGNMENT_CENTERS[version];
  for (const cr of centers) {
    for (const cc of centers) {
      if (isFunc[cr][cc]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(cr + dr, cc + dc, dist !== 1);
        }
      }
    }
  }

  // Reservar módulos de formato
  drawFormatModules(baseModules, isFunc, size, 0);

  // Información de versión si v >= 7
  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(b, a, bit);
      setFunc(a, b, bit);
    }
  }

  // Colocar bits de datos en zigzag
  const codewords = encodeCodewords(bytes, version);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? size - 1 - vert : vert;
        if (!isFunc[r][c]) {
          let dark = false;
          if (bitIdx < totalBits) {
            dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) !== 0;
            bitIdx++;
          }
          baseModules[r][c] = dark;
        }
      }
    }
  }

  // Elegir la mejor máscara (0..7)
  let bestMask = 0;
  let bestScore = Infinity;
  let bestMatrix: boolean[][] = baseModules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row) => [...row]);
    const funcCopy = isFunc.map((row) => [...row]);

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!funcCopy[r][c] && applyMaskCondition(mask, r, c)) {
          candidate[r][c] = !candidate[r][c];
        }
      }
    }

    drawFormatModules(candidate, funcCopy, size, mask);
    const sc = penaltyScore(candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }

  void bestMask;
  return bestMatrix;
}

export function buildQrSvgPath(matrix: boolean[][], margin = 2): { viewBoxSize: number; pathD: string } {
  const size = matrix.length;
  const viewBoxSize = size + margin * 2;
  const segments: string[] = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) {
        const x = c + margin;
        const y = r + margin;
        segments.push(`M${x} ${y}h1v1h-1z`);
      }
    }
  }

  return {
    viewBoxSize,
    pathD: segments.join(""),
  };
}
