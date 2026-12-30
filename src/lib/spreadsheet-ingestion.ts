import zlib from "node:zlib";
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
  sourceType: "xlsx" | "xls" | "csv" | "vcf" | "zip" | "batch";
  recommendedVisibility: DocVisibility;
  publicContent: string;
  internalContent: string;
  entities: NormalizedEntityDraft[];
  reconciliation: ReconciliationSummary;
}

const ALLOWED_INGESTION_EXTENSIONS = new Set([".csv", ".xlsx", ".xls", ".vcf", ".zip"]);
const ALLOWED_TABULAR_EXTENSIONS = new Set([".csv", ".xlsx", ".xls", ".vcf"]);
const SENSITIVE_FILENAME_REGEX =
  /(clave|password|passwd|secret|token|credencial|credential|\.env|private[_-]?key|id_rsa|cert|pem)/i;
const BLOCKED_EXTENSION_REGEX =
  /\.(pdf|txt|exe|bat|cmd|sh|ps1|msi|dll|js|mjs|cjs|ts|tsx|py|php|rb|jar|doc|docx|rtf|jpg|jpeg|png|gif|webp|mp3|mp4|mov|rar|7z)$/i;

export function getFileExtension(fileName: string): string {
  const clean = fileName.trim().toLowerCase();
  const dot = clean.lastIndexOf(".");
  return dot >= 0 ? clean.slice(dot) : "";
}

export function isBlockedIngestionFile(fileName: string): { blocked: boolean; reason?: string } {
  const base = fileName.replace(/\\/g, "/").split("/").pop()?.trim() || "";
  if (!base || base.startsWith(".") || fileName.includes("__MACOSX/")) {
    return { blocked: true, reason: "Archivo oculto o metadato de sistema excluido." };
  }
  if (SENSITIVE_FILENAME_REGEX.test(base)) {
    return { blocked: true, reason: "Archivo sensible excluido por política de seguridad." };
  }
  if (BLOCKED_EXTENSION_REGEX.test(base)) {
    return { blocked: true, reason: "Formato no tabular o ejecutable bloqueado." };
  }
  const ext = getFileExtension(base);
  if (!ALLOWED_INGESTION_EXTENSIONS.has(ext)) {
    return { blocked: true, reason: "Extensión no permitida (solo .csv, .xlsx, .xls, .vcf o .zip)." };
  }
  return { blocked: false };
}

function decodeTextBuffer(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString("utf16le");
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString("utf8");
  }
  const utf8 = buffer.toString("utf8");
  if (utf8.includes("\uFFFD")) {
    return buffer.toString("latin1");
  }
  return utf8;
}

function detectCsvDelimiter(sample: string): string {
  const candidates = [",", ";", "\t", "|"];
  const lines = sample
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8);
  let best = ",";
  let bestScore = -1;
  for (const delim of candidates) {
    let score = 0;
    for (const line of lines) {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (!inQuotes && ch === delim) count++;
      }
      score += count;
    }
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function parseCsvBuffer(buffer: Buffer, sheetName: string): ParsedSheetGrid[] {
  const text = decodeTextBuffer(buffer);
  const delimiter = detectCsvDelimiter(text);
  const rawRows = parseCsvRows(text, delimiter);
  const rows: Array<{ rowNumber: number; cells: ExtractedCell[] }> = [];

  for (let r = 0; r < rawRows.length; r++) {
    const cols = rawRows[r];
    const cells: ExtractedCell[] = [];
    for (let c = 0; c < cols.length; c++) {
      const val = cols[c];
      if (!val) continue;
      const colNum = c + 1;
      const colLetter = colNumberToLetter(colNum);
      cells.push({
        col: colNum,
        colLetter,
        address: `${colLetter}${r + 1}`,
        text: val,
        bold: r === 0,
        fillHex: null,
        colorSemantic: null,
      });
    }
    if (cells.length > 0) {
      rows.push({ rowNumber: r + 1, cells });
    }
  }

  return rows.length > 0 ? [{ sheetName, rows }] : [];
}

