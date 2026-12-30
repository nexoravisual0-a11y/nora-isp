import ExcelJS from "exceljs";
import * as XLSX from "xlsx";

export type CellColorSemantic = "verde" | "amarillo" | "rojo" | "otro" | null;
export type DocVisibility = "public" | "internal" | "mixed";

export interface ExtractedCell {
  col: number; // 1-based
  colLetter: string;
  address: string;
  text: string;
  bold: boolean;
  fillHex: string | null;
  colorSemantic: CellColorSemantic;
}

export interface NormalizedEntityDraft {
  sheetName: string;
  rowNumber: number;
  entityName: string;
  aliases: string[];
  fields: Record<string, string>;
  contacts: string[];
  phones: string[];
  extraNotes: Array<{ cell: string; text: string }>;
  colorSemantics: Array<{ color: Exclude<CellColorSemantic, null>; meaning: string; cell: string }>;
  hasBold: boolean;
  visibility: DocVisibility;
  publicLines: string[];
  internalLines: string[];
  warnings: string[];
}

export interface ReconciliationSummary {
  headline: string;
  sheetNames: string[];
  totalRowsScanned: number;
  entitiesCount: number;
  completeCount: number;
  incompleteCount: number;
  extraNotesCount: number;
  internalItemsCount: number;
  publicItemsCount: number;
  colorLegend: Array<{ color: Exclude<CellColorSemantic, null>; meaning: string; count: number }>;
  ambiguities: string[];
}

export interface SpreadsheetIngestionDraft {
  fileName: string;
  suggestedTitle: string;
  sourceType: "xlsx" | "xls" | "csv";
  recommendedVisibility: DocVisibility;
  publicContent: string;
  internalContent: string;
  entities: NormalizedEntityDraft[];
  reconciliation: ReconciliationSummary;
}

const COLOR_MEANINGS: Record<Exclude<CellColorSemantic, null>, string> = {
  verde: "Acceso directo / sin trámite previo",
  amarillo: "Requiere aviso o anticipación previa",
  rojo: "Restricción o atención especial",
  otro: "Resaltado en planilla (revisar criterio)",
};

const INTERNAL_NOTE_PATTERNS = [
  /suele\s+quejarse/i,
  /quej[ao]/i,
  /habla\s+directo/i,
  /directo\s+con/i,
  /\bpulpo\b/i,
  /no\s+llamar/i,
  /complicad[oa]/i,
  /enojad[oa]/i,
  /avisar\s+antes/i,
  /aviso\s+previo/i,
  /tr[aá]mite/i,
  /solo\s+whatsapp/i,
  /\bllaves?\b/i,
  /portero|encargad[oa]|administrador|consorcio/i,
  /terraza|azotea|techo|subida|acceso/i,
  /interno|privado|confidencial/i,
  /\bdni\b|\bcuit\b|\bcuil\b|clave|contrase[ñn]a|\bpin\b/i,
];

const PUBLIC_SAFE_HEADER_PATTERNS = [
  /horario|atenci[oó]n|aviso|regla|plan|precio|tarifa|velocidad|promoci[oó]n|promo|cobertura|servicio|barrio|zona|direcci[oó]n|calle|edificio|torre|lote|manzana|\bmz\b|\bmza\b|usuario|c[oó]digo|alias|sucursal|canal/i,
];

const SENSITIVE_INTERNAL_ONLY_PATTERNS = [
  /suele\s+quejarse/i,
  /quej[ao]/i,
  /habla\s+directo/i,
  /directo\s+con/i,
  /\bpulpo\b/i,
  /no\s+llamar/i,
  /complicad[oa]/i,
  /enojad[oa]/i,
  /interno|privado|confidencial/i,
  /\bdni\b|\bcuit\b|\bcuil\b|clave|contrase[ñn]a|\bpin\b/i,
];

const INTERNAL_HEADER_PATTERNS = [
  /admin|encargad|portero|contacto|tel[eé]fono|cel|whatsapp|mail|correo|nota|observaci[oó]n|comentario|llave|acceso|interno|pulpo|responsable/i,
];

