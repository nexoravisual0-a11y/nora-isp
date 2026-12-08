# CARALE Comunicaciones — Nora ISP Core & Edge Bridge

Plataforma integral llave en mano para **CARALE Comunicaciones**: portal corporativo público con asistente **Caralita**, Dashboard operativo **NOC**, PWA móvil de **Cuadrillas**, arquitectura **Multi-Agente**, acople con **ISPCube** (con Shadow DB y cola de contingencia) y vinculación **WhatsApp Dual-QR** sin salir del tablero.

---

## ⚡ Entrega rápida en 1 clic para administradores (sin ZIPs ni pasos manuales)

Pensado para que cualquier administrador de **CARALE** instale, configure y valide el sistema en minutos desde una sola línea:

### 1. Qué datos tener a mano antes de empezar
- **De ISPCube:** URL interna del servidor (ej. `http://192.168.1.10:8080`) y **Token API** *(opcional: si aún no lo tenés, apretá Enter y el asistente activa el Modo Seguro de Pruebas sin errores)*.
- **Acceso inicial:** Llave del tenant (por defecto `carale-dev-token`), `GROQ_API_KEY` para IA y cadena PostgreSQL `DATABASE_URL` *(si faltan datos opcionales, no falla)*.
- **WhatsApp autorizados:** Números de celular de **Técnicos/Cuadrillas** y de **Gerencia** (formato `+549...`, separados por coma).

### 2. Comando único de instalación guiada
- **Windows (PowerShell):**
  ```powershell
  git clone https://github.com/nexoravisual0-a11y/nora-isp.git; cd nora-isp; npm run setup:carale
  ```
- **Linux / Servidor Proxmox LXC:**
  ```bash
  git clone https://github.com/nexoravisual0-a11y/nora-isp.git && cd nora-isp && npm run setup:carale
  ```
*(El asistente genera de forma segura `.env.local` y `edge-bridge/wa-qr-worker/.env`, instala dependencias faltantes, inicializa tablas si hay DB y prueba la conectividad automáticamente. Para verificar sin tocar archivos usá `npm run setup:carale -- --check`.)*

### 3. Cómo ingresar a usar el sistema
Una vez iniciado (`npm run dev` y `npm --prefix edge-bridge/wa-qr-worker start`):
- **Usar a Caralita (Clientes):** Abrí **`http://localhost:3000/`** (o `https://nora-isp.vercel.app/`). Los clientes ven planes, cobertura, pagos, QR de WhatsApp y chatean directo con Caralita.
- **Usar el Tablero NOC y vincular los WhatsApp:** Tocá **"Acceso Personal"** en el pie/cabecera o abrí **`http://localhost:3000/noc`**. Desde los botones **`QR Caralita`** y **`QR Nora Técnicos`** escaneás los celulares con WhatsApp en 1 paso y atendés derivaciones humanas desde **Mesa de Entrada**.
- **Usar el Canal de Gerencia:** Ingresá a **`/noc`** para métricas en vivo de abonados, morosidad y alertas críticas, o a **`/nora`** para auditorías instantáneas en lenguaje natural (además de consultas desde los números cargados en `WA_MANAGEMENT_PHONES`).

---

## 1. Mapa de Rutas y Roles

| Ruta | Destinatario | Función |
| :--- | :--- | :--- |
| **`/`** | **Clientes / Público** | Portal corporativo oficial de CARALE (planes Hogar y Comercios, cobertura, pagos, avisos, QR de WhatsApp y chat con **Caralita** en lenguaje sencillo, cero jerga técnica). Enlace discreto **"Acceso Personal"** hacia `/noc`. |
| **`/noc`** | **Operadores NOC & Gerencia** | Tablero operativo en vivo (padrón de abonados, morosidad, alertas de nodos NAP/OLT, Radar de Cuadrillas, Mesa de Entrada WhatsApp con handoff humano y modal de vinculación **QR Caralita / QR Nora Técnicos**). |
| **`/tecnicos`** | **Cuadrillas de Calle** | PWA táctil de trinchera (`?tech=Cuadrilla_1`) con órdenes activas, semáforo de potencia óptica, navegación GPS, chat interno y copiloto técnico conciso. |
| **`/clientes`** | **NOC / Administración** | Gestión de abonados CRM sincronizada con Shadow DB / ISPCube. |
| **`/nodos`** | **Ingeniería / NOC** | Topología FTTH (OLTs, cajas NAP, puertos y alertas de atenuación). |
| **`/tickets`** | **Soporte / Guardia** | Órdenes de trabajo, prioridades y estado de sincronización. |
| **`/nora`** | **Gerencia & NOC Nivel 3** | Consola IA directa para auditorías de abonados, nodos, métricas y apertura autónoma de tickets. |
| **`/guia`** | **Equipo Interno** | Protocolo operativo UAT y capacitación de cuadrillas. |

