import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { parseSpreadsheetBuffer, classifyHexColor } from "../src/lib/spreadsheet-ingestion.ts";

async function buildTorresFixtureBuffer() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Torres");

  // Fila 1: Título banner
  ws.getCell("A1").value = "ADMINISTRADORES DE LAS TORRES";
  ws.getCell("A1").font = { bold: true };

  // Fila 2: Encabezados
  ws.getRow(2).values = ["Torre", "Administrador", "Teléfono", "Observaciones"];

  // Fila 3: Verde (sin trámite previo) + nombre/teléfono mezclados + celda vacía en C3 + nota suelta en E3
  ws.getCell("A3").value = "Torre Lanús Norte";
  ws.getCell("A3").font = { bold: true };
  ws.getCell("A3").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF92D050" }, // Verde
  };
  ws.getCell("B3").value = "Carlos Gómez 11-5432-9876";
  ws.getCell("C3").value = null; // vacía
  ws.getCell("D3").value = "Acceso terraza con llave";
  ws.getCell("E3").value = "habla directo con PULPO"; // columna extra sin encabezado

  // Fila 4: Amarillo (aviso/anticipación previa) + nota interna ("Suele quejarse")
  ws.getCell("A4").value = "Torre Avellaneda Centro";
  ws.getCell("A4").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFFFF2CC" }, // Amarillo
  };
  ws.getCell("B4").value = "Laura Méndez";
  ws.getCell("C4").value = "11 4455-6677";
  ws.getCell("D4").value = "Suele quejarse si no se avisa con 24hs";

  // Fila 5: Fila incompleta (sin teléfono ni admin) — NO debe rechazar el archivo
  ws.getCell("A5").value = "Torre Escalada Sur";

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

async function runTests() {
  // 1. Clasificación de colores
  assert.equal(classifyHexColor("FF92D050"), "verde");
  assert.equal(classifyHexColor("FFFFF2CC"), "amarillo");
  assert.equal(classifyHexColor("FFF4CCCC"), "rojo");
  assert.equal(classifyHexColor("FFFFFFFF"), null);

  // 2. Fixture "ADMINISTRADORES DE LAS TORRES (2).xlsx"
  const buffer = await buildTorresFixtureBuffer();
  const draft = await parseSpreadsheetBuffer(buffer, "ADMINISTRADORES DE LAS TORRES (2).xlsx");

  assert.equal(draft.sourceType, "xlsx");
  assert.equal(draft.entities.length, 3, "Debe normalizar las 3 torres sin rechazar filas incompletas");

  const torre1 = draft.entities[0];
  assert.equal(torre1.entityName, "Torre Lanús Norte");
  assert.equal(torre1.hasBold, true);
  assert.ok(torre1.phones.includes("11-5432-9876"), "Debe extraer teléfono mezclado en B3");
  assert.ok(torre1.contacts.includes("Carlos Gómez"), "Debe separar nombre de teléfono en B3");
  assert.equal(torre1.extraNotes.length, 1, "Debe capturar nota suelta en E3");
  assert.equal(torre1.extraNotes[0].cell, "E3");
  assert.match(torre1.extraNotes[0].text, /PULPO/i);
  assert.ok(torre1.colorSemantics.some((c) => c.color === "verde"), "Debe detectar color verde");

  const torre2 = draft.entities[1];
  assert.equal(torre2.entityName, "Torre Avellaneda Centro");
  assert.ok(torre2.colorSemantics.some((c) => c.color === "amarillo"), "Debe detectar color amarillo");
  assert.ok(torre2.internalLines.some((l) => /Suele quejarse/i.test(l)), "Debe enviar nota sensible a interno");

  const torre3 = draft.entities[2];
  assert.equal(torre3.entityName, "Torre Escalada Sur");
  assert.ok(torre3.warnings.length > 0, "Debe registrar advertencia de fila incompleta");

  // Separación de visibilidad: ningún teléfono ni nota interna debe filtrarse al contenido público
  assert.equal(draft.recommendedVisibility, "mixed");
  assert.ok(!draft.publicContent.includes("11-5432-9876"), "El contenido público nunca debe incluir teléfonos personales");
  assert.ok(!draft.publicContent.includes("PULPO"), "El contenido público nunca debe incluir notas internas (PULPO)");
  assert.ok(!draft.publicContent.includes("Suele quejarse"), "El contenido público nunca debe incluir quejas internas");
  assert.ok(draft.internalContent.includes("PULPO"), "El contenido interno debe conservar la nota de E3");
  assert.ok(draft.internalContent.includes("Suele quejarse"), "El contenido interno debe conservar la nota operativa");
  assert.ok(draft.reconciliation.colorLegend.length >= 2, "Debe incluir leyenda de colores verde y amarillo");
  assert.ok(draft.reconciliation.ambiguities.length >= 2, "Debe listar puntos a revisar en lenguaje de campo");

  console.log("OK — Todas las pruebas de ingesta adaptativa pasaron correctamente.");
  console.log("Resumen generado:", draft.reconciliation.headline);
}

runTests().catch((err) => {
  console.error("ERROR en pruebas de ingesta:", err);
  process.exit(1);
});