const PHONE_REGEX =
  /(?:\+?54\s*9?\s*)?(?:\(?0?11\)?|\(?15\)?|\(?\d{2,4}\)?)(?:[\s.-]*\d{3,4}){2}/g;

export function normalizeHeaderKey(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

export function isPhoneHeader(header: string): boolean {
  const norm = normalizeHeaderKey(header);
  if (!norm) return false;
  return /^(?:CEL DE CONTACTO|CELULAR(?: DE CONTACTO)?|TELEFONO(?: DE CONTACTO)?|TEL(?:EFONO)?|WHATSAPP|WSP|MOVIL|CEL|NRO(?: DE)? (?:CONTACTO|TELEFONO|CELULAR))$/.test(
    norm
  ) || /\b(?:CEL DE CONTACTO|CELULAR|TELEFONO|WHATSAPP|WSP|MOVIL)\b/.test(norm);
}

export function normalizeArgentinePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8) return raw.replace(/\s+/g, " ").trim();
  if (digits.startsWith("549") && digits.length >= 12) return digits;
  if (digits.startsWith("54") && digits.length === 12) return `549${digits.slice(2)}`;
  if (digits.startsWith("011") && digits.length === 11) return `549${digits.slice(1)}`;
  if (digits.startsWith("11") && digits.length === 10) return `549${digits}`;
  if (digits.startsWith("15") && digits.length === 10) return `54911${digits.slice(2)}`;
  if (digits.length === 8) return `54911${digits}`;
  if (digits.length === 10) return `549${digits}`;
  return digits;
}

export function colNumberToLetter(col: number): string {
  let n = col;
  let letters = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters || "A";
}

/**
 * Clasifica un color hex RGB/ARGB en una semántica de campo (verde, amarillo, rojo, otro).
 */
export function classifyHexColor(rawHex: string | null | undefined): CellColorSemantic {
  if (!rawHex) return null;
  let hex = rawHex.replace(/^#/, "").trim().toUpperCase();
  if (hex.length === 8) {
    // ARGB -> ignorar si alpha es 00 (transparente)
    if (hex.startsWith("00")) return null;
    hex = hex.slice(2);
  }
  if (hex.length !== 6 || !/^[0-9A-F]{6}$/.test(hex)) return null;

  // Ignorar blanco, negro y grises neutros (fondos estándar o encabezados grises)
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max - min < 22) return null; // blanco, negro o gris

  // Verde: canal G claramente dominante
  if (g >= 110 && g > r + 18 && g > b + 18) {
    return "verde";
  }

  // Amarillo / Ámbar (incluye amarillos pastel de Excel/Sheets como #FFF2CC)
  if (r >= 180 && g >= 150 && Math.abs(r - g) <= 95 && r - b >= 35 && g - b >= 25) {
    return "amarillo";
  }

  // Rojo / Rosa fuerte: R claramente dominante
  if (r >= 150 && r > g + 35 && r > b + 35) {
    return "rojo";
  }

  return "otro";
}

function cellValueToString(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "string") return val.trim();
  if (typeof val === "number" || typeof val === "boolean") return String(val).trim();
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === "object") {
    const obj = val as Record<string, unknown>;
    if (typeof obj.text === "string") return obj.text.trim();
    if (typeof obj.result === "string" || typeof obj.result === "number") return String(obj.result).trim();
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text) : ""))
        .join("")
        .trim();
    }
    if (typeof obj.hyperlink === "string" && typeof obj.text === "string") {
      return obj.text.trim();
    }
  }
  return String(val).trim();
}

function extractExcelJsFillHex(cell: ExcelJS.Cell): string | null {
  const fill = cell.fill;
  if (!fill || fill.type !== "pattern") return null;
  if (fill.pattern === "none") return null;
  const fg = fill.fgColor;
  if (fg?.argb) return fg.argb;
  const bg = fill.bgColor;
  if (bg?.argb) return bg.argb;
  return null;
}

interface ParsedSheetGrid {
  sheetName: string;
  rows: Array<{ rowNumber: number; cells: ExtractedCell[] }>;
}

