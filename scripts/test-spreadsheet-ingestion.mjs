import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { parseSpreadsheetBuffer, classifyHexColor } from "../src/lib/spreadsheet-ingestion.ts";
import { CARALITA_PUBLIC_PROMPT } from "../src/lib/caralita-public-prompt.ts";

async function buildTorresFixtureBuffer() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Torres");

  // Fila 1: Título banner
  ws.getCell("A1").value = "ADMINISTRADORES DE LAS TORRES";
  ws.getCell("A1").font = { bold: true };

  // Fila 2: Encabezados
  ws.getRow(2).values = ["Torre", "Administrador", "Teléfono", "Observaciones"];

  // Fila 3: Verde (sin trámite previo) + nombre/teléfono mezclados + celda vacía en C3 + nota suelta en E3
  ws.getCell("A3").value = "Torre 1 (Lanús Norte)";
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

  // Fila 4: Torre 2 (Torres del Doke) — Amarillo (aviso/anticipación previa) + nota interna ("Suele quejarse")
  ws.getCell("A4").value = "Torre 2 (Torres del Doke)";
  ws.getCell("A4").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFFFF2CC" }, // Amarillo
  };
  ws.getCell("B4").value = "Laura Méndez";
  ws.getCell("C4").value = "11 4455-6677";
  ws.getCell("D4").value = "Suele quejarse si no se avisa con 24hs";

  // Fila 5: Torre 8 — incompleta (sin admin ni teléfono) — NO debe rechazar el archivo
  ws.getCell("A5").value = "Torre 8";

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
  assert.equal(torre1.entityName, "Torre 1 (Lanús Norte)");
  assert.equal(torre1.hasBold, true);
  assert.ok(torre1.phones.includes("11-5432-9876"), "Debe extraer teléfono mezclado en B3");
  assert.ok(torre1.contacts.includes("Carlos Gómez"), "Debe separar nombre de teléfono en B3");
  assert.equal(torre1.extraNotes.length, 1, "Debe capturar nota suelta en E3");
  assert.equal(torre1.extraNotes[0].cell, "E3");
  assert.match(torre1.extraNotes[0].text, /PULPO/i);
  assert.ok(torre1.colorSemantics.some((c) => c.color === "verde"), "Debe detectar color verde");

  const torre2 = draft.entities[1];
  assert.equal(torre2.entityName, "Torre 2 (Torres del Doke)");
  assert.ok(torre2.colorSemantics.some((c) => c.color === "amarillo"), "Debe detectar color amarillo");
  assert.ok(torre2.internalLines.some((l) => /Suele quejarse/i.test(l)), "Debe enviar nota sensible a interno");

  const torre8 = draft.entities[2];
  assert.equal(torre8.entityName, "Torre 8");
  assert.ok(torre8.warnings.length > 0, "Debe registrar advertencia de fila incompleta para Torre 8");

  // 3. Verificación del contenido público accionable vs blindaje interno
  assert.equal(draft.recommendedVisibility, "mixed");

  // Torre 2 (con datos): el contenido público debe incluir administrador y condición de acceso amarilla
  assert.ok(draft.publicContent.includes("Torre 2 (Torres del Doke)"), "Público debe incluir Torre 2");
  assert.ok(draft.publicContent.includes("Laura Méndez"), "Público debe incluir nombre de administradora de Torre 2");
  assert.ok(
    draft.publicContent.includes("Requiere aviso o anticipación previa"),
    "Público debe incluir condición de acceso por color amarillo"
  );

  // Torre 8 (incompleta): el contenido público debe marcar explícitamente que faltan datos
  assert.ok(draft.publicContent.includes("Torre 8"), "Público debe incluir Torre 8");
  assert.ok(
    draft.publicContent.includes("sin administrador ni contacto registrado"),
    "Público debe indicar que Torre 8 no tiene administrador/contacto cargado"
  );

  // Blindaje estricto: teléfonos privados y notas internas NOC nunca deben filtrarse al público
  assert.ok(!draft.publicContent.includes("11-5432-9876"), "Público nunca debe incluir teléfonos privados");
  assert.ok(!draft.publicContent.includes("11 4455-6677"), "Público nunca debe incluir teléfonos privados");
  assert.ok(!draft.publicContent.includes("PULPO"), "Público nunca debe incluir notas internas (PULPO)");
  assert.ok(!draft.publicContent.includes("Suele quejarse"), "Público nunca debe incluir quejas internas");
  assert.ok(draft.internalContent.includes("PULPO"), "Interno debe conservar la nota de E3");
  assert.ok(draft.internalContent.includes("Suele quejarse"), "Interno debe conservar la nota operativa");

  // 4. Verificación de regla explícita en el prompt público de Caralita
  assert.match(
    CARALITA_PUBLIC_PROMPT,
    /USO PRIORITARIO DE LA BASE DE CONOCIMIENTO ACTIVA/i,
    "El prompt público debe priorizar la Base de Conocimiento activa"
  );
  assert.match(
    CARALITA_PUBLIC_PROMPT,
    /NO apliques el guion gen[eé]rico de derivaci[oó]n administrativa/i,
    "El prompt público debe evitar derivar por defecto cuando el dato existe en la KB"
  );

  console.log("OK — Todas las pruebas de ingesta adaptativa y prompt público (Torre 2 + Torre 8) pasaron correctamente.");
  console.log("Resumen generado:", draft.reconciliation.headline);
}

runTests().catch((err) => {
  console.error("ERROR en pruebas de ingesta:", err);
  process.exit(1);
});
