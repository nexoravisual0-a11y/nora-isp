# Puente de WhatsApp (Baileys Dual-QR) — Guía de Despliegue y Operación

El puente de WhatsApp que alimenta a **Caralita · Atención al Público** (`public`) y **Nora · Soporte y Cuadrillas** (`tech`) vive en:

- `edge-bridge/wa-qr-worker/` (`src/index.ts`)

> **Importante:** Baileys mantiene sockets persistentes y sesiones en disco (`.sessions/`), por lo que **no puede correr dentro de Vercel Serverless**. Debe ejecutarse como servicio persistente en un VPS, contenedor LXC, Render (Web Service / Background Worker con disco persistente) o Railway.

## 1. Arranque local o en VPS / Render

```bash
cd edge-bridge/wa-qr-worker
npm install
npm start
```

### Healthcheck y endpoints
- `GET /health` → Verifica que el proceso esté vivo y devuelve el estado de ambas sesiones (`public` y `tech`).
- `GET /status` → Devuelve estado completo y QR en Base64 (`qrDataUrl`) para las dos sesiones.
- `POST /api/whatsapp/send` → Envío saliente autenticado con header `x-bridge-secret`.

## 2. Variables de entorno requeridas

### En el servidor del puente (`edge-bridge/wa-qr-worker`)
- `PORT` (o `WA_WORKER_PORT`, default `3030`)
- `NORA_CLOUD_URL` → `https://www.carale.ar` (a donde empuja el estado y los QR cada 3 segundos)
- `NORA_CORE_URL` → `https://www.carale.ar` (webhook entrante de mensajes)
- `EDGE_BRIDGE_SECRET` → secreto compartido idéntico al cargado en Vercel
- `TENANT_TOKEN` → token del tenant CARALE (idéntico al de Vercel)
- `WA_PUBLIC_TRIGGER_KEYWORD` → `"*"` o `"off"` en producción (en pruebas usa `"caralita"`)

### En Vercel (`nora-isp` / `https://www.carale.ar`)
- `WHATSAPP_TRANSPORT` → `edge-bridge-qr`
- `EDGE_BRIDGE_WA_URL` (o `WHATSAPP_BRIDGE_URL`) → URL pública HTTPS del puente (ej. `https://tu-puente.onrender.com` o túnel Cloudflare/Tailscale Funnel; **nunca** `localhost`)
- `EDGE_BRIDGE_SECRET` → mismo secreto compartido configurado en el puente
- `NEXT_PUBLIC_WHATSAPP_BRIDGE_URL` → opcional; si se omite, `/noc` usa el proxy interno `/api/bridge/qr-status` (recomendado para no exponer la URL directa en el navegador)
- `ADMIN_WHATSAPP_NUMBER` → opcional (default `+54 9 11 6689-6008`)