async function parseXlsxWithExcelJS(buffer: Buffer): Promise<ParsedSheetGrid[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]);

  const sheets: ParsedSheetGrid[] = [];

  workbook.eachSheet((worksheet) => {
    const rows: Array<{ rowNumber: number; cells: ExtractedCell[] }> = [];
    const rowCount = worksheet.rowCount;
    const colCount = Math.max(worksheet.columnCount, 1);

    for (let r = 1; r <= rowCount; r++) {
      const row = worksheet.getRow(r);
      const cells: ExtractedCell[] = [];
      let hasAnyContent = false;

      // Recorrer hasta el máximo real de columnas usadas en la fila o en la hoja (sin cortar columnas finales)
      let maxCellColInRow = 0;
      row.eachCell({ includeEmpty: false }, (_cell, colNumber) => {
        if (colNumber > maxCellColInRow) maxCellColInRow = colNumber;
      });
      const maxCol = Math.max(colCount, row.cellCount || 0, maxCellColInRow);
      for (let c = 1; c <= maxCol; c++) {
        const cell = row.getCell(c);
        const text = cellValueToString(cell.value);
        const fillHex = extractExcelJsFillHex(cell);
        const colorSemantic = classifyHexColor(fillHex);
        const bold = Boolean(cell.font?.bold);

        if (text || colorSemantic) {
          if (text) hasAnyContent = true;
          const colLetter = colNumberToLetter(c);
          cells.push({
            col: c,
            colLetter,
            address: `${colLetter}${r}`,
            text,
            bold,
            fillHex,
            colorSemantic,
          });
        }
      }

      if (hasAnyContent) {
        rows.push({ rowNumber: r, cells });
      }
    }

    if (rows.length > 0) {
      sheets.push({ sheetName: worksheet.name || "Hoja 1", rows });
    }
  });

  return sheets;
}

function parseXlsWithSheetJS(buffer: Buffer): ParsedSheetGrid[] {
  const workbook = XLSX.read(buffer, { type: "buffer", cellStyles: true });
  const sheets: ParsedSheetGrid[] = [];

  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    if (!ws || !ws["!ref"]) continue;
    const range = XLSX.utils.decode_range(ws["!ref"]);
    const rows: Array<{ rowNumber: number; cells: ExtractedCell[] }> = [];

    for (let r = range.s.r; r <= range.e.r; r++) {
      const cells: ExtractedCell[] = [];
      let hasAnyContent = false;

      for (let c = range.s.c; c <= range.e.c; c++) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr] as (XLSX.CellObject & { s?: { fgColor?: { rgb?: string }; fill?: { fgColor?: { rgb?: string } }; font?: { bold?: boolean } } }) | undefined;
        if (!cell) continue;
        const text = cell.w ? String(cell.w).trim() : cellValueToString(cell.v);
        const fillHex = cell.s?.fill?.fgColor?.rgb || cell.s?.fgColor?.rgb || null;
        const colorSemantic = classifyHexColor(fillHex);
        const bold = Boolean(cell.s?.font?.bold);

        if (text || colorSemantic) {
          if (text) hasAnyContent = true;
          const colNum = c + 1;
          const colLetter = colNumberToLetter(colNum);
          cells.push({
            col: colNum,
            colLetter,
            address: `${colLetter}${r + 1}`,
            text,
            bold,
            fillHex,
            colorSemantic,
          });
        }
      }

      if (hasAnyContent) {
        rows.push({ rowNumber: r + 1, cells });
      }
    }

    if (rows.length > 0) {
      sheets.push({ sheetName: sheetName || "Hoja 1", rows });
    }
  }

  return sheets;
}

function isLikelyHeaderRow(cells: ExtractedCell[]): boolean {
  const nonEmpty = cells.filter((c) => c.text.length > 0);
  if (nonEmpty.length < 2) return false;
  const headerKeywords =
    /torre|edificio|lote|manzana|\bmz\b|\bmza\b|sitio|nodo|usuario|c[oó]digo|nombre|admin|contacto|tel[eé]fono|\btel\b|cel|whatsapp|wsp|direcci[oó]n|calle|nota|observaci[oó]n|horario|aviso|plan|zona|barrio|encargad|mail|correo|estado/i;
  const matches = nonEmpty.filter((c) => headerKeywords.test(c.text) || isPhoneHeader(c.text)).length;
  const mostlyShortText = nonEmpty.every((c) => c.text.length <= 45 && !PHONE_REGEX.test(c.text));
  return matches >= 1 && mostlyShortText;
}