function decodeQuotedPrintable(input: string): string {
  const unfolded = input.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i++) {
    if (unfolded[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unfolded.charCodeAt(i));
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function parseVcfBuffer(buffer: Buffer, sheetName: string): ParsedSheetGrid[] {
  const text = decodeTextBuffer(buffer).replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const cards = text.split(/BEGIN:VCARD/i).slice(1);
  const rows: Array<{ rowNumber: number; cells: ExtractedCell[] }> = [];

  const headerTexts = ["Nombre", "Teléfono", "Rol", "Organización", "Email", "Notas"];
  rows.push({
    rowNumber: 1,
    cells: headerTexts.map((h, idx) => ({
      col: idx + 1,
      colLetter: colNumberToLetter(idx + 1),
      address: `${colNumberToLetter(idx + 1)}1`,
      text: h,
      bold: true,
      fillHex: null,
      colorSemantic: null,
    })),
  });

  let rowNum = 2;
  for (const card of cards) {
    const endIdx = card.search(/END:VCARD/i);
    const body = endIdx >= 0 ? card.slice(0, endIdx) : card;
    const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

    let fullName = "";
    const phones: string[] = [];
    let org = "";
    let role = "";
    let email = "";
    const notes: string[] = [];

    for (const line of lines) {
      const colonIdx = line.indexOf(":");
      if (colonIdx <= 0) continue;
      const meta = line.slice(0, colonIdx).toUpperCase();
      let value = line.slice(colonIdx + 1).trim();
      if (meta.includes("QUOTED-PRINTABLE")) {
        value = decodeQuotedPrintable(value);
      }
      value = value.replace(/\\n/gi, " ").replace(/\\,/g, ",").replace(/\\;/g, ";").trim();
      if (!value) continue;

      if (meta === "FN" || meta.startsWith("FN;")) {
        fullName = value;
      } else if (!fullName && (meta === "N" || meta.startsWith("N;"))) {
        const parts = value.split(";").filter(Boolean);
        if (parts.length > 0) fullName = parts.reverse().join(" ").trim();
      } else if (meta === "TEL" || meta.startsWith("TEL;")) {
        phones.push(normalizeArgentinePhone(value));
      } else if (meta === "ORG" || meta.startsWith("ORG;")) {
        org = value.replace(/;/g, " ").trim();
      } else if (meta === "ROLE" || meta.startsWith("ROLE;") || meta === "TITLE" || meta.startsWith("TITLE;") || meta === "CATEGORIES" || meta.startsWith("CATEGORIES;")) {
        role = role ? `${role} ${value}` : value;
      } else if (meta === "EMAIL" || meta.startsWith("EMAIL;")) {
        if (!email) email = value;
      } else if (meta === "NOTE" || meta.startsWith("NOTE;")) {
        notes.push(value);
      }
    }

    if (!fullName && phones.length === 0) continue;
    const inferredRole = inferContactRole(`${fullName} ${org} ${role} ${notes.join(" ")}`, sheetName);
    const values = [
      fullName || phones[0] || "Contacto sin nombre",
      Array.from(new Set(phones)).join(" / "),
      inferredRole,
      org,
      email,
      notes.join(" | "),
    ];
    const cells: ExtractedCell[] = [];
    values.forEach((v, idx) => {
      if (!v) return;
      const colNum = idx + 1;
      const colLetter = colNumberToLetter(colNum);
      cells.push({
        col: colNum,
        colLetter,
        address: `${colLetter}${rowNum}`,
        text: v,
        bold: false,
        fillHex: null,
        colorSemantic: null,
      });
    });
    if (cells.length > 0) {
      rows.push({ rowNumber: rowNum, cells });
      rowNum++;
    }
  }

  return rows.length > 1 ? [{ sheetName, rows }] : [];
}

function extractEntriesFromZip(buffer: Buffer): Array<{ name: string; data: Buffer }> {
  // Buscar End of Central Directory (EOCD: 0x06054b50)
  let eocdOffset = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Archivo .zip inválido o corrupto.");
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries: Array<{ name: string; data: Buffer }> = [];
  let offset = cdOffset;
  let totalUncompressed = 0;
  const MAX_ENTRIES = 50;
  const MAX_UNCOMPRESSED = 12 * 1024 * 1024;

  for (let i = 0; i < Math.min(totalEntries, MAX_ENTRIES) && offset + 46 <= buffer.length; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/") || uncompressedSize === 0) continue;
    if (totalUncompressed + uncompressedSize > MAX_UNCOMPRESSED) continue;
    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      continue;
    }

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressedSlice = buffer.subarray(dataStart, dataStart + compressedSize);

    let data: Buffer;
    if (compressionMethod === 0) {
      data = Buffer.from(compressedSlice);
    } else if (compressionMethod === 8) {
      data = zlib.inflateRawSync(compressedSlice);
    } else {
      continue;
    }
    totalUncompressed += data.length;
    entries.push({ name, data });
  }

  return entries;
}

export type ContactRole = "cliente" | "personal" | "proveedor" | "administrador";

export function inferContactRole(text: string, sourceHint = ""): ContactRole {
  const combined = `${text} ${sourceHint}`.toLowerCase();
  if (/(administrador|consorcio|encargad[oa]|portero|admin\b)/i.test(combined)) {
    return "administrador";
  }
  if (/(proveedor|mayorista|carrier|distribuidor|insumos|ferreter|fibra\s+mayorista)/i.test(combined)) {
    return "proveedor";
  }
  if (/(t[eé]cnico|cuadrilla|personal|empleado|staff|operador|\bnoc\b|carale\s+interno)/i.test(combined)) {
    return "personal";
  }
  return "cliente";
}

function isContactsAgendaBatch(fileNames: string[], entities: NormalizedEntityDraft[]): boolean {
  if (fileNames.some((f) => /\.(vcf)$/i.test(f) || /(contacto|agenda|directorio|telefono)/i.test(f))) {
    return true;
  }
  const withPhones = entities.filter((e) => e.phones.length > 0).length;
  return entities.length > 0 && withPhones / entities.length >= 0.6;
}

function deduplicateEntitiesByArgentinePhone(
  entities: NormalizedEntityDraft[]
): { entities: NormalizedEntityDraft[]; duplicatesMerged: number } {
  const byPhone = new Map<string, NormalizedEntityDraft>();
  const withoutPhone: NormalizedEntityDraft[] = [];
  let duplicatesMerged = 0;

  for (const entity of entities) {
    const normalizedPhones = Array.from(
      new Set(
        entity.phones
          .map((p) => normalizeArgentinePhone(p))
          .filter((p) => p.replace(/\D/g, "").length >= 8)
      )
    );
    const primaryPhone = normalizedPhones[0];
    const role = inferContactRole(
      `${entity.entityName} ${Object.values(entity.fields).join(" ")} ${entity.internalLines.join(" ")}`,
      entity.sheetName
    );
    if (!entity.fields["Rol/Origen"]) {
      entity.fields["Rol/Origen"] = role;
    }
    entity.phones = normalizedPhones;

    if (!primaryPhone) {
      withoutPhone.push(entity);
      continue;
    }

    const existing = byPhone.get(primaryPhone);
    if (!existing) {
      byPhone.set(primaryPhone, entity);
      continue;
    }

    duplicatesMerged++;
    if (entity.entityName.length > existing.entityName.length && !/^(Fila|Contacto)/i.test(entity.entityName)) {
      existing.entityName = entity.entityName;
    }
    existing.aliases = Array.from(new Set([...existing.aliases, ...entity.aliases]));
    existing.contacts = Array.from(new Set([...existing.contacts, ...entity.contacts]));
    existing.phones = Array.from(new Set([...existing.phones, ...normalizedPhones]));
    for (const [k, v] of Object.entries(entity.fields)) {
      if (!v) continue;
      if (!existing.fields[k]) {
        existing.fields[k] = v;
      } else if (existing.fields[k] !== v && !existing.fields[k].includes(v)) {
        existing.fields[k] = `${existing.fields[k]} | ${v}`;
      }
    }
    for (const note of entity.extraNotes) {
      if (!existing.extraNotes.some((n) => n.text === note.text)) {
        existing.extraNotes.push(note);
      }
    }
    for (const line of entity.internalLines) {
      if (!existing.internalLines.includes(line)) {
        existing.internalLines.push(line);
      }
    }
    existing.hasBold = existing.hasBold || entity.hasBold;
  }

  return {
    entities: [...byPhone.values(), ...withoutPhone],
    duplicatesMerged,
  };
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

async function parseSingleTabularBuffer(
  buffer: Buffer,
  fileName: string
): Promise<ParsedSheetGrid[]> {
  const ext = getFileExtension(fileName);
  const sheetBase = fileName.replace(/\.[^.]+$/, "").trim() || "Hoja 1";
  if (ext === ".csv") {
    return parseCsvBuffer(buffer, sheetBase);
  }
  if (ext === ".vcf") {
    return parseVcfBuffer(buffer, sheetBase);
  }
  if (ext === ".xlsx") {
    try {
      return await parseXlsxWithExcelJS(buffer);
    } catch {
      return parseXlsWithSheetJS(buffer);
    }
  }
  if (ext === ".xls") {
    return parseXlsWithSheetJS(buffer);
  }
  throw new Error("Formato no soportado. Usá .csv, .xlsx, .xls, .vcf o .zip.");
}

export async function parseSpreadsheetBatch(
  files: Array<{ buffer: Buffer; fileName: string }>
): Promise<SpreadsheetIngestionDraft> {
  if (files.length === 0) {
    throw new Error("No se recibieron archivos para analizar.");
  }

  const expandedFiles: Array<{ buffer: Buffer; fileName: string }> = [];
  const skippedWarnings: string[] = [];

  for (const item of files) {
    const check = isBlockedIngestionFile(item.fileName);
    if (check.blocked) {
      skippedWarnings.push(`Excluido "${item.fileName}": ${check.reason}`);
      continue;
    }

    const ext = getFileExtension(item.fileName);
    if (ext === ".zip") {
      const zipEntries = extractEntriesFromZip(item.buffer);
      for (const entry of zipEntries) {
        const entryCheck = isBlockedIngestionFile(entry.name);
        const entryExt = getFileExtension(entry.name);
        if (entryCheck.blocked || !ALLOWED_TABULAR_EXTENSIONS.has(entryExt)) {
          skippedWarnings.push(`Excluido del ZIP "${entry.name}": ${entryCheck.reason || "formato no permitido"}`);
          continue;
        }
        expandedFiles.push({ buffer: entry.data, fileName: entry.name });
      }
    } else {
      expandedFiles.push(item);
    }
  }

  if (expandedFiles.length === 0) {
    throw new Error(
      skippedWarnings.length > 0
        ? `Todos los archivos fueron excluidos por seguridad o formato no permitido (${skippedWarnings[0]}).`
        : "No se encontraron planillas ni contactos válidos (.csv, .xlsx, .xls, .vcf)."
    );
  }

  const allSheets: ParsedSheetGrid[] = [];
  for (const f of expandedFiles) {
    const parsed = await parseSingleTabularBuffer(f.buffer, f.fileName);
    allSheets.push(...parsed);
  }

  if (allSheets.length === 0) {
    throw new Error("Los archivos no contienen filas ni contactos legibles.");
  }

  const rawEntities: NormalizedEntityDraft[] = [];
  const allAmbiguities: string[] = [...skippedWarnings];
  const totalColorCounts: Record<Exclude<CellColorSemantic, null>, number> = {
    verde: 0,
    amarillo: 0,
    rojo: 0,
    otro: 0,
  };
  let totalRowsScanned = 0;

  for (const sheet of allSheets) {
    totalRowsScanned += sheet.rows.length;
    const { entities, ambiguities, colorCounts } = normalizeSheet(sheet);
    rawEntities.push(...entities);
    allAmbiguities.push(...ambiguities);
    totalColorCounts.verde += colorCounts.verde;
    totalColorCounts.amarillo += colorCounts.amarillo;
    totalColorCounts.rojo += colorCounts.rojo;
    totalColorCounts.otro += colorCounts.otro;
  }

  const { entities: allEntities, duplicatesMerged } = deduplicateEntitiesByArgentinePhone(rawEntities);
  const internalOnlyAgenda = isContactsAgendaBatch(
    expandedFiles.map((f) => f.fileName),
    allEntities
  );

  if (internalOnlyAgenda) {
    for (const entity of allEntities) {
      entity.visibility = "internal";
      entity.publicLines = [];
      const roleVal = entity.fields["Rol/Origen"];
      if (roleVal && !entity.internalLines.some((l) => l.startsWith("Rol/Origen:"))) {
        entity.internalLines.unshift(`Rol/Origen: ${roleVal}`);
      }
      for (const [k, v] of Object.entries(entity.fields)) {
        if (!v || k === "Rol/Origen") continue;
        const line = `${k}: ${v}`;
        if (!entity.internalLines.includes(line)) {
          entity.internalLines.push(line);
        }
      }
    }
  }

  const primaryName = files.length === 1 ? files[0].fileName : `Lote (${files.length} archivos)`;
  const suggestedTitle =
    files.length === 1
      ? files[0].fileName.replace(/\.(xlsx|xls|csv|vcf|zip)$/i, "").replace(/\s+/g, " ").trim() || "Agenda operativa"
      : `Agenda de Contactos (${expandedFiles.length} archivos)`;

  const publicContent = internalOnlyAgenda ? "" : buildPublicMarkdown(suggestedTitle, allEntities);
  const internalContent = buildInternalMarkdown(suggestedTitle, allEntities);

  const recommendedVisibility: DocVisibility = internalOnlyAgenda
    ? "internal"
    : publicContent && internalContent
    ? "mixed"
    : publicContent
    ? "public"
    : "internal";

  const completeCount = allEntities.filter((e) => e.warnings.length === 0).length;
  const incompleteCount = allEntities.length - completeCount;
  const extraNotesCount = allEntities.reduce((acc, e) => acc + e.extraNotes.length, 0);
  const internalItemsCount = allEntities.filter((e) => e.internalLines.length > 0).length;
  const publicItemsCount = internalOnlyAgenda ? 0 : allEntities.filter((e) => e.publicLines.length > 0).length;

  const colorLegend = (Object.keys(totalColorCounts) as Array<Exclude<CellColorSemantic, null>>)
    .filter((k) => totalColorCounts[k] > 0)
    .map((color) => ({
      color,
      meaning: COLOR_MEANINGS[color],
      count: totalColorCounts[color],
    }));

  const parts: string[] = [
    `Detectamos ${allEntities.length} ${allEntities.length === 1 ? "ficha" : "fichas"} en ${allSheets.length} ${allSheets.length === 1 ? "hoja" : "hojas"}`,
  ];
  if (duplicatesMerged > 0) {
    parts.push(`${duplicatesMerged} duplicados unificados por teléfono argentino (549...)`);
  }
  if (skippedWarnings.length > 0) {
    parts.push(`${skippedWarnings.length} archivo(s) sensibles o no tabulares excluidos`);
  }
  if (internalOnlyAgenda || (internalItemsCount > 0 && publicItemsCount === 0)) {
    parts.push("clasificado únicamente como ficha interna (nunca expuesto en respuestas públicas)");
  } else if (internalItemsCount > 0 && publicItemsCount > 0) {
    parts.push("separado automáticamente entre datos públicos para Caralita y notas internas del equipo");
  }

  const singleExt = files.length === 1 ? getFileExtension(files[0].fileName) : "";
  const sourceType: SpreadsheetIngestionDraft["sourceType"] =
    files.length > 1
      ? "batch"
      : singleExt === ".xlsx"
      ? "xlsx"
      : singleExt === ".xls"
      ? "xls"
      : singleExt === ".csv"
      ? "csv"
      : singleExt === ".vcf"
      ? "vcf"
      : "zip";

  return {
    fileName: primaryName,
    suggestedTitle,
    sourceType,
    recommendedVisibility,
    publicContent,
    internalContent,
    entities: allEntities,
    reconciliation: {
      headline: `${parts.join(", ")}.`,
      sheetNames: allSheets.map((s) => s.sheetName),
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

export async function parseSpreadsheetBuffer(
  buffer: Buffer,
  fileName: string
): Promise<SpreadsheetIngestionDraft> {
  return parseSpreadsheetBatch([{ buffer, fileName }]);
}
