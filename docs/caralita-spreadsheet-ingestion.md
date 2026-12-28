# Contrato de Ingesta Adaptativa de Planillas — Entrenamiento Caralita (NOC)

Este documento describe el flujo seguro de carga, normalización, separación de visibilidad y versionado de planillas Excel (`.xlsx` / `.xls`) y archivos de conocimiento en el panel NOC de CARALE.

## 1. Formatos soportados

| Formato | Límite de tamaño | Flujo de carga |
| --- | --- | --- |
| `.xlsx` / `.xls` | 2 MB | Análisis previo (`POST /api/noc/caralita-training/ingest`) -> Resumen de conciliación -> Confirmar y activar (`POST /api/noc/caralita-training`) |
| `.csv`, `.json`, `.txt`, `.md` | 150 KB | Vista previa local -> Subir y activar (`POST /api/noc/caralita-training`) |
| Nota operativa | 80.000 caracteres | Carga directa con selector de visibilidad (`public` o `internal`) |

## 2. Normalización adaptativa de planillas sucias

El analizador (`src/lib/spreadsheet-ingestion.ts`) está diseñado para planillas reales enviadas por WhatsApp desde campo:

- **No rechaza el archivo por filas incompletas o celdas vacías**: registra cada faltante como advertencia en el resumen de conciliación.
- **Detección automática de encabezados**: ignora filas vacías o banners de título previos al encabezado.
- **Columnas extra sin título (ej. `E3`)**: se capturan como notas sueltas con referencia de celda y se clasifican automáticamente como internas.
- **Nombres y teléfonos mezclados en una celda**: se separan en contacto + teléfono y se informa el ajuste en la conciliación.
- **Semántica visual**:
  - **Verde**: `Acceso directo / sin trámite previo`
  - **Amarillo**: `Requiere aviso o anticipación previa`
  - **Rojo**: `Restricción o atención especial`
  - **Negrita**: marca la ficha como destacada.

## 3. Separación de visibilidad (`public` vs `internal`)

Cada documento persiste:
- `visibility`: `"public" | "internal" | "mixed"`
- `content`: información habilitada para respuestas de Caralita a clientes.
- `internalContent`: fichas operativas internas, teléfonos personales, avisos de campo o comentarios sensibles (ej. `"Suele quejarse"`, `"habla directo con PULPO"`).

**Regla de seguridad en el prompt público:** `getActiveCaralitaTrainingContext()` excluye estrictamente todo documento con `visibility = 'internal'` y nunca inyecta `internalContent` en el contexto de Caralita.

Los documentos ya existentes (como `"Horario de atencion Comercial"`) mantienen `visibility = 'public'` por defecto y siguen funcionando sin cambios.

## 4. Versionado y rollback

- Al confirmar un documento o nota con el mismo título que uno activo, se crea una nueva versión (`v2`, `v3`, ...), se vincula `previousVersionId` y se desactiva automáticamente la versión anterior.
- Desde el modal de Entrenamiento Caralita, cualquier documento activo con versión previa muestra el botón **"Volver a vN"** (`PATCH /api/noc/caralita-training` con `{ id, action: "rollback" }`), que restaura la versión anterior y desactiva la actual.

## 5. Verificación local

```bash
node --experimental-strip-types scripts/test-spreadsheet-ingestion.mjs
npx tsc --noEmit
npm run lint
npm run build
```