/**
 * Infiere un rótulo semántico por contenido cuando la planilla no trae encabezado claro.
 */
function inferFieldLabelFromContent(text: string, fallback: string): string {
  if (/\bDKT\s*0?\d{1,2}\b/i.test(text)) return "Usuario";
  if (/\b(torre|edificio)\s*[a-z0-9]/i.test(text)) return "Torre / Edificio";
  if (/\b(manzana|mz|mza)\s*[a-z0-9]/i.test(text)) return "Manzana";
  if (/\blote\s*[a-z0-9]/i.test(text)) return "Lote";
  if (/\b(\d{1,2}\s*(?:a|-|hs|:\d{2})|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado)\b/i.test(text)) return "Horario";
  if (PHONE_REGEX.test(text)) return "Teléfono";
  return fallback;
}

/**
 * Genera alias cruzados automáticos para códigos de torres (DKT01..DKT11),
 * TORRE 1..N, MANZANA/LOTE y EDIFICIO.
 */
export function extractEntityAliases(fields: Record<string, string>, entityName: string): string[] {
  const aliases = new Set<string>();
  const candidates = [entityName, ...Object.values(fields)].filter(Boolean);

  let detectedManzana: string | null = null;
  let detectedLote: string | null = null;

  for (const [k, v] of Object.entries(fields)) {
    if (/manzana|\bmz\b|\bmza\b/i.test(k) && v) {
      detectedManzana = v.replace(/^(manzana|mz\.?|mza\.?)\s*/i, "").trim();
    }
    if (/lote/i.test(k) && v) {
      detectedLote = v.replace(/^lote\s*/i, "").trim();
    }
  }

  for (const raw of candidates) {
    const dktMatch = raw.match(/\bDKT\s*0?(\d{1,2})\b/i);
    if (dktMatch) {
      const num = parseInt(dktMatch[1], 10);
      if (num >= 1 && num <= 99) {
        const padded = String(num).padStart(2, "0");
        aliases.add(`DKT${padded}`);
        aliases.add(`Torre ${num}`);
        if (num < 10) aliases.add(`Torre ${padded}`);
        aliases.add(`Torres del Doke Torre ${num}`);
      }
    }

    const torreMatch = raw.match(/\bTORRE\s*0?(\d{1,2})\b/i);
    if (torreMatch) {
      const num = parseInt(torreMatch[1], 10);
      if (num >= 1 && num <= 99) {
        const padded = String(num).padStart(2, "0");
        aliases.add(`Torre ${num}`);
        if (num < 10) aliases.add(`Torre ${padded}`);
        if (/doke/i.test(raw)) {
          aliases.add(`DKT${padded}`);
          aliases.add(`Torres del Doke Torre ${num}`);
        }
      }
    }

    const mzInline = raw.match(/\b(?:manzana|mz\.?|mza\.?)\s*([a-z0-9]+)\b/i);
    if (mzInline && !detectedManzana) detectedManzana = mzInline[1];
    const loteInline = raw.match(/\blote\s*([a-z0-9]+)\b/i);
    if (loteInline && !detectedLote) detectedLote = loteInline[1];
  }

  if (detectedManzana && detectedLote) {
    aliases.add(`Manzana ${detectedManzana} Lote ${detectedLote}`);
    aliases.add(`Mz ${detectedManzana} Lote ${detectedLote}`);
    aliases.add(`Lote ${detectedLote} Manzana ${detectedManzana}`);
  } else if (detectedManzana) {
    aliases.add(`Manzana ${detectedManzana}`);
    aliases.add(`Mz ${detectedManzana}`);
  } else if (detectedLote) {
    aliases.add(`Lote ${detectedLote}`);
  }

  return Array.from(aliases);
}

export const extractTowerAliases = extractEntityAliases;