### Roles y Canales de WhatsApp
- **Línea 1 — Caralita Público (`session: "public"` → `subscriber-agent`):** Atención a clientes (cobertura, planes, pagos/comprobantes, reclamos con número de gestión, moderación respetuosa y derivación automática a operador humano `requires_human`).
- **Línea 2 — Nora Técnicos (`session: "tech"` → `field-tech-agent`):** Asistencia de trinchera a cuadrillas en calle (órdenes activas, diagnóstico rápido, protocolos ONT/Bridge y fotos de campo).
- **Gerencia & NOC (`/noc`, `/nora`, `Nora Copilot` y `WA_MANAGEMENT_PHONES`):** Supervisión ejecutiva, auditoría en vivo de red/facturación, toma de control humano en la Mesa de Entrada y kill-switch remoto (`BRIDGE_KILL_SWITCH`).

---

## 2. Instalación Rápida (PC local o Servidor / LXC de CARALE)

### Requisitos previos
- **Node.js 20+** (LTS recomendado) y **npm 10+**.
- Base de datos **PostgreSQL** (Neon Serverless o Postgres local en el servidor de CARALE).
- Clave de **Groq** (`GROQ_API_KEY`) o instancia local de **Ollama** (`OLLAMA_BASE_URL`).

### Paso 1: Clonar e instalar dependencias
```bash
git clone https://github.com/nexoravisual0-a11y/nora-isp.git
cd nora-isp

# Dependencias de Nora Core (Next.js)
npm ci

# Dependencias aisladas del Worker Dual-QR de WhatsApp (Baileys)
npm --prefix edge-bridge/wa-qr-worker ci
```

### Paso 2: Configurar variables de entorno
Copiá `.env.example` a `.env.local` y completá tus claves:
```powershell
Copy-Item .env.example .env.local
```
Variables clave a revisar en `.env.local`:
- **`DATABASE_URL`**: cadena de conexión PostgreSQL.
- **`GROQ_API_KEY`** (y `USE_EXTERNAL_API=true` si no hay Ollama local).
- **`CUBE_ADAPTER_MODE`**:
  - `mock` → **Modo Seguro de Pruebas** (recomendado para el primer encendido; no escribe ni altera nada en ISPCube real).
  - `neon` → **Modo Producción** (lee/escribe en PostgreSQL + Shadow DB `isp_customers`/`isp_services`/`isp_tickets` y sincroniza hacia ISPCube con cola de contingencia `sync_queue`).
- **`ISPCUBE_API_URL`** y **`ISPCUBE_API_TOKEN`**: endpoint y token de la API de ISPCube de CARALE.
- **`TENANT_TOKEN`** y **`EDGE_BRIDGE_SECRET`**: credenciales del cartucho remoto y seguridad entre Core y el Worker QR.

### Paso 3: Inicializar la base de datos (una sola vez)
```bash
node scripts/init-db.mjs
```
Este comando crea todas las tablas de forma idempotente (`clientes`, `nodos`, `tickets`, Shadow DB `isp_customers`/`isp_services`/`isp_tickets`/`sync_queue`, `isp_knowledge`, `isp_commercial_plans`, `whatsapp_threads` con columna `session`, `whatsapp_messages` y `system_feedback_telemetry`).

---

## 3. Puesta en Marcha

### Opción A — Desarrollo / Pruebas Iniciales en Modo Seguro (`CUBE_ADAPTER_MODE=mock`)

**Terminal 1 — Nora Core (`http://localhost:3000`):**
```powershell
$env:CUBE_ADAPTER_MODE="mock"
$env:USE_EXTERNAL_API="true"
$env:WHATSAPP_TRANSPORT="edge-bridge-qr"
$env:EDGE_BRIDGE_WA_URL="http://localhost:3030"
$env:TENANT_TOKEN="carale-dev-token"
npm run dev
```

**Terminal 2 — Edge Bridge Dual-QR Worker (`http://localhost:3030`):**
```powershell
cd edge-bridge\wa-qr-worker
$env:WA_WORKER_PORT="3030"
$env:NORA_CORE_URL="http://localhost:3000"
$env:NORA_CLOUD_URL="https://nora-isp.vercel.app"
$env:TENANT_TOKEN="carale-dev-token"
npm start
```

### Opción B — Producción con Docker (Servidor / LXC)
```bash
cp .env.example .env
# Completar DATABASE_URL, CUBE_ADAPTER_MODE=neon, ISPCUBE_API_URL, ISPCUBE_API_TOKEN, GROQ_API_KEY y EDGE_BRIDGE_SECRET
docker compose up -d --build
```
Y en el mismo host/LXC levantar el worker Dual-QR (con `systemd` o `pm2`) desde `edge-bridge/wa-qr-worker` ejecutando `npm start`.

