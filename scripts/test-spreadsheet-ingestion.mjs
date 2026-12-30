import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {
  parseSpreadsheetBuffer,
  classifyHexColor,
  extractTowerAliases,
  isPhoneHeader,
  normalizeArgentinePhone,
} from "../src/lib/spreadsheet-ingestion.ts";
import { CARALITA_PUBLIC_PROMPT } from "../src/lib/caralita-public-prompt.ts";

async function buildLegacyTorresFixtureBuffer() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Torres");

  ws.getCell("A1").value = "ADMINISTRADORES DE LAS TORRES";
  ws.getCell("A1").font = { bold: true };
  ws.getRow(2).values = ["Torre", "Administrador", "Teléfono", "Observaciones"];

  ws.getCell("A3").value = "Torre 1 (Lanús Norte)";
  ws.getCell("A3").font = { bold: true };
  ws.getCell("A3").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF92D050" } };
  ws.getCell("B3").value = "Carlos Gómez 11-5432-9876";
  ws.getCell("C3").value = null;
  ws.getCell("D3").value = "Acceso terraza con llave";
  ws.getCell("E3").value = "habla directo con PULPO";

  ws.getCell("A4").value = "Torre 2 (Torres del Doke)";
  ws.getCell("A4").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF2CC" } };
  ws.getCell("B4").value = "Laura Méndez";
  ws.getCell("C4").value = "11 4455-6677";
  ws.getCell("D4").value = "Suele quejarse si no se avisa con 24hs";

  ws.getCell("A5").value = "Torre 8";

  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function buildDktTorresFixtureBuffer() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Torres del Doke");

  ws.getCell("A1").value = "ADMINISTRADORES DE LAS TORRES (2) (1)";
  ws.getCell("A1").font = { bold: true };
  ws.getRow(2).values = ["USUARIO", "Administrador", "Teléfono", "Observaciones"];

  // DKT01: verde (sin trámite previo) + nota suelta en E3 ("avisar antes de ir")
  ws.getCell("A3").value = "DKT01";
  ws.getCell("A3").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF92D050" } };
  ws.getCell("B3").value = "Martín Sosa";
  ws.getCell("C3").value = "11-2233-4455";
  ws.getCell("D3").value = "habla directo con PULPO";
  ws.getCell("E3").value = "avisar antes de ir";

  // DKT02: amarillo (anticipación) + "Suele quejarse"
  ws.getCell("A4").value = "DKT02";
  ws.getCell("A4").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF2CC" } };
  ws.getCell("B4").value = "Laura Méndez";
  ws.getCell("C4").value = "11-4455-6677";
  ws.getCell("D4").value = "Suele quejarse si no se avisa antes";

  // DKT08: incompleta (sin admin ni teléfono)
  ws.getCell("A5").value = "DKT08";

  // DKT10: verde + nombre y teléfono mezclados
  ws.getCell("A6").value = "DKT10";
  ws.getCell("A6").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF92D050" } };
  ws.getCell("B6").value = "Jorge Ruiz 11-9988-7766";

  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function runTests() {
  // 1. Clasificación de colores y alias DKT
  assert.equal(classifyHexColor("FF92D050"), "verde");
  assert.equal(classifyHexColor("FFFFF2CC"), "amarillo");
  assert.equal(classifyHexColor("FFF4CCCC"), "rojo");
  assert.equal(classifyHexColor("FFFFFFFF"), null);

  const dkt2Aliases = extractTowerAliases({ USUARIO: "DKT02" }, "DKT02");
  assert.deepEqual(dkt2Aliases, ["DKT02", "Torre 2", "Torre 02", "Torres del Doke Torre 2"]);

  // 2. Compatibilidad con formato legacy TORRE 1..11
  const legacyBuffer = await buildLegacyTorresFixtureBuffer();
  const legacyDraft = await parseSpreadsheetBuffer(legacyBuffer, "ADMINISTRADORES DE LAS TORRES (2).xlsx");
  assert.equal(legacyDraft.entities.length, 3);
  assert.ok(legacyDraft.publicContent.includes("Laura Méndez"));
  assert.ok(legacyDraft.publicContent.includes("sin administrador ni contacto registrado"));
  assert.ok(!legacyDraft.publicContent.includes("PULPO"));
  assert.ok(!legacyDraft.publicContent.includes("Suele quejarse"));

  // 3. Nuevo formato USUARIO (DKT01, DKT02, DKT08, DKT10)
  const dktBuffer = await buildDktTorresFixtureBuffer();
  const dktDraft = await parseSpreadsheetBuffer(dktBuffer, "ADMINISTRADORES DE LAS TORRES (2) (1).xlsx");

  assert.equal(dktDraft.sourceType, "xlsx");
  assert.equal(dktDraft.entities.length, 4, "Debe normalizar DKT01, DKT02, DKT08 y DKT10");

  const dkt01 = dktDraft.entities[0];
  assert.equal(dkt01.entityName, "DKT01");
  assert.ok(dkt01.aliases.includes("Torre 1"));
  assert.ok(dkt01.aliases.includes("Torres del Doke Torre 1"));
  assert.equal(dkt01.extraNotes.length, 1, "Debe capturar nota suelta en E3");
  assert.equal(dkt01.extraNotes[0].cell, "E3");
  assert.match(dkt01.extraNotes[0].text, /avisar antes de ir/i);

  const dkt02 = dktDraft.entities[1];
  assert.equal(dkt02.entityName, "DKT02");
  assert.deepEqual(dkt02.aliases, ["DKT02", "Torre 2", "Torre 02", "Torres del Doke Torre 2"]);
  assert.ok(dkt02.colorSemantics.some((c) => c.color === "amarillo"));

  const dkt08 = dktDraft.entities[2];
  assert.equal(dkt08.entityName, "DKT08");
  assert.ok(dkt08.aliases.includes("Torre 8"));
  assert.ok(dkt08.aliases.includes("Torres del Doke Torre 8"));
  assert.ok(dkt08.warnings.length > 0, "DKT08 incompleta debe generar advertencia");

  const dkt10 = dktDraft.entities[3];
  assert.equal(dkt10.entityName, "DKT10");
  assert.ok(dkt10.aliases.includes("Torre 10"));
  assert.ok(dkt10.aliases.includes("Torres del Doke Torre 10"));
  assert.ok(dkt10.contacts.includes("Jorge Ruiz"));
  assert.ok(dkt10.phones.includes("5491199887766"));

  // Verificar contenido público vs blindaje interno en formato DKT
  assert.equal(dktDraft.recommendedVisibility, "mixed");
  assert.ok(dktDraft.publicContent.includes("Torres del Doke Torre 2"));
  assert.ok(dktDraft.publicContent.includes("Laura Méndez"));
  assert.ok(dktDraft.publicContent.includes("Requiere aviso o anticipación previa"));
  assert.ok(dktDraft.publicContent.includes("Torres del Doke Torre 8"));
  assert.ok(dktDraft.publicContent.includes("sin administrador ni contacto registrado"));
  assert.ok(!dktDraft.publicContent.includes("11-4455-6677"), "No debe filtrar teléfonos privados al público");
  assert.ok(!dktDraft.publicContent.includes("11-9988-7766"), "No debe filtrar teléfonos mezclados al público");
  assert.ok(!dktDraft.publicContent.includes("PULPO"), "No debe filtrar PULPO al público");
  assert.ok(!dktDraft.publicContent.includes("Suele quejarse"), "No debe filtrar 'Suele quejarse' al público");
  assert.ok(dktDraft.internalContent.includes("avisar antes de ir"));
  assert.ok(dktDraft.internalContent.includes("PULPO"));
  assert.ok(dktDraft.internalContent.includes("Suele quejarse"));

  // 4. Fixture genérico con MANZANA, LOTE, EDIFICIO, ADMIN, TEL, HORARIO, AVISO (sin formato fijo)
  const wbGeneric = new ExcelJS.Workbook();
  const wsGen = wbGeneric.addWorksheet("Barrios");
  wsGen.getRow(1).values = ["Manzana", "Lote", "Edificio", "Admin", "Tel", "Horario", "Aviso"];
  wsGen.getRow(2).values = [
    "4",
    "12",
    "Edificio Sur",
    "Ana Pérez",
    "11-3344-5566",
    "", // horario faltante
    "Avisar 24hs antes",
  ];
  wsGen.getRow(3).values = [
    "5",
    "3",
    "Edificio Norte",
    "Luis Paz",
    "11-7788-9900",
    "Lunes a Viernes 9 a 17hs",
    "Suele quejarse por ruidos",
  ];
  const genBuffer = Buffer.from(await wbGeneric.xlsx.writeBuffer());
  const genDraft = await parseSpreadsheetBuffer(genBuffer, "barrios-generico.xlsx");
  assert.equal(genDraft.entities.length, 2);
  assert.ok(genDraft.entities[0].aliases.includes("Manzana 4 Lote 12"));
  assert.ok(genDraft.publicContent.includes("Faltante a completar: horario"));
  assert.ok(genDraft.publicContent.includes("Avisar 24hs antes"));
  assert.ok(genDraft.publicContent.includes("Lunes a Viernes 9 a 17hs"));
  assert.ok(!genDraft.publicContent.includes("11-3344-5566"));
  assert.ok(!genDraft.publicContent.includes("Suele quejarse"));
  assert.ok(genDraft.internalContent.includes("Suele quejarse"));

  // 5. Regresión: ADMINISTRADORES DE LAS TORRES con CEL DE CONTACTO en última columna,
  // teléfonos con espacios/guiones/paréntesis/número, nota suelta en E3 y CSV con WHATSAPP
  assert.equal(isPhoneHeader("CEL DE CONTACTO"), true);
  assert.equal(isPhoneHeader("Celular"), true);
  assert.equal(isPhoneHeader("Teléfono"), true);
  assert.equal(isPhoneHeader("WHATSAPP"), true);
  assert.equal(normalizeArgentinePhone("11 2363-2629"), "5491123632629");
  assert.equal(normalizeArgentinePhone("(11) 4455-6677"), "5491144556677");
  assert.equal(normalizeArgentinePhone("1155667788"), "5491155667788");

  const wbCel = new ExcelJS.Workbook();
  const wsCel = wbCel.addWorksheet("Administradores");
  wsCel.getCell("A1").value = "ADMINISTRADORES DE LAS TORRES";
  wsCel.getRow(2).values = ["TORRE", "ADMINISTRADOR", "OBSERVACIONES", "CEL DE CONTACTO"];
  wsCel.getCell("A3").value = "Torre 1";
  wsCel.getCell("A3").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF92D050" } };
  wsCel.getCell("B3").value = "María López";
  wsCel.getCell("C3").value = "Acceso directo";
  wsCel.getCell("D3").value = "11 2363-2629";
  wsCel.getCell("E3").value = "Nota suelta fuera de grilla";
  wsCel.getCell("A4").value = "Torre 2";
  wsCel.getCell("B4").value = "Pedro Díaz";
  wsCel.getCell("C4").value = "Avisar antes";
  wsCel.getCell("D4").value = 1155667788;
  const celBuffer = Buffer.from(await wbCel.xlsx.writeBuffer());
  const celDraft = await parseSpreadsheetBuffer(celBuffer, "ADMINISTRADORES DE LAS TORRES.xlsx");
  assert.equal(celDraft.entities.length, 2);
  assert.deepEqual(celDraft.entities[0].phones, ["5491123632629"]);
  assert.equal(celDraft.entities[0].extraNotes[0]?.cell, "E3");
  assert.deepEqual(celDraft.entities[1].phones, ["5491155667788"]);
  assert.ok(celDraft.internalContent.includes("5491123632629"));
  assert.ok(!celDraft.publicContent.includes("5491123632629"));

  const csvBuffer = Buffer.from("TORRE,ADMINISTRADOR,WHATSAPP\nTorre 3,Sofía Vera,(11) 4455-6677\n", "utf-8");
  const csvDraft = await parseSpreadsheetBuffer(csvBuffer, "torres-whatsapp.csv");
  assert.equal(csvDraft.sourceType, "csv");
  assert.equal(csvDraft.entities.length, 1);
  assert.deepEqual(csvDraft.entities[0].phones, ["5491144556677"]);

  // 6. Regla explícita en el prompt público de Caralita (incluyendo cierre guiado de faltantes)
  assert.match(CARALITA_PUBLIC_PROMPT, /USO PRIORITARIO DE LA BASE DE CONOCIMIENTO ACTIVA/i);
  assert.match(CARALITA_PUBLIC_PROMPT, /DKT01\.\.DKT11/i);
  assert.match(CARALITA_PUBLIC_PROMPT, /una sola pregunta concreta/i);
  assert.match(CARALITA_PUBLIC_PROMPT, /NO apliques el guion gen[eé]rico de derivaci[oó]n administrativa/i);

  console.log("OK — Todas las pruebas (legacy + DKT + genérico Manzana/Lote + prompt público) pasaron correctamente.");
  console.log("Resumen DKT:", dktDraft.reconciliation.headline);
}

runTests().catch((err) => {
  console.error("ERROR en pruebas de ingesta:", err);
  process.exit(1);
});