function extractPhonesAndRemainder(
  text: string,
  treatAsPhoneColumn = false
): { phones: string[]; remainder: string; wasMixed: boolean } {
  const matches = text.match(PHONE_REGEX);
  if (!matches || matches.length === 0) {
    if (treatAsPhoneColumn) {
      const digitsOnly = text.replace(/\D/g, "");
      if (digitsOnly.length >= 8 && digitsOnly.length <= 15) {
        return {
          phones: [normalizeArgentinePhone(digitsOnly)],
          remainder: "",
          wasMixed: false,
        };
      }
    }
    return { phones: [], remainder: text.trim(), wasMixed: false };
  }
  const phones = Array.from(new Set(matches.map((m) => normalizeArgentinePhone(m))));
  let remainder = text;
  for (const m of matches) {
    remainder = remainder.replace(m, " ");
  }
  remainder = remainder.replace(/[-–—/|:;()]+/g, " ").replace(/\s+/g, " ").trim();
  const wasMixed = remainder.length >= 2 && phones.length > 0;
  return { phones, remainder, wasMixed };
}

function isInternalText(header: string, value: string): boolean {
  if (INTERNAL_NOTE_PATTERNS.some((re) => re.test(value))) return true;
  if (INTERNAL_HEADER_PATTERNS.some((re) => re.test(header))) return true;
  if (PHONE_REGEX.test(value)) return true;
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(value)) return true;
  return false;
}

function isPublicSafeHeader(header: string): boolean {
  return PUBLIC_SAFE_HEADER_PATTERNS.some((re) => re.test(header));
}