---

## 4. Cómo Conectar ISPCube y Vincular los 2 WhatsApp

1. **Acople con ISPCube:**
   - Definí `ISPCUBE_API_URL` (IP/puerto LAN del servidor ISPCube de CARALE) e `ISPCUBE_API_TOKEN` en `.env.local` / `.env`.
   - Cambiá `CUBE_ADAPTER_MODE=neon` y reiniciá Nora Core.
   - El módulo [`edge-bridge/auto-discovery.ts`](edge-bridge/auto-discovery.ts) detecta automáticamente si ISPCube está accesible; ante cualquier caída temporal del enlace, las operaciones se guardan en Shadow DB y se encolan en `sync_queue` sin frenar la atención.
2. **Vinculación WhatsApp en 1 Paso (sin salir del NOC):**
   - Ingresá a **`/noc`** y hacé clic en **`QR Caralita`** o **`QR Nora Técnicos`** en la barra superior.
   - Escaneá el código de **Caralita · Atención al Público** con el celular de atención al cliente.
   - Escaneá el código de **Nora · Soporte y Cuadrillas** con el celular asignado a técnicos.
   - Las sesiones quedan persistidas en `edge-bridge/wa-qr-worker/.sessions/` (ignoradas por Git) con reconexión automática.

---

## 5. Checklist de Pruebas para el Equipo de CARALE

Antes de abrir tráfico masivo, validá los 3 perfiles en menos de 5 minutos (en modo `mock` o con datos reales de ISPCube):

### A. Prueba de Clientes (Portal `/` y WhatsApp Público)
1. Abrí **`http://localhost:3000/`** (o `https://nora-isp.vercel.app/`): verificá el logo oficial de **CARALE**, el retrato de **Caralita**, planes Hogar/Comercios, cobertura, pagos, avisos y tarjeta de WhatsApp con QR.
2. En el chat de **Caralita**, probá los 3 casos semilla del simulador CUBE (o DNIs reales en producción):
   - **Cliente al día:** `"Hola, mi DNI es 32109845, quiero consultar mi conexión"` → confirma conexión normal sin jerga técnica.
   - **Cliente con deuda:** `"Mi CUIT es 30712345678, estoy sin servicio"` → orienta con respeto sobre saldo pendiente y envío de comprobante.
   - **Cliente con corte:** `"Soy DNI 28456123 y no tengo internet"` → abre reclamo y entrega número oficial (`TCK-XXX`) sin mostrar códigos internos.
3. **Escalamiento humano (Handoff):** escribí `"Necesito hablar con una persona urgente"` → el hilo pasa a `requires_human`, aparece en la **Mesa de Entrada** de `/noc` y el bot queda en silencio para no pisar al operador.

### B. Prueba de Técnicos de Calle (`/tecnicos` y WhatsApp Técnicos)
1. Abrí **`http://localhost:3000/tecnicos?tech=Cuadrilla_1`**.
2. Verificá las órdenes activas asignadas, el botón de navegación GPS y el cierre con medición de potencia óptica (semáforo verde/amarillo/rojo).
3. En el copiloto de calle (o escribiendo a la línea **Nora Técnicos**), consultá: `"Pasame mi orden activa en NAP-04 y pasos para ZTE en bridge VLAN 100"` → respuesta telegráfica sin rodeos.

### C. Prueba de Gerencia y NOC (`/noc` y `/nora`)
1. Abrí **`http://localhost:3000/noc`** (o desde el enlace discreto **"Acceso Personal"** en `/`).
2. Comprobá KPIs de abonados, morosidad, nodos en estado crítico, Radar de Cuadrillas y la **Mesa de Entrada** (respondé un chat como operador humano y luego devolvé el control a Caralita).
3. En **`/nora`**, ejecutá una consulta ejecutiva/técnica (ej. `"Auditá el cliente CLI-1045 y el estado de NAP-04"`) y verificá la tarjeta de telemetría en vivo.

---

## 6. Operación Segura y Contingencia

- **Kill-Switch de emergencia:** Si necesitás pausar inmediatamente las respuestas automáticas del puente en producción, configurá `BRIDGE_KILL_SWITCH=true` en el entorno de Nora Core. El cartucho remoto (`/api/bridge/cartridge`) desactivará ambos canales de forma segura.
- **Privacidad de credenciales:** Nunca subas `.env`, `.env.local` ni la carpeta `.sessions/` al repositorio (ya están protegidos en `.gitignore`).
