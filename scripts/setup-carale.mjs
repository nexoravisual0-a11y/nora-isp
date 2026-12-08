#!/usr/bin/env node
/**
 * CARALE Comunicaciones — Instalador Guiado Llave en Mano (1 solo comando)
 * Pensado para administradores de ISP no desarrolladores (Windows / Linux / LXC).
 *
 * Uso:
 *   npm run setup:carale            -> Asistente interactivo guiado
 *   npm run setup:carale -- --check -> Solo verifica configuración y conectividad sin modificar archivos
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { stdin as input, stdout as output } from "node:process";

const ROOT_DIR = process.cwd();
const WORKER_DIR = path.join(ROOT_DIR, "edge-bridge", "wa-qr-worker");
const ROOT_ENV_PATH = path.join(ROOT_DIR, ".env.local");
const WORKER_ENV_PATH = path.join(WORKER_DIR, ".env");

const CHECK_ONLY = process.argv.includes("--check");
const SKIP_INSTALL = process.argv.includes("--skip-install");

function parseEnvFile(filePath) {
  const map = {};
  if (!fs.existsSync(filePath)) return map;
  const raw = fs.readFileSync(filePath, "utf-8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    map[key] = val;
  }
  return map;
}

function serializeEnv(entries, headerLines) {
  const lines = [...headerLines, ""];
  for (const [key, value] of Object.entries(entries)) {
    const safeVal = String(value ?? "").replace(/\r?\n/g, " ").trim();
    lines.push(`${key}=${safeVal}`);
  }
  return lines.join("\n") + "\n";
}

function maskSecret(val) {
  if (!val) return "(sin configurar)";
  if (val.length <= 8) return "********";
  return `${val.slice(0, 4)}...${val.slice(-4)}`;
}

function normalizePhoneList(raw) {
  if (!raw || !raw.trim()) return "";
  return raw
    .split(",")
    .map((item) => item.replace(/\D/g, ""))
    .filter((digits) => digits.length >= 8)
    .map((digits) => `+${digits}`)
    .join(",");
}

async function probeUrl(url, headers = {}, timeoutMs = 3000) {
  if (!url) return { ok: false, detail: "No configurada" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: "GET", headers, signal: controller.signal });
    clearTimeout(timer);
    return { ok: res.ok || res.status === 401 || res.status === 403, status: res.status, detail: `HTTP ${res.status}` };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      status: 0,
      detail: err instanceof Error && err.name === "AbortError" ? "Timeout (3s)" : "Sin respuesta",
    };
  }
}

function ensureDependencies() {
  const rootMods = path.join(ROOT_DIR, "node_modules");
  const workerMods = path.join(WORKER_DIR, "node_modules");
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

  if (!fs.existsSync(rootMods)) {
    console.log("\n📦 Instalando dependencias principales de Nora Core...");
    const r = spawnSync(npmCmd, ["ci"], { cwd: ROOT_DIR, stdio: "inherit" });
    if (r.status !== 0) {
      console.warn("⚠️  'npm ci' devolvió advertencia; reintentando con 'npm install'...");
      spawnSync(npmCmd, ["install"], { cwd: ROOT_DIR, stdio: "inherit" });
    }
  } else {
    console.log("✅ Dependencias de Nora Core ya instaladas.");
  }

  if (fs.existsSync(WORKER_DIR) && !fs.existsSync(workerMods)) {
    console.log("\n📦 Instalando dependencias del módulo WhatsApp Dual-QR...");
    const r = spawnSync(npmCmd, ["ci"], { cwd: WORKER_DIR, stdio: "inherit" });
    if (r.status !== 0) {
      spawnSync(npmCmd, ["install"], { cwd: WORKER_DIR, stdio: "inherit" });
    }
  } else if (fs.existsSync(workerMods)) {
    console.log("✅ Dependencias del Worker WhatsApp Dual-QR ya instaladas.");
  }
}

async function runConnectivityChecks(cfg) {
  console.log("\n🔎 Verificando conectividad del entorno (tolerante a fallos)...");

  // 1. ISPCube
  if (cfg.ISPCUBE_API_URL) {
    const base = cfg.ISPCUBE_API_URL.replace(/\/+$/, "");
    const headers = cfg.ISPCUBE_API_TOKEN ? { Authorization: `Bearer ${cfg.ISPCUBE_API_TOKEN}` } : {};
    const cubeRes = await probeUrl(`${base}/api/health`, headers, 3000);
    if (cubeRes.ok) {
      console.log(`   ✅ ISPCube (${base}): Accesible (${cubeRes.detail})`);
    } else {
      console.log(
        `   ⚠️  ISPCube (${base}): ${cubeRes.detail} — El sistema funcionará en modo resiliente (Shadow DB / cola sync_queue).`
      );
    }
  } else {
    console.log("   ℹ️  ISPCube: Sin URL configurada → Modo Seguro de Pruebas activo (MockCubeAdapter).");
  }

  // 2. Base de Datos PostgreSQL
  if (cfg.DATABASE_URL && !cfg.DATABASE_URL.includes("mock")) {
    console.log("   ✅ Base de Datos PostgreSQL: Cadena configurada.");
  } else {
    console.log("   ℹ️  Base de Datos PostgreSQL: Opcional no configurada → Modo Demo/Sandbox seguro activo.");
  }

  // 3. Motor IA (Groq / Ollama)
  if (cfg.GROQ_API_KEY) {
    console.log(`   ✅ Motor IA (Groq): Llave configurada (${maskSecret(cfg.GROQ_API_KEY)}).`);
  } else {
    const ollamaRes = await probeUrl(
      `${(cfg.OLLAMA_BASE_URL || "http://localhost:11434").replace(/\/+$/, "")}/api/tags`,
      {},
      2000
    );
    if (ollamaRes.ok) {
      console.log("   ✅ Motor IA (Ollama local): Activo y listo.");
    } else {
      console.log(
        "   ⚠️  Motor IA: Falta GROQ_API_KEY y no se detectó Ollama local. Podés agregarla luego en .env.local."
      );
    }
  }

  // 4. Servicios locales :3000 y :3030
  const [coreRes, workerRes] = await Promise.all([
    probeUrl("http://localhost:3000/api/bridge/qr-status", {}, 1500),
    probeUrl("http://localhost:3030/status", {}, 1500),
  ]);
  console.log(
    `   ${coreRes.ok ? "✅" : "ℹ️ "} Nora Core (:3000): ${coreRes.ok ? "Activo en línea" : "Listo para iniciar con 'npm run dev'"}`
  );
  console.log(
    `   ${workerRes.ok ? "✅" : "ℹ️ "} Worker WhatsApp QR (:3030): ${
      workerRes.ok ? "Activo en línea" : "Listo para iniciar con 'npm --prefix edge-bridge/wa-qr-worker start'"
    }`
  );
}

function printFinalGuide(cfg) {
  const modeLabel =
    cfg.CUBE_ADAPTER_MODE === "neon" && cfg.ISPCUBE_API_URL
      ? "PRODUCCIÓN CON ISPCUBE (Shadow DB + Sync)"
      : "MODO SEGURO DE PRUEBAS (Simulador CUBE)";

  console.log("\n======================================================================");
  console.log("🚀 CARALE COMUNICACIONES — CONFIGURACIÓN LISTA");
  console.log("======================================================================");
  console.log(`• Modo activo:         ${modeLabel}`);
  console.log(`• Técnicos WhatsApp:   ${cfg.WA_TECH_PHONES || "(cualquier número vinculado en QR Técnicos)"}`);
  console.log(`• Gerencia WhatsApp:   ${cfg.WA_MANAGEMENT_PHONES || "(pendiente de definir en .env.local)"}`);
  console.log("");
  console.log("📌 Accesos del sistema una vez iniciado:");
  console.log("   1. Portal Público + Caralita:     http://localhost:3000/");
  console.log("   2. Tablero NOC + Vincular QR WA:  http://localhost:3000/noc");
  console.log("   3. App Móvil de Cuadrillas:       http://localhost:3000/tecnicos?tech=Cuadrilla_1");
  console.log("   4. Consola de Gerencia / IA:      http://localhost:3000/nora");
  console.log("");
  console.log("▶️  Para iniciar ambos servicios ahora:");
  console.log("   Terminal 1: npm run dev");
  console.log("   Terminal 2: npm --prefix edge-bridge/wa-qr-worker start");
  console.log("======================================================================\n");
}

async function main() {
  console.log("======================================================================");
  console.log("✨ ASISTENTE DE PUESTA EN MARCHA — CARALE COMUNICACIONES (Nora ISP)");
  console.log("======================================================================");

  const existingRoot = parseEnvFile(ROOT_ENV_PATH);
  const existingWorker = parseEnvFile(WORKER_ENV_PATH);

  if (CHECK_ONLY) {
    console.log("Modo verificación (--check): no se modificará ningún archivo.\n");
    await runConnectivityChecks(existingRoot);
    printFinalGuide(existingRoot);
    return;
  }

  console.log(
    "Respondé solo los datos que tengas a mano. Si dejás un dato vacío, se conserva el actual o se activa el modo seguro sin errores.\n"
  );

  const rl = readline.createInterface({ input, output });

  const ask = async (label, currentVal = "", isSecret = false) => {
    const hint = currentVal
      ? ` [actual: ${isSecret ? maskSecret(currentVal) : currentVal}]`
      : " [Enter para omitir]";
    const ans = (await rl.question(`${label}${hint}: `)).trim();
    return ans || currentVal || "";
  };

  try {
    // 1. Conexión a ISPCube
    console.log("── 1/3 · Conexión a ISPCube ──────────────────────────────────────────");
    const ispcubeUrl = await ask(
      "URL del servidor ISPCube (ej. http://192.168.1.10:8080)",
      existingRoot.ISPCUBE_API_URL || ""
    );
    const ispcubeToken = ispcubeUrl
      ? await ask("Token API de ISPCube", existingRoot.ISPCUBE_API_TOKEN || "", true)
      : existingRoot.ISPCUBE_API_TOKEN || "";

    // 2. Acceso inicial y Base de Datos
    console.log("\n── 2/3 · Acceso Inicial del Sistema ──────────────────────────────────");
    const tenantToken =
      (await ask("Llave / Token del Tenant CARALE", existingRoot.TENANT_TOKEN || "carale-dev-token")) ||
      "carale-dev-token";
    const groqKey = await ask("API Key de IA (Groq)", existingRoot.GROQ_API_KEY || "", true);
    const databaseUrl = await ask(
      "Cadena PostgreSQL / Neon (DATABASE_URL)",
      existingRoot.DATABASE_URL || "",
      true
    );

    // 3. Números autorizados WhatsApp (Técnicos y Gerencia)
    console.log("\n── 3/3 · Números Autorizados de WhatsApp ─────────────────────────────");
    const techPhonesRaw = await ask(
      "Teléfonos de Técnicos/Cuadrillas (ej. +5493786111111,+5493786222222)",
      existingRoot.WA_TECH_PHONES || ""
    );
    const mgmtPhonesRaw = await ask(
      "Teléfonos de Gerencia/Dirección (ej. +5493786414533)",
      existingRoot.WA_MANAGEMENT_PHONES || ""
    );

    rl.close();

    const techPhones = normalizePhoneList(techPhonesRaw);
    const mgmtPhones = normalizePhoneList(mgmtPhonesRaw);

    const hasRealCube = Boolean(ispcubeUrl && ispcubeToken);
    const hasRealDb = Boolean(databaseUrl && !databaseUrl.includes("mock"));
    const cubeAdapterMode = hasRealCube && hasRealDb ? "neon" : "mock";
    const demoMode = hasRealDb ? "false" : "true";
    const bridgeSecret =
      existingRoot.EDGE_BRIDGE_SECRET ||
      existingWorker.EDGE_BRIDGE_SECRET ||
      `carale_${crypto.randomBytes(16).toString("hex")}`;

    // Fusionar preservando cualquier clave previa que el usuario ya tuviera en .env.local
    const nextRootEnv = {
      ...existingRoot,
      DATABASE_URL: databaseUrl,
      CUBE_ADAPTER_MODE: cubeAdapterMode,
      DEMO_MODE: demoMode,
      ISPCUBE_API_URL: ispcubeUrl,
      ISPCUBE_API_TOKEN: ispcubeToken,
      USE_EXTERNAL_API: existingRoot.USE_EXTERNAL_API || "true",
      GROQ_API_KEY: groqKey,
      OLLAMA_BASE_URL: existingRoot.OLLAMA_BASE_URL || "http://localhost:11434",
      OLLAMA_MODEL: existingRoot.OLLAMA_MODEL || "qwen2.5:latest",
      WHATSAPP_TRANSPORT: existingRoot.WHATSAPP_TRANSPORT || "edge-bridge-qr",
      EDGE_BRIDGE_WA_URL: existingRoot.EDGE_BRIDGE_WA_URL || "http://localhost:3030",
      WA_WORKER_PORT: existingRoot.WA_WORKER_PORT || "3030",
      NORA_CORE_URL: existingRoot.NORA_CORE_URL || "http://localhost:3000",
      NORA_CLOUD_URL: existingRoot.NORA_CLOUD_URL || "https://nora-isp.vercel.app",
      TENANT_TOKEN: tenantToken,
      EDGE_BRIDGE_SECRET: bridgeSecret,
      BRIDGE_KILL_SWITCH: existingRoot.BRIDGE_KILL_SWITCH || "false",
      WA_TECH_PHONES: techPhones,
      WA_MANAGEMENT_PHONES: mgmtPhones,
    };

    const nextWorkerEnv = {
      ...existingWorker,
      WA_WORKER_PORT: nextRootEnv.WA_WORKER_PORT,
      NORA_CORE_URL: nextRootEnv.NORA_CORE_URL,
      NORA_CLOUD_URL: nextRootEnv.NORA_CLOUD_URL,
      TENANT_TOKEN: tenantToken,
      EDGE_BRIDGE_SECRET: bridgeSecret,
      ISPCUBE_API_URL: ispcubeUrl,
      CUBE_ADAPTER_MODE: cubeAdapterMode,
    };

    fs.writeFileSync(
      ROOT_ENV_PATH,
      serializeEnv(nextRootEnv, [
        "# Generado automáticamente por scripts/setup-carale.mjs (no subir a Git)",
        `# Fecha: ${new Date().toISOString()}`,
      ]),
      "utf-8"
    );
    console.log("\n✅ Configuración guardada de forma segura en .env.local");

    if (fs.existsSync(WORKER_DIR)) {
      fs.writeFileSync(
        WORKER_ENV_PATH,
        serializeEnv(nextWorkerEnv, [
          "# Generado automáticamente por scripts/setup-carale.mjs (no subir a Git)",
          `# Fecha: ${new Date().toISOString()}`,
        ]),
        "utf-8"
      );
      console.log("✅ Configuración del Worker Dual-QR sincronizada en edge-bridge/wa-qr-worker/.env");
    }

    if (!SKIP_INSTALL) {
      ensureDependencies();
    }

    // Inicialización de tablas SQL si hay DATABASE_URL real
    if (hasRealDb && fs.existsSync(path.join(ROOT_DIR, "scripts", "init-db.mjs"))) {
      console.log("\n🗄️  Verificando/inicializando tablas en PostgreSQL...");
      const initRes = spawnSync(process.execPath, [path.join(ROOT_DIR, "scripts", "init-db.mjs")], {
        cwd: ROOT_DIR,
        stdio: "inherit",
      });
      if (initRes.status !== 0) {
        console.warn("⚠️  No se pudo inicializar la base ahora (sin conexión). Podés reintentar luego con: node scripts/init-db.mjs");
      }
    }

    await runConnectivityChecks(nextRootEnv);
    printFinalGuide(nextRootEnv);
  } catch (err) {
    rl.close();
    console.error("❌ Error durante el asistente:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

main();