function normalizeSheet(sheet: ParsedSheetGrid): {
  entities: NormalizedEntityDraft[];
  ambiguities: string[];
  colorCounts: Record<Exclude<CellColorSemantic, null>, number>;
} {
  const entities: NormalizedEntityDraft[] = [];
  const ambiguities: string[] = [];
  const colorCounts: Record<Exclude<CellColorSemantic, null>, number> = {
    verde: 0,
    amarillo: 0,
    rojo: 0,
    otro: 0,
  };

  if (sheet.rows.length === 0) {
    return { entities, ambiguities, colorCounts };
  }

  // Detectar fila de encabezados (en las primeras 5 filas)
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(sheet.rows.length, 5); i++) {
    if (isLikelyHeaderRow(sheet.rows[i].cells)) {
      headerRowIdx = i;
      break;
    }
  }

  const headerMap = new Map<number, string>();
  let maxHeaderCol = 0;

  if (headerRowIdx >= 0) {
    for (const c of sheet.rows[headerRowIdx].cells) {
      if (c.text) {
        headerMap.set(c.col, c.text);
        if (c.col > maxHeaderCol) maxHeaderCol = c.col;
      }
    }
  } else {
    // Sin fila de encabezados explícita: usar columnas genéricas
    ambiguities.push(
      `En la hoja "${sheet.sheetName}" no se detectó una fila de títulos clara; se tomaron las columnas por posición.`
    );
  }

  const dataRows = headerRowIdx >= 0 ? sheet.rows.slice(headerRowIdx + 1) : sheet.rows;

  for (const row of dataRows) {
    const nonEmptyCells = row.cells.filter((c) => c.text.length > 0);
    if (nonEmptyCells.length === 0) continue;

    const fields: Record<string, string> = {};
    const contacts: string[] = [];
    const phones: string[] = [];
    const extraNotes: Array<{ cell: string; text: string }> = [];
    const colorSemantics: Array<{ color: Exclude<CellColorSemantic, null>; meaning: string; cell: string }> = [];
    const publicLines: string[] = [];
    const internalLines: string[] = [];
    const warnings: string[] = [];
    let hasBold = false;

    for (const cell of row.cells) {
      if (cell.bold && cell.text) hasBold = true;

      if (cell.colorSemantic) {
        colorCounts[cell.colorSemantic] += 1;
        colorSemantics.push({
          color: cell.colorSemantic,
          meaning: COLOR_MEANINGS[cell.colorSemantic],
          cell: cell.address,
        });
      }

      if (!cell.text) continue;

      const headerName = headerMap.get(cell.col);

      // Celda en columna extra sin encabezado (ej. E3)
      if (headerRowIdx >= 0 && (!headerName || cell.col > maxHeaderCol)) {
        extraNotes.push({ cell: cell.address, text: cell.text });
        internalLines.push(`Nota suelta (${cell.address}): ${cell.text}`);
        warnings.push(`Nota suelta en columna extra ${cell.address}: "${cell.text}"`);
        continue;
      }

      const fieldLabel = headerName || inferFieldLabelFromContent(cell.text, `Columna ${cell.colLetter}`);
      fields[fieldLabel] = cell.text;

      // Detectar teléfonos y nombres mezclados en una misma celda (respetando alias de columna telefónica)
      const isPhoneCol = isPhoneHeader(fieldLabel);
      const { phones: foundPhones, remainder, wasMixed } = extractPhonesAndRemainder(
        cell.text,
        isPhoneCol
      );
      const isContactCol = !isPhoneCol && /admin|contacto|encargad|portero|responsable/i.test(fieldLabel);
      if (foundPhones.length > 0) {
        for (const p of foundPhones) {
          if (!phones.includes(p)) phones.push(p);
        }
        if (wasMixed) {
          contacts.push(remainder);
          warnings.push(
            `Nombre y teléfono mezclados en ${cell.address} ("${cell.text}") → separado como contacto "${remainder}" y tel. ${foundPhones.join(", ")}.`
          );
        }
      } else if (isContactCol) {
        contacts.push(cell.text);
      }

      // Separar visibilidad pública vs interna
      const hasSensitiveNote = SENSITIVE_INTERNAL_ONLY_PATTERNS.some((re) => re.test(cell.text));
      const hasEmail = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(cell.text);
      const isHorarioOrAvisoCol = /horario|aviso/i.test(fieldLabel);

      if (isContactCol && !hasSensitiveNote && !hasEmail) {
        // El nombre del administrador/contacto (sin teléfono privado) es accionable para Caralita
        const cleanContactName = foundPhones.length > 0 ? remainder : cell.text;
        if (cleanContactName && cleanContactName.length >= 2) {
          publicLines.push(`${fieldLabel}: ${cleanContactName}`);
        }
        internalLines.push(`${fieldLabel}: ${cell.text}`);
      } else if (isHorarioOrAvisoCol && !hasSensitiveNote && foundPhones.length === 0 && !hasEmail) {
        // Horarios y avisos operativos no sensibles son útiles para Caralita
        publicLines.push(`${fieldLabel}: ${cell.text}`);
      } else if (isInternalText(fieldLabel, cell.text)) {
        internalLines.push(`${fieldLabel}: ${cell.text}`);
      } else if (isPublicSafeHeader(fieldLabel) && !hasSensitiveNote) {
        publicLines.push(`${fieldLabel}: ${cell.text}`);
      } else {
        internalLines.push(`${fieldLabel}: ${cell.text}`);
      }
    }

    // Agregar semántica de colores: condición de acceso accionable en público + detalle de celda en interno
    for (const cs of colorSemantics) {
      internalLines.push(`Color ${cs.color} (${cs.cell}): ${cs.meaning}`);
      if (cs.color === "verde" || cs.color === "amarillo" || cs.color === "rojo") {
        const conditionLine = `Condición de acceso: ${cs.meaning}`;
        if (!publicLines.includes(conditionLine)) {
          publicLines.push(conditionLine);
        }
      }
    }

    // Determinar nombre principal de la entidad (Torre/Edificio/Usuario/Manzana/Lote/Nombre)
    const primaryKey = Object.keys(fields).find((k) =>
      /torre|edificio|sitio|nodo|usuario|c[oó]digo|manzana|lote|nombre|sucursal|zona/i.test(k)
    );
    const entityName =
      (primaryKey ? fields[primaryKey] : undefined) ||
      nonEmptyCells[0]?.text ||
      `Registro fila ${row.rowNumber}`;

    const aliases = extractEntityAliases(fields, entityName);

    // Detectar faltantes puntuales para cierre guiado en Caralita
    const headerValues = Array.from(headerMap.values());
    const hasContactHeader = headerValues.some((h) => /tel|cel|contacto|admin/i.test(h));
    const hasHorarioHeader = headerValues.some((h) => /horario/i.test(h));
    const missingFields: string[] = [];

    if (hasContactHeader && contacts.length === 0) {
      missingFields.push("administrador");
    }
    if (hasContactHeader && phones.length === 0) {
      missingFields.push("teléfono");
      warnings.push(`Fila ${row.rowNumber} (${entityName}): falta teléfono de contacto.`);
    }
    if (hasHorarioHeader && !Object.keys(fields).some((k) => /horario/i.test(k))) {
      missingFields.push("horario");
      warnings.push(`Fila ${row.rowNumber} (${entityName}): falta horario.`);
    }
    if (headerRowIdx >= 0 && Object.keys(fields).length < Math.min(headerMap.size, 2)) {
      warnings.push(`Fila ${row.rowNumber} (${entityName}): fila incompleta (solo ${Object.keys(fields).length} campo con datos).`);
      if (publicLines.length > 0 && contacts.length === 0) {
        publicLines.push("Estado de datos: sin administrador ni contacto registrado aún.");
      }
    }
    if (missingFields.length > 0 && publicLines.length > 0) {
      publicLines.push(`Faltante a completar: ${missingFields.join(", ")}.`);
    }

    const visibility: DocVisibility =
      publicLines.length > 0 && internalLines.length > 0
        ? "mixed"
        : publicLines.length > 0
          ? "public"
          : "internal";

    entities.push({
      sheetName: sheet.sheetName,
      rowNumber: row.rowNumber,
      entityName,
      aliases,
      fields,
      contacts: Array.from(new Set(contacts)),
      phones: Array.from(new Set(phones)),
      extraNotes,
      colorSemantics,
      hasBold,
      visibility,
      publicLines,
      internalLines,
      warnings,
    });

    for (const w of warnings) {
      ambiguities.push(w);
    }
  }

  return { entities, ambiguities, colorCounts };
}

function buildPublicMarkdown(title: string, entities: NormalizedEntityDraft[]): string {
  const publicEntities = entities.filter((e) => e.publicLines.length > 0);
  if (publicEntities.length === 0) return "";

  const lines: string[] = [`# ${title} (Información habilitada para atención al público)`];
  for (const entity of publicEntities) {
    lines.push(`\n## ${entity.entityName}`);
    if (entity.aliases.length > 0) {
      lines.push(`- Alias / códigos: ${entity.aliases.join(", ")}`);
    }
    for (const pl of entity.publicLines) {
      lines.push(`- ${pl}`);
    }
  }
  return lines.join("\n").trim();
}

function buildInternalMarkdown(title: string, entities: NormalizedEntityDraft[]): string {
  const internalEntities = entities.filter((e) => e.internalLines.length > 0 || e.extraNotes.length > 0);
  if (internalEntities.length === 0) return "";

  const lines: string[] = [`# ${title} (Fichas operativas internas — SOLO NOC)`];
  for (const entity of internalEntities) {
    const badges: string[] = [];
    if (entity.hasBold) badges.push("Destacado");
    if (entity.colorSemantics.length > 0) {
      const uniqueColors = Array.from(new Set(entity.colorSemantics.map((c) => `${c.color}: ${c.meaning}`)));
      badges.push(...uniqueColors);
    }
    const headerSuffix = badges.length > 0 ? ` [${badges.join(" · ")}]` : "";
    lines.push(`\n## ${entity.entityName}${headerSuffix}`);
    if (entity.aliases.length > 0) {
      lines.push(`- Alias / códigos: ${entity.aliases.join(", ")}`);
    }
    if (entity.contacts.length > 0) {
      lines.push(`- Contacto(s): ${entity.contacts.join(", ")}`);
    }
    if (entity.phones.length > 0) {
      lines.push(`- Teléfono(s): ${entity.phones.join(", ")}`);
    }
    for (const il of entity.internalLines) {
      lines.push(`- ${il}`);
    }
  }
  return lines.join("\n").trim();
}

export async function parseSpreadsheetBuffer(
  buffer: Buffer,
  fileName: string
): Promise<SpreadsheetIngestionDraft> {
  const lower = fileName.trim().toLowerCase();
  const isXlsx = lower.endsWith(".xlsx");
  const isXls = lower.endsWith(".xls");
  const isCsv = lower.endsWith(".csv");

  if (!isXlsx && !isXls && !isCsv) {
    throw new Error("Solo se admiten planillas .xlsx, .xls o .csv en este analizador.");
  }

  let sheets: ParsedSheetGrid[];
  if (isXlsx) {
    try {
      sheets = await parseXlsxWithExcelJS(buffer);
    } catch {
      // Fallback a SheetJS si el archivo .xlsx tiene algún formato atípico
      sheets = parseXlsWithSheetJS(buffer);
    }
  } else {
    sheets = parseXlsWithSheetJS(buffer);
  }

  if (sheets.length === 0) {
    throw new Error("La planilla no contiene filas con datos legibles.");
  }

  const allEntities: NormalizedEntityDraft[] = [];
  const allAmbiguities: string[] = [];
  const totalColorCounts: Record<Exclude<CellColorSemantic, null>, number> = {
    verde: 0,
    amarillo: 0,
    rojo: 0,
    otro: 0,
  };
  let totalRowsScanned = 0;

  for (const sheet of sheets) {
    totalRowsScanned += sheet.rows.length;
    const { entities, ambiguities, colorCounts } = normalizeSheet(sheet);
    allEntities.push(...entities);
    allAmbiguities.push(...ambiguities);
    totalColorCounts.verde += colorCounts.verde;
    totalColorCounts.amarillo += colorCounts.amarillo;
    totalColorCounts.rojo += colorCounts.rojo;
    totalColorCounts.otro += colorCounts.otro;
  }

  const suggestedTitle = fileName.replace(/\.(xlsx|xls|csv)$/i, "").replace(/\s+/g, " ").trim() || "Planilla operativa";
  const publicContent = buildPublicMarkdown(suggestedTitle, allEntities);
  const internalContent = buildInternalMarkdown(suggestedTitle, allEntities);

  const recommendedVisibility: DocVisibility =
    publicContent && internalContent ? "mixed" : publicContent ? "public" : "internal";

  const completeCount = allEntities.filter((e) => e.warnings.length === 0).length;
  const incompleteCount = allEntities.length - completeCount;
  const extraNotesCount = allEntities.reduce((acc, e) => acc + e.extraNotes.length, 0);
  const internalItemsCount = allEntities.filter((e) => e.internalLines.length > 0).length;
  const publicItemsCount = allEntities.filter((e) => e.publicLines.length > 0).length;

  const colorLegend = (Object.keys(totalColorCounts) as Array<Exclude<CellColorSemantic, null>>)
    .filter((k) => totalColorCounts[k] > 0)
    .map((color) => ({
      color,
      meaning: COLOR_MEANINGS[color],
      count: totalColorCounts[color],
    }));

  const parts: string[] = [
    `Detectamos ${allEntities.length} ${allEntities.length === 1 ? "ficha" : "fichas"} en ${sheets.length} ${sheets.length === 1 ? "hoja" : "hojas"}`,
  ];
  if (incompleteCount > 0) {
    parts.push(`${incompleteCount} con datos incompletos o notas a revisar`);
  }
  if (extraNotesCount > 0) {
    parts.push(`${extraNotesCount} ${extraNotesCount === 1 ? "nota suelta" : "notas sueltas"} en columnas extra`);
  }
  if (internalItemsCount > 0 && publicItemsCount === 0) {
    parts.push("todo clasificado como uso interno del equipo (no se comparte con clientes)");
  } else if (internalItemsCount > 0 && publicItemsCount > 0) {
    parts.push("separado automáticamente entre datos públicos para Caralita y notas internas del equipo");
  }

  return {
    fileName,
    suggestedTitle,
    sourceType: isXlsx ? "xlsx" : isCsv ? "csv" : "xls",
    recommendedVisibility,
    publicContent,
    internalContent,
    entities: allEntities,
    reconciliation: {
      headline: `${parts.join(", ")}.`,
      sheetNames: sheets.map((s) => s.sheetName),
      totalRowsScanned,
      entitiesCount: allEntities.length,
      completeCount,
      incompleteCount,
      extraNotesCount,
      internalItemsCount,
      publicItemsCount,
      colorLegend,
      ambiguities: allAmbiguities.slice(0, 30),
    },
  };
}
