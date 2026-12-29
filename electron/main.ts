import { app, BrowserWindow, ipcMain, dialog, safeStorage, Menu, screen, shell, session } from "electron";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import https from "node:https";
import { execFile } from "node:child_process";
import Database from "better-sqlite3";
import QRCode from "qrcode";
import { openDatabase } from "./store";
import { logger } from "./logger";
import { computeDeviceFingerprint, evaluateLicense, verifyEd25519LicenseSignature, type SignedLicenseToken } from "./licensing";
import { buildPixPayload } from "./pix";
import { buildCashDrawerCommand, buildEscPosDanfeBuffer, buildEscPosReceiptBuffer, sendRawBytesToWindowsPrinter } from "./escpos";
import { readWeightFromSerialScale } from "./scaleSerial";
import {
  appendQrCodeToSignedNfce, buildUnsignedNfceXml, cancelNfceOnSefaz, checkSefazStatus,
  consultNfceProtocol, getNfceEndpoints, inutilizeNfceRange, parsePfxCertificate, signXmlNode, transmitNfceToSefaz, type FiscalEmitConfig
} from "./nfce";
import {
  cancelMercadoPagoPointOrder, checkDynamicPixStatus, checkMercadoPagoPointOrder,
  createDynamicPixCharge, createMercadoPagoPointOrder
} from "./payments";
import { createCloudSyncManager } from "./cloudSync";
import { buildCalibrationTestHtml, exportLabelPdf, printLabelHtml } from "./labels/printEngine";

function encryptSecret(plain: string): string {
  const clean = plain || "";
  if (!clean) return "";
  if (safeStorage.isEncryptionAvailable()) {
    return "enc:" + safeStorage.encryptString(clean).toString("base64");
  }
  return "b64:" + Buffer.from(clean, "utf8").toString("base64");
}

function decryptSecret(stored: string | null | undefined): string {
  if (!stored) return "";
  if (stored.startsWith("enc:")) {
    if (!safeStorage.isEncryptionAvailable()) {
      logger.warn("security", "safeStorage indisponível ao tentar descriptografar segredo.");
      return "";
    }
    try {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), "base64"));
    } catch (err) {
      logger.warn("security", "Falha ao descriptografar segredo (chave DPAPI de outro computador/usuário).", err);
      return "";
    }
  }
  if (stored.startsWith("b64:")) {
    try {
      return Buffer.from(stored.slice(4), "base64").toString("utf8");
    } catch {
      return "";
    }
  }
  return stored;
}

function assertSafeCertificatePath(certPath: string): string {
  const clean = String(certPath || "").trim();
  if (!clean) throw new Error("Informe o caminho do certificado digital A1 (.pfx / .p12).");
  if (clean.startsWith("\\\\") || clean.startsWith("//")) {
    throw new Error("Caminhos de rede UNC não são permitidos para o certificado digital.");
  }
  const ext = path.extname(clean).toLowerCase();
  if (ext !== ".pfx" && ext !== ".p12") {
    throw new Error("O certificado digital deve ser um arquivo .pfx ou .p12.");
  }
  if (!fs.existsSync(clean)) throw new Error("Arquivo de certificado A1 não encontrado.");
  const stat = fs.statSync(clean);
  if (stat.size > 2 * 1024 * 1024) throw new Error("Arquivo de certificado excede o limite de 2 MB.");
  return clean;
}

let mainWindow: BrowserWindow | null = null;
let customerDisplayWindow: BrowserWindow | null = null;
let customerDisplayLoaded = false;
let db: ReturnType<typeof openDatabase>;
let cloudSync: ReturnType<typeof createCloudSyncManager>;
let syncTimer: ReturnType<typeof setInterval> | null = null;
let contingencyTimer: ReturnType<typeof setInterval> | null = null;
let contingencyRunning = false;
let databasePath = "";
type PrinterSettings = { printerName:string; paperWidth:58|80; directPrint:boolean; autoOpenDrawer:boolean; drawerPin:0|1; rawEscPosPrint:boolean };
const defaultPrinterSettings:PrinterSettings = { printerName:"", paperWidth:80, directPrint:false, autoOpenDrawer:false, drawerPin:0, rawEscPosPrint:false };
function printerSettingsPath() { return path.join(app.getPath("userData"), "printer-settings.json"); }
function readPrinterSettings():PrinterSettings {
  try {
    const raw=JSON.parse(fs.readFileSync(printerSettingsPath(),"utf8"));
    return {
      printerName:typeof raw.printerName==="string"?raw.printerName:"",
      paperWidth:raw.paperWidth===58?58:80,
      directPrint:raw.directPrint===true,
      autoOpenDrawer:raw.autoOpenDrawer===true,
      drawerPin:raw.drawerPin===1?1:0,
      rawEscPosPrint:raw.rawEscPosPrint===true
    };
  } catch { return {...defaultPrinterSettings}; }
}
function writePrinterSettings(input:Partial<PrinterSettings>):PrinterSettings {
  const current=readPrinterSettings();
  const next:PrinterSettings={
    printerName:typeof input.printerName==="string"?input.printerName.slice(0,250):current.printerName,
    paperWidth:input.paperWidth===58?58:input.paperWidth===80?80:current.paperWidth,
    directPrint:typeof input.directPrint==="boolean"?input.directPrint:current.directPrint,
    autoOpenDrawer:typeof input.autoOpenDrawer==="boolean"?input.autoOpenDrawer:current.autoOpenDrawer,
    drawerPin:input.drawerPin===1?1:input.drawerPin===0?0:current.drawerPin,
    rawEscPosPrint:typeof input.rawEscPosPrint==="boolean"?input.rawEscPosPrint:current.rawEscPosPrint
  };
  fs.writeFileSync(printerSettingsPath(),JSON.stringify(next,null,2),{encoding:"utf8",mode:0o600});
  return next;
}

type OperatorSession = { id:string; name:string; role:"admin"|"manager"|"operator"; unit_id?:string|null };
const sessions = new Map<number,OperatorSession>();
const loginAttempts = new Map<number,{count:number;blockedUntil:number}>();
const operatorPermissions:Record<string,Array<"admin"|"manager"|"operator">> = {
  "products:list":["admin","manager","operator"], "products:list-all":["admin","manager"], "products:set-active":["admin","manager"], "products:save":["admin","manager","operator"], "products:search":["admin","manager","operator"],
  "customers:list":["admin","manager","operator"], "customers:save":["admin","manager","operator"], "suppliers:list":["admin","manager","operator"], "suppliers:save":["admin","manager"],
  "stock:movements":["admin","manager","operator"], "stock:adjust":["admin","manager"], "stock:insights":["admin","manager"],
  "purchases:list":["admin","manager"], "purchases:create":["admin","manager"], "purchases:items":["admin","manager"],
  "payables:list":["admin"], "payables:payments":["admin"], "payables:pay":["admin"], "finance:overview":["admin"], "reports:management":["admin","manager"],
  "sales:list":["admin","manager","operator"], "sales:payment-totals":["admin","manager"], "sales:create":["admin","manager","operator"], "sales:cancel":["admin","manager","operator"], "sales:items":["admin","manager","operator"], "sales:details":["admin","manager","operator"], "sales:print-receipt":["admin","manager","operator"],
  "sales:held:list":["admin","manager","operator"], "sales:held:save":["admin","manager","operator"], "sales:held:delete":["admin","manager","operator"],
  "printer:settings:get":["admin","manager","operator"], "printer:settings:save":["admin"], "printer:list":["admin","manager"], "printer:open-drawer":["admin","manager","operator"],
  "store:settings:get":["admin","manager","operator"], "store:settings:save":["admin"], "pix:qr":["admin","manager","operator"],
  "fiscal:settings:get":["admin","manager","operator"], "fiscal:settings:save":["admin"], "fiscal:select-certificate":["admin"], "fiscal:test-certificate":["admin"],
  "fiscal:documents:list":["admin","manager","operator"], "fiscal:emit":["admin","manager","operator"], "fiscal:retransmit":["admin","manager","operator"], "fiscal:cancel":["admin","manager"], "fiscal:print-danfe":["admin","manager","operator"], "fiscal:status":["admin","manager"], "fiscal:inutilize":["admin"], "fiscal:export-xmls":["admin","manager"],
  "payments:integrations:get":["admin","manager","operator"], "payments:integrations:save":["admin"],
  "payments:pix:create":["admin","manager","operator"], "payments:pix:status":["admin","manager","operator"],
  "payments:point:create":["admin","manager","operator"], "payments:point:status":["admin","manager","operator"], "payments:point:cancel":["admin","manager","operator"],
  "cash:current":["admin","manager","operator"], "cash:open":["admin","manager","operator"], "cash:close":["admin","manager","operator"], "cash:summary":["admin","manager","operator"], "cash:movements":["admin","manager","operator"], "cash:movement":["admin","manager","operator"], "cash:sessions":["admin","manager"],
  "audit:list":["admin","manager"],
  "cloud:status":["admin","manager","operator"], "cloud:configure":["admin"], "cloud:sign-in":["admin"], "cloud:sign-up":["admin"],
  "cloud:sign-out":["admin"], "cloud:tenants:list":["admin"], "cloud:company:create":["admin"],
  "cloud:terminal:bind":["admin"], "cloud:sync:toggle":["admin"], "cloud:sync:now":["admin","manager","operator"],
  "cloud:outbox:list":["admin"], "cloud:outbox:retry-failed":["admin"],
  "database:restore":["admin"], "database:backup":["admin"],
  "labels:templates:list":["admin","manager","operator"], "labels:templates:save":["admin","manager"], "labels:templates:duplicate":["admin","manager"], "labels:templates:delete":["admin","manager"], "labels:templates:versions":["admin","manager","operator"], "labels:templates:import":["admin","manager"],
  "labels:papers:list":["admin","manager","operator"], "labels:papers:save":["admin","manager"], "labels:papers:delete":["admin"],
  "labels:printers:list":["admin","manager","operator"], "labels:printers:save":["admin","manager"],
  "labels:calibrations:list":["admin","manager","operator"], "labels:calibrations:save":["admin","manager"],
  "labels:automation:get":["admin","manager","operator"], "labels:automation:save":["admin"],
  "labels:pending:list":["admin","manager","operator"], "labels:pending:update":["admin","manager","operator"],
  "labels:notifications:list":["admin","manager","operator"], "labels:notifications:update":["admin","manager","operator"],
  "labels:jobs:list":["admin","manager","operator"], "labels:jobs:items":["admin","manager","operator"], "labels:jobs:create":["admin","manager","operator"], "labels:jobs:update-status":["admin","manager","operator"],
  "labels:print-html":["admin","manager","operator"], "labels:export-pdf":["admin","manager","operator"], "labels:print-calibration-test":["admin","manager"],
  "labels:import-image":["admin","manager","operator"], "labels:export-template-file":["admin","manager","operator"], "labels:import-template-file":["admin","manager"],
  "operators:list":["admin","manager"], "operators:create":["admin"], "operators:set-active":["admin"], "operators:change-pin":["admin"],
  "permissions:get":["admin","manager","operator"], "permissions:get-for":["admin"], "permissions:save":["admin"],
  "runtime:settings:get":["admin","manager","operator"], "runtime:settings:save":["admin"],
  "intelligence:overview":["admin","manager"], "stock:forecast":["admin","manager"], "autopilot:actions":["admin","manager","operator"],
  "pricing:simulate":["admin","manager"], "returns:list":["admin","manager","operator"], "returns:create":["admin","manager","operator"],
  "purchase_orders:list":["admin","manager"], "purchase_orders:items":["admin","manager"], "purchase_orders:create":["admin","manager"], "purchase_orders:receive":["admin","manager"],
  "crm:details":["admin","manager","operator"], "crm:profile:save":["admin","manager","operator"], "crm:loyalty:adjust":["admin","manager"], "crm:campaigns:list":["admin","manager"], "crm:campaigns:create":["admin","manager"],
  "commissions:rules:list":["admin","manager"], "commissions:rules:save":["admin"], "commissions:list":["admin","manager","operator"],
  "tasks:list":["admin","manager","operator"], "tasks:save":["admin","manager"], "tasks:update":["admin","manager","operator"],
  "inventory:counts:list":["admin","manager","operator"], "inventory:counts:create":["admin","manager","operator"], "inventory:counts:items":["admin","manager","operator"], "inventory:counts:upsert":["admin","manager","operator"], "inventory:counts:apply":["admin","manager"],
  "units:list":["admin","manager","operator"], "units:save":["admin"], "units:transfers:list":["admin","manager"], "units:transfers:create":["admin","manager"],
  "catalog:media:list":["admin","manager","operator"], "catalog:media:save":["admin","manager"],
  "audit:analytics":["admin","manager"], "approvals:resolve":["admin","manager"], "assistant:ask":["admin","manager","operator"],
  "universal:profile:get":["admin","manager","operator"], "universal:profile:save":["admin","manager"], "universal:profile:preset":["admin","manager"],
  "universal:kits:get":["admin","manager","operator"], "universal:kits:save":["admin","manager"],
  "universal:expiring:list":["admin","manager","operator"],
  "universal:receivables:list":["admin","manager","operator"], "universal:receivables:create":["admin","manager","operator"],
  "universal:receivables:pay":["admin","manager","operator"], "universal:receivables:payments":["admin","manager","operator"],
  "universal:quotes:list":["admin","manager","operator"], "universal:quotes:save":["admin","manager","operator"], "universal:quotes:status":["admin","manager","operator"],
  "universal:tables:list":["admin","manager","operator"], "universal:tables:save":["admin","manager"], "universal:tables:open":["admin","manager","operator"],
  "universal:tables:add-item":["admin","manager","operator"], "universal:tables:item-status":["admin","manager","operator"],
  "universal:tables:remove-item":["admin","manager","operator"], "universal:tables:status":["admin","manager","operator"],
  "universal:os:list":["admin","manager","operator"], "universal:os:save":["admin","manager","operator"],
  "universal:expenses:list":["admin","manager"], "universal:expenses:save":["admin","manager"], "universal:expenses:delete":["admin"],
  "universal:card-fees:list":["admin","manager"], "universal:card-fees:save":["admin"],
  "universal:dre:report":["admin","manager"],
  "universal:import:csv-file":["admin","manager"], "universal:import:nfe-xml-file":["admin","manager"],
  "customer-display:open":["admin","manager","operator"], "customer-display:update":["admin","manager","operator"], "customer-display:close":["admin","manager","operator"],
  "diagnostics:read":["admin"], "diagnostics:export":["admin"],
  "app:open-external":["admin","manager","operator"],
  "scale:read-weight":["admin","manager","operator"],
  "license:status":["admin","manager","operator"], "license:save":["admin"], "license:check-online":["admin","manager","operator"]
};
function assertMainFrame(event:Electron.IpcMainInvokeEvent) {
  if(event.senderFrame !== event.sender.mainFrame) throw new Error("Origem IPC não autorizada.");
}
function protectedHandle(channel:string, listener:(event:Electron.IpcMainInvokeEvent,...args:any[])=>any) {
  ipcMain.handle(channel,(event,...args)=>{
    assertMainFrame(event);
    const session=sessions.get(event.sender.id);
    if(!session) throw new Error("Sessão encerrada. Entre novamente com seu PIN.");
    const current=db.getOperatorSession(session.id) as OperatorSession|null;
    if(!current){sessions.delete(event.sender.id);throw new Error("Operador inativo. Entre novamente com outro usuário.");}
    sessions.set(event.sender.id,current);
    const allowed=operatorPermissions[channel]||["admin"];
    if(!allowed.includes(current.role)) {
      db.logAccessDenied(current, channel, `Perfil ${current.role} bloqueado no IPC.`);
      throw new Error("Seu perfil não tem permissão para esta operação.");
    }
    return listener(event,...args);
  });
}

function createWindow() {
  const isDevelopment = Boolean(process.env.VITE_DEV_SERVER_URL);
  mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 960, minHeight: 640,
    backgroundColor: "#f4f6f8",
    title: "SMKON PDV",
    icon: path.join(app.getAppPath(), "build", "icon.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      devTools: isDevelopment
    }
  });
  mainWindow.removeMenu();
  mainWindow.setMenuBarVisibility(false);
  mainWindow.maximize();
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(wa\.me|api\.whatsapp\.com)\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const isAllowed = (devUrl && url.startsWith(devUrl)) || url.startsWith("file://");
    if (!isAllowed) event.preventDefault();
  });
  const webContentsId=mainWindow.webContents.id;
  mainWindow.webContents.on("render-process-gone", (_e, details) => {
    logger.error("renderer", "Processo de renderização encerrado inesperadamente", details);
  });
  mainWindow.webContents.once("destroyed",()=>{
    sessions.delete(webContentsId);loginAttempts.delete(webContentsId);
    if (customerDisplayWindow && !customerDisplayWindow.isDestroyed()) {
      customerDisplayWindow.close();
      customerDisplayWindow = null;
    }
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) mainWindow.loadURL(devUrl);
  else mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
}

type CustomerDisplayPayload = {
  storeName: string;
  items: Array<{ name: string; quantity: number; lineTotal: number }>;
  subtotal: number;
  discount: number;
  total: number;
  changeAmount?: number;
  statusMessage?: string;
};

function getBrandMarkDataUri(): string {
  const candidates = [
    path.join(app.getAppPath(), "dist", "branding", "monogram-gold.webp"),
    path.join(app.getAppPath(), "public", "branding", "monogram-gold.webp")
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return `data:image/webp;base64,${fs.readFileSync(candidate).toString("base64")}`;
      }
    } catch {
      // tenta o próximo caminho; a marca textual permanece como fallback
    }
  }
  return "";
}

function renderCustomerDisplayBody(payload: CustomerDisplayPayload) {
  const esc = (s: string) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c] || c));
  const brl = (n: number) => Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const items = Array.isArray(payload.items) ? payload.items : [];
  const markUri = getBrandMarkDataUri();
  const mark = markUri ? `<img class="brand-mark" src="${markUri}" alt="SMKON" />` : "";
  const rows = items.length
    ? items.map((it) => `<div class="row"><span>${Number(it.quantity) || 0}× ${esc(it.name)}</span><b>${brl(it.lineTotal)}</b></div>`).join("")
    : `<div class="idle">Aguardando atendimento · Bem-vindo(a)!</div>`;
  return `<header><div class="brand">${mark}<h1>${esc(payload.storeName || "SMKON PDV")}</h1></div><span>ATENDIMENTO AO CLIENTE</span></header>
    <div class="list">${rows}</div>
    <footer>
      <div class="meta">
        <span>Subtotal: ${brl(payload.subtotal)}</span>
        ${payload.discount > 0 ? `<span>Desconto: -${brl(payload.discount)}</span>` : ""}
        ${payload.changeAmount && payload.changeAmount > 0 ? `<span class="status">Troco: ${brl(payload.changeAmount)}</span>` : ""}
        ${payload.statusMessage ? `<span class="status">${esc(payload.statusMessage)}</span>` : ""}
      </div>
      <div class="total">${brl(payload.total)}</div>
    </footer>`;
}

function renderCustomerDisplayHtml(payload: CustomerDisplayPayload) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"/><title>Tela do Cliente</title><style>
    *{box-sizing:border-box;font-family:Inter,Segoe UI,sans-serif}
    body{margin:0;background:#0b0c0e;color:#f5f6f7;display:flex;flex-direction:column;height:100vh;padding:28px 36px}
    header{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #c8a45d;padding-bottom:16px;gap:18px}
    .brand{display:flex;align-items:center;gap:12px;min-width:0}
    .brand-mark{width:38px;height:38px;object-fit:contain;flex-shrink:0}
    header h1{margin:0;font-size:26px;letter-spacing:.6px;color:#c8a45d;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    header span{font-size:14px;color:#9aa0a8;white-space:nowrap}
    .list{flex:1;overflow:auto;padding:20px 0;display:flex;flex-direction:column;gap:12px}
    .row{display:flex;justify-content:space-between;align-items:center;font-size:22px;padding:12px 16px;background:#181a1e;border:1px solid #2a2d33;border-radius:12px;font-variant-numeric:tabular-nums;gap:16px}
    .idle{margin:auto;font-size:28px;color:#9aa0a8;text-align:center}
    footer{border-top:1px solid #c8a45d;padding-top:18px;display:flex;justify-content:space-between;align-items:flex-end;gap:18px}
    .meta{font-size:16px;color:#d3d7dd;display:flex;flex-direction:column;gap:4px}
    .total{font-size:52px;font-weight:800;color:#c8a45d;font-variant-numeric:tabular-nums;line-height:1;white-space:nowrap}
    .status{margin-top:8px;color:#6bd88c;font-size:20px;font-weight:700}
  </style></head><body>
    ${renderCustomerDisplayBody(payload)}
  </body></html>`;
}

function openOrUpdateCustomerDisplay(payload?: CustomerDisplayPayload, forceOpen = false) {
  if (!customerDisplayWindow || customerDisplayWindow.isDestroyed()) {
    if (!forceOpen) return { open: false };
    const displays = screen.getAllDisplays();
    const external = displays.find((d) => d.bounds.x !== 0 || d.bounds.y !== 0) || displays[0];
    customerDisplayWindow = new BrowserWindow({
      x: external.bounds.x + 40,
      y: external.bounds.y + 40,
      width: Math.min(1024, external.workAreaSize.width),
      height: Math.min(680, external.workAreaSize.height),
      title: "SMKON PDV · Tela do Cliente",
      autoHideMenuBar: true,
      backgroundColor: "#0b0c0e",
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    customerDisplayLoaded = false;
    customerDisplayWindow.removeMenu();
    customerDisplayWindow.on("closed", () => { customerDisplayWindow = null; customerDisplayLoaded = false; });
  }
  const safePayload = payload || { storeName: "SMKON PDV", items: [], subtotal: 0, discount: 0, total: 0 };
  // Após a primeira carga, atualiza apenas o conteúdo do body para evitar piscar/recarregar a tela do cliente.
  if (customerDisplayLoaded && !customerDisplayWindow.webContents.isLoading()) {
    const script = `document.body.innerHTML = ${JSON.stringify(renderCustomerDisplayBody(safePayload))};`;
    customerDisplayWindow.webContents.executeJavaScript(script).catch(() => {});
    return { open: true };
  }
  customerDisplayWindow.webContents.once("did-finish-load", () => { customerDisplayLoaded = true; });
  const html = renderCustomerDisplayHtml(safePayload);
  customerDisplayWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {});
  return { open: true };
}

function getLicensePath() {
  return path.join(app.getPath("userData"), "license.json");
}

function getDeviceFingerprint() {
  const machineSeed = `${os.hostname()}-${os.userInfo().username}-${app.getPath("userData")}`;
  return computeDeviceFingerprint(machineSeed, process.platform, process.arch);
}

process.on("uncaughtException", (err) => { logger.error("main", "Uncaught exception", err); });
process.on("unhandledRejection", (reason) => { logger.error("main", "Unhandled rejection", reason); });

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  logger.init(app.getPath("userData"));
  logger.info("main", "Inicializando SMKON PDV", { version: app.getVersion(), platform: process.platform, arch: process.arch });
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, callback) => callback(false));
  if (!process.env.VITE_DEV_SERVER_URL) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          "Content-Security-Policy": [
            "default-src 'self' data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https:;"
          ]
        }
      });
    });
  }
  app.on("browser-window-created", (_event, window) => { window.removeMenu(); });
  databasePath = path.join(app.getPath("userData"), "smkon-pdv.sqlite");
  try {
    db = openDatabase(databasePath);
  } catch (err) {
    logger.error("main", "Falha fatal ao inicializar banco de dados local", err);
    dialog.showErrorBox(
      "SMKON PDV — Erro ao iniciar",
      `Não foi possível inicializar o banco de dados local.\n\nDetalhe: ${err instanceof Error ? err.message : String(err)}`
    );
    app.quit();
    return;
  }
  try {
    const check = db.pragma("integrity_check") as Array<{ integrity_check: string }>;
    logger.info("db", "Verificação de integridade SQLite", check);
  } catch (err) {
    logger.error("db", "Falha na verificação de integridade SQLite", err);
  }
  cloudSync = createCloudSyncManager({
    db,
    userDataDir: app.getPath("userData"),
    appVersion: app.getVersion(),
    encryptSecret,
    decryptSecret
  });
  registerHandlers();
  createWindow();
  syncTimer = setInterval(() => { cloudSync.syncNow().catch(() => {}); }, 45_000);
  contingencyTimer = setInterval(() => {
    if (contingencyRunning) return;
    contingencyRunning = true;
    (async () => {
      try {
        const rawSettings = db.getFiscalSettingsRaw();
        if (!rawSettings || !rawSettings.enabled || !rawSettings.cert_path) return;
        const docs = db.listContingencyFiscalDocuments();
        if (!docs.length) return;
        const certPath = assertSafeCertificatePath(rawSettings.cert_path);
        const certPass = decryptSecret(rawSettings.cert_password_enc);
        if (!certPass) return;
        const { certPem, keyPem } = parsePfxCertificate(certPath, certPass);
        for (const doc of docs) {
          if (!doc.xml_content) continue;
          try {
            const sefaz = await transmitNfceToSefaz({
              finalNfeXml: doc.xml_content,
              uf: rawSettings.uf || "SP",
              environment: doc.environment === 1 ? 1 : 2,
              certPem,
              keyPem
            });
            if (sefaz.cStat === "100" || sefaz.cStat === "150") {
              db.saveFiscalDocument({
                id: doc.id,
                sale_id: doc.sale_id,
                sale_number: doc.sale_number,
                chave: doc.chave,
                serie: doc.serie,
                number: doc.number,
                environment: doc.environment,
                tp_emis: doc.tp_emis,
                status: "authorized",
                c_stat: sefaz.cStat,
                x_motivo: sefaz.xMotivo,
                protocol: sefaz.nProt,
                qr_code_url: doc.qr_code_url,
                xml_content: sefaz.nfeProcXml || doc.xml_content
              });
              logger.info("fiscal", "Contingência retransmitida automaticamente", { chave: doc.chave, nProt: sefaz.nProt });
            }
          } catch (err) {
            logger.warn("fiscal", "Falha ao retransmitir contingência em segundo plano", { chave: doc.chave, err: err instanceof Error ? err.message : String(err) });
          }
        }
      } catch (err) {
        logger.warn("fiscal", "Erro no worker de retransmissão de contingência", err);
      } finally {
        contingencyRunning = false;
      }
    })();
  }, 5 * 60_000);
  app.on("before-quit", () => {
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
    if (contingencyTimer) { clearInterval(contingencyTimer); contingencyTimer = null; }
    try {
      db?.pragma("wal_checkpoint(TRUNCATE)");
      db?.close();
    } catch (err) {
      logger.warn("db", "Erro ao encerrar SQLite no before-quit", err);
    }
  });
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });

function registerHandlers() {
  ipcMain.handle("auth:status", (event) => { assertMainFrame(event); return db.authStatus(); });
  ipcMain.handle("auth:current", (event) => {
    assertMainFrame(event);
    const session=sessions.get(event.sender.id);
    if(!session)return null;
    const current=db.getOperatorSession(session.id) as OperatorSession|null;
    if(!current){sessions.delete(event.sender.id);return null;}
    sessions.set(event.sender.id,current);return current;
  });
  ipcMain.handle("auth:setup-admin", (event,_name:string,_pin:string) => {
    assertMainFrame(event);
    const operator=db.createFirstAdmin(_name,_pin) as OperatorSession;
    sessions.set(event.sender.id,operator);
    return operator;
  });
  ipcMain.handle("auth:login", (event,_pin:string) => {
    assertMainFrame(event);
    const now=Date.now(), attempt=loginAttempts.get(event.sender.id);
    if(attempt && attempt.blockedUntil>now) throw new Error("Muitas tentativas. Aguarde 60 segundos e tente novamente.");
    try {
      const operator=db.authenticateOperator(_pin) as OperatorSession;
      sessions.set(event.sender.id,operator);
      loginAttempts.delete(event.sender.id);
      return operator;
    } catch(error) {
      const next={count:(attempt?.count||0)+1,blockedUntil:0};
      if(next.count>=5){next.count=0;next.blockedUntil=now+60_000;}
      loginAttempts.set(event.sender.id,next);
      throw error;
    }
  });
  ipcMain.handle("auth:logout", (event) => { assertMainFrame(event); sessions.delete(event.sender.id); return {success:true}; });
  protectedHandle("operators:list",()=>db.listOperators());
  protectedHandle("operators:create",(_event,name:string,pin:string,role:"admin"|"manager"|"operator",unitId?:string|null)=>db.createOperator(name,pin,role,unitId));
  protectedHandle("operators:set-active",(event,id:string,active:boolean)=>{
    const result=db.setOperatorActive(id,active);
    if(!active) for(const [webId,session] of sessions) if(session.id===id) sessions.delete(webId);
    return result;
  });
  protectedHandle("operators:change-pin",(event,id:string,pin:string)=>{
    const result=db.changeOperatorPin(id,pin);
    for(const [webId,session] of sessions) if(session.id===id && webId!==event.sender.id) sessions.delete(webId);
    return result;
  });
  protectedHandle("products:list", (event) => db.listProducts(sessions.get(event.sender.id)));
  protectedHandle("products:list-all", (event) => db.listAllProducts(sessions.get(event.sender.id)));
  protectedHandle("products:search", (event, query: string, category?: string, limit?: number, offset?: number) =>
    db.platform.searchProductsFast(query, category, limit, offset, sessions.get(event.sender.id))
  );
  protectedHandle("products:set-active", (_event, id:string, active:boolean) => db.setProductActive(id,active));
  protectedHandle("products:save", (event, product) => db.saveProduct(product, sessions.get(event.sender.id)));
  protectedHandle("customers:list", () => db.listCustomers());
  protectedHandle("customers:save", (event, person) => db.saveCustomer(person, sessions.get(event.sender.id)!));
  protectedHandle("suppliers:list", () => db.listSuppliers());
  protectedHandle("suppliers:save", (event, person) => db.saveSupplier(person, sessions.get(event.sender.id)!));
  protectedHandle("stock:movements", () => db.listStockMovements());
  protectedHandle("stock:insights", (_event, asOfDate:string) => db.inventoryInsights(asOfDate));
  protectedHandle("purchases:list", () => db.listPurchases());
  protectedHandle("purchases:create", (event, input) => db.createPurchase(input, sessions.get(event.sender.id)!));
  protectedHandle("purchases:items", (_event, purchaseId:string) => db.listPurchaseItems(purchaseId));
  protectedHandle("payables:list", () => db.listPayables());
  protectedHandle("payables:payments", (_event, payableId:string) => db.listPayablePayments(payableId));
  protectedHandle("payables:pay", (event, input) => db.registerPayablePayment(input, sessions.get(event.sender.id)!));
  protectedHandle("finance:overview", (_event, fromDate:string, toDate:string) => db.financialOverview(fromDate,toDate));
  protectedHandle("reports:management", (_event, fromDate:string, toDate:string) => db.managementReport(fromDate,toDate));
  protectedHandle("stock:adjust", (event, productId: string, movementType: string, quantity: number, reason: string) => db.adjustStock(productId,movementType,quantity,reason,sessions.get(event.sender.id)!));
  protectedHandle("sales:list", () => db.listSales());
  protectedHandle("sales:payment-totals", () => db.paymentTotals());
  protectedHandle("sales:create", (event, sale) => {
    const fp = getDeviceFingerprint();
    const pubKey = process.env.SMKON_LICENSE_PUBLIC_KEY_PEM || "";
    let token: SignedLicenseToken | null = null;
    try {
      token = JSON.parse(fs.readFileSync(getLicensePath(), "utf8")) as SignedLicenseToken;
    } catch {
      token = null;
    }
    if (token) {
      if (pubKey && !verifyEd25519LicenseSignature(token, pubKey)) {
        throw new Error("Licença com assinatura Ed25519 inválida. Reative o terminal em Controle Universal.");
      }
      const evaluation = evaluateLicense(token, fp);
      if (!evaluation.canOperatePos) {
        throw new Error(evaluation.message || "Licença expirada. Renove sua assinatura para continuar vendendo.");
      }
    } else if (process.env.SMKON_ENFORCE_LICENSE === "1") {
      throw new Error("Terminal não licenciado. Ative sua licença SMKON em Controle Universal.");
    }
    return db.createSale(sale, sessions.get(event.sender.id)!);
  });
  protectedHandle("sales:cancel", (event, saleId: string, reason: string, supervisorPin?: string) => db.cancelSale(saleId, reason, sessions.get(event.sender.id)!, supervisorPin));
  protectedHandle("sales:items", (_event, saleId: string) => db.listSaleItems(saleId));
  protectedHandle("sales:details", (_event, saleId: string) => db.getSaleDetails(saleId));
  protectedHandle("sales:held:list", () => db.listHeldSales());
  protectedHandle("sales:held:save", (event, input) => db.saveHeldSale(input, sessions.get(event.sender.id)!));
  protectedHandle("sales:held:delete", (_event, id:string) => db.deleteHeldSale(id));
  protectedHandle("store:settings:get", () => db.getStoreSettings());
  protectedHandle("store:settings:save", (event, input) => db.saveStoreSettings(input, sessions.get(event.sender.id)!));
  protectedHandle("pix:qr", async (_event, amount:number, txid?:string) => {
    const store = db.getStoreSettings() as any;
    if (!store?.pix_key) return { configured: false };
    const payload = buildPixPayload({
      pixKey: store.pix_key,
      merchantName: store.store_name || "SMKON",
      merchantCity: store.city || "Sao Paulo",
      amount: Number(amount) > 0 ? Number(amount) : undefined,
      txid
    });
    const svg = await QRCode.toString(payload, { type: "svg", margin: 1, width: 170, color: { dark: "#111111", light: "#ffffff" } });
    return { configured: true, payload, svg, pixKey: store.pix_key };
  });
  protectedHandle("audit:list", (_event, limit?:number) => db.listAuditLogs(limit));
  protectedHandle("printer:settings:get", () => readPrinterSettings());
  protectedHandle("printer:settings:save", (_event, input:Partial<PrinterSettings>) => writePrinterSettings(input));
  protectedHandle("printer:list", async (event) => {
    const printers=await event.sender.getPrintersAsync();
    return printers.map(printer=>({name:printer.name,displayName:printer.displayName,isDefault:printer.isDefault,status:printer.status}));
  });
  protectedHandle("printer:open-drawer", async (event, reason = "Abertura manual de gaveta") => {
    const settings = readPrinterSettings();
    const targetPrinter = settings.printerName || (await event.sender.getPrintersAsync()).find((p) => p.isDefault)?.name || "";
    if (!targetPrinter) throw new Error("Nenhuma impressora térmica configurada ou padrão encontrada no Windows.");
    await sendRawBytesToWindowsPrinter(targetPrinter, buildCashDrawerCommand(settings.drawerPin));
    const op = sessions.get(event.sender.id);
    db.recordAudit("cash_drawer", targetPrinter, "cash.drawer_opened", { reason, operator: op?.name, pin: settings.drawerPin });
    return { success: true, printerName: targetPrinter };
  });

  // Fiscal NFC-e handlers
  const validateFiscalConfig = (raw: any): { config: FiscalEmitConfig; certPath: string; certPass: string } => {
    const cnpj = String(raw?.cnpj || "").replace(/\D/g, "");
    const ie = String(raw?.ie || "").replace(/\D/g, "");
    const ibge = String(raw?.city_ibge || "").replace(/\D/g, "");
    const cscId = String(raw?.csc_id || "").trim();
    const cscToken = decryptSecret(raw?.csc_token_enc);
    const certPath = String(raw?.cert_path || "").trim();
    const certPass = decryptSecret(raw?.cert_pass_enc);
    const missing: string[] = [];
    if (cnpj.length !== 14) missing.push("CNPJ emissor (14 dígitos)");
    if (!ie) missing.push("Inscrição Estadual");
    if (!raw?.legal_name?.trim()) missing.push("Razão social");
    if (!raw?.street?.trim() || !raw?.neighborhood?.trim() || !raw?.city_name?.trim()) missing.push("Endereço completo");
    if (ibge.length !== 7) missing.push("Código IBGE do município (7 dígitos)");
    if (!cscId || !cscToken) missing.push("ID do CSC e Código CSC");
    if (!certPath || !fs.existsSync(certPath)) missing.push("Certificado Digital A1 (.pfx/.p12)");
    if (missing.length) {
      throw new Error(`Configuração fiscal incompleta. Preencha em Configurações > Fiscal (NFC-e): ${missing.join(", ")}.`);
    }
    return {
      config: {
        environment: raw.environment === 1 ? 1 : 2,
        uf: String(raw.uf || "SP").toUpperCase(),
        cnpj,
        ie,
        legal_name: raw.legal_name.trim(),
        trade_name: raw.trade_name?.trim() || raw.legal_name.trim(),
        crt: [1, 2, 3].includes(Number(raw.crt)) ? Number(raw.crt) as 1 | 2 | 3 : 1,
        street: raw.street.trim(),
        street_number: raw.street_number?.trim() || "S/N",
        neighborhood: raw.neighborhood.trim(),
        city_name: raw.city_name.trim(),
        city_ibge: ibge,
        zip_code: String(raw.zip_code || "00000000"),
        phone: raw.phone || null,
        serie: Number(raw.serie || 1),
        csc_id: cscId,
        csc_token: cscToken
      },
      certPath,
      certPass
    };
  };

  protectedHandle("fiscal:settings:get", () => {
    const raw = db.getFiscalSettingsRaw();
    return {
      enabled: raw.enabled === 1,
      environment: raw.environment === 1 ? 1 : 2,
      uf: raw.uf || "SP",
      cnpj: raw.cnpj || "",
      ie: raw.ie || "",
      legal_name: raw.legal_name || "",
      trade_name: raw.trade_name || "",
      crt: raw.crt || 1,
      street: raw.street || "",
      street_number: raw.street_number || "",
      neighborhood: raw.neighborhood || "",
      city_name: raw.city_name || "",
      city_ibge: raw.city_ibge || "",
      zip_code: raw.zip_code || "",
      phone: raw.phone || "",
      serie: raw.serie || 1,
      next_number: raw.next_number || 1,
      csc_id: raw.csc_id || "",
      hasCscToken: !!raw.csc_token_enc,
      cert_path: raw.cert_path || "",
      hasCertPassword: !!raw.cert_pass_enc,
      cert_subject: raw.cert_subject || "",
      cert_valid_to: raw.cert_valid_to || "",
      allow_contingency: raw.allow_contingency === 1
    };
  });

  protectedHandle("fiscal:settings:save", (event, input: any) => {
    if (!input || typeof input !== "object") throw new Error("Dados fiscais inválidos.");
    let certSubject: string | null | undefined = undefined;
    let certValidTo: string | null | undefined = undefined;
    const current = db.getFiscalSettingsRaw();
    const certPath = typeof input.cert_path === "string" ? input.cert_path.trim() : (current.cert_path || "");
    const certPass = typeof input.cert_password === "string" && input.cert_password.length > 0
      ? input.cert_password
      : decryptSecret(current.cert_pass_enc);
    if (certPath && (typeof input.cert_password === "string" && input.cert_password.length > 0 || input.cert_path !== current.cert_path)) {
      const safePath = assertSafeCertificatePath(certPath);
      const parsed = parsePfxCertificate(safePath, certPass);
      certSubject = parsed.subjectCN;
      certValidTo = parsed.validTo;
    }
    const saved = db.saveFiscalSettingsRaw({
      enabled: !!input.enabled,
      environment: input.environment === 1 ? 1 : 2,
      uf: String(input.uf || "SP"),
      cnpj: input.cnpj,
      ie: input.ie,
      legal_name: input.legal_name,
      trade_name: input.trade_name,
      crt: Number(input.crt || 1) as 1 | 2 | 3,
      street: input.street,
      street_number: input.street_number,
      neighborhood: input.neighborhood,
      city_name: input.city_name,
      city_ibge: input.city_ibge,
      zip_code: input.zip_code,
      phone: input.phone,
      serie: Number(input.serie || 1),
      next_number: Number(input.next_number || 1),
      csc_id: input.csc_id,
      csc_token_enc: typeof input.csc_token === "string" && input.csc_token.trim() ? encryptSecret(input.csc_token.trim()) : undefined,
      cert_path: typeof input.cert_path === "string" ? input.cert_path.trim() || null : undefined,
      cert_pass_enc: typeof input.cert_password === "string" && input.cert_password.length > 0 ? encryptSecret(input.cert_password) : undefined,
      cert_subject: certSubject,
      cert_valid_to: certValidTo,
      allow_contingency: input.allow_contingency !== false
    }, sessions.get(event.sender.id)!);
    return {
      success: true,
      cert_subject: saved.cert_subject || "",
      cert_valid_to: saved.cert_valid_to || ""
    };
  });

  protectedHandle("fiscal:select-certificate", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: "Selecionar certificado digital A1 (.pfx / .p12)",
      properties: ["openFile"],
      filters: [{ name: "Certificado A1", extensions: ["pfx", "p12"] }]
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    return { canceled: false, filePath: result.filePaths[0] };
  });

  protectedHandle("fiscal:test-certificate", (_event, certPath?: string, password?: string) => {
    const raw = db.getFiscalSettingsRaw();
    const targetPath = assertSafeCertificatePath((certPath || raw.cert_path || "").trim());
    const targetPass = password && password.length > 0 ? password : decryptSecret(raw.cert_pass_enc);
    const parsed = parsePfxCertificate(targetPath, targetPass);
    return { subjectCN: parsed.subjectCN, validFrom: parsed.validFrom, validTo: parsed.validTo, cnpj: parsed.cnpj };
  });

  protectedHandle("fiscal:documents:list", () => db.listFiscalDocuments());

  protectedHandle("fiscal:emit", async (event, saleId: string) => {
    const rawSettings = db.getFiscalSettingsRaw();
    const { config, certPath, certPass } = validateFiscalConfig(rawSettings);
    const existing = db.getFiscalDocumentBySale(saleId);
    if (existing && (existing.status === "authorized" || existing.status === "contingency")) {
      throw new Error(`Esta venda já possui NFC-e #${existing.number} (${existing.status === "authorized" ? "Autorizada" : "Em contingência"}).`);
    }
    const { certPem, keyPem } = parsePfxCertificate(certPath, certPass);
    const { sale, items, payments, customer } = db.getSaleForFiscal(saleId);
    if (sale.status !== "completed") throw new Error("Não é possível emitir NFC-e para venda cancelada.");

    const { serie, number: nNF } = db.allocateNextNfceNumber();
    config.serie = serie;
    const issueDate = new Date();

    const buildAndSign = (tpEmis: 1 | 9, contingencyReason?: string) => {
      const payloadItems = items.map((it) => {
        const originalPrice = Number(it.original_unit_price || it.unit_price);
        const grossTotal = Math.round(originalPrice * Number(it.quantity) * 100) / 100;
        return {
          name: it.product_name,
          sku: it.sku,
          barcode: it.barcode,
          ncm: it.ncm || "61091000",
          cfop: it.cfop || "5102",
          csosn: it.csosn || "102",
          unit: it.unit || "UN",
          origin: it.origin || "0",
          quantity: Number(it.quantity),
          unitPrice: originalPrice,
          grossTotal,
          discountAmount: Number(it.discount_amount || 0)
        };
      });
      const built = buildUnsignedNfceXml(config, {
        nNF,
        tpEmis,
        contingencyReason,
        issueDate,
        customerDocument: customer?.document || null,
        customerName: customer?.name || sale.customer_name || null,
        items: payloadItems,
        saleDiscount: Number(sale.discount_amount || 0),
        payments: payments.map((p: any) => ({ method: p.method, amount: Number(p.amount), cardBrand: p.card_brand, nsu: p.nsu, provider: p.provider })),
        changeAmount: Number(sale.change_amount || 0),
        total: Number(sale.total),
        appVersion: app.getVersion()
      });
      const signed = signXmlNode(built.xml, "//*[local-name(.)='infNFe']", `#NFe${built.chave}`, certPem, keyPem);
      const withQr = appendQrCodeToSignedNfce({
        signedXml: signed.signedXml,
        chave: built.chave,
        environment: config.environment,
        uf: config.uf,
        tpEmis,
        cscId: config.csc_id,
        cscToken: config.csc_token,
        issueDate,
        vNF: built.vNF,
        digestValueBase64: signed.digestValueBase64
      });
      return { chave: built.chave, finalXml: withQr.finalXml, qrCodeUrl: withQr.qrCodeUrl };
    };

    const onlineDoc = buildAndSign(1);
    try {
      const sefaz = await transmitNfceToSefaz({
        finalNfeXml: onlineDoc.finalXml,
        uf: config.uf,
        environment: config.environment,
        certPem,
        keyPem
      });
      const status = (sefaz.cStat === "100" || sefaz.cStat === "150") ? "authorized" : "rejected";
      const saved = db.saveFiscalDocument({
        sale_id: sale.id,
        sale_number: sale.number,
        chave: onlineDoc.chave,
        serie,
        number: nNF,
        environment: config.environment,
        tp_emis: 1,
        status,
        c_stat: sefaz.cStat,
        x_motivo: sefaz.xMotivo,
        protocol: sefaz.nProt,
        qr_code_url: onlineDoc.qrCodeUrl,
        xml_content: sefaz.nfeProcXml || onlineDoc.finalXml
      });
      db.recordAudit("fiscal_document", saved.id, `fiscal.${status}`, { saleNumber: sale.number, chave: onlineDoc.chave, cStat: sefaz.cStat, xMotivo: sefaz.xMotivo, operator: sessions.get(event.sender.id)?.name });
      return saved;
    } catch (networkError: any) {
      // On timeout, query protocol first to prevent duplicate tpEmis=9 if SEFAZ already authorized tpEmis=1
      if (networkError?.isNetworkTimeout) {
        try {
          const check = await consultNfceProtocol({ chave: onlineDoc.chave, uf: config.uf, environment: config.environment, certPem, keyPem });
          if ((check.cStat === "100" || check.cStat === "150") && check.protXml) {
            const nfeProcXml = `<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">${onlineDoc.finalXml}${check.protXml}</nfeProc>`;
            const saved = db.saveFiscalDocument({
              sale_id: sale.id, sale_number: sale.number, chave: onlineDoc.chave, serie, number: nNF,
              environment: config.environment, tp_emis: 1, status: "authorized", c_stat: check.cStat,
              x_motivo: check.xMotivo, protocol: check.nProt, qr_code_url: onlineDoc.qrCodeUrl, xml_content: nfeProcXml
            });
            return saved;
          }
        } catch { /* proceed to contingency if still offline */ }
      }
      if (rawSettings.allow_contingency === 1 && !networkError?.httpStatus) {
        const reason = networkError instanceof Error ? networkError.message : "Falha de comunicação com a SEFAZ";
        const contDoc = buildAndSign(9, reason);
        const saved = db.saveFiscalDocument({
          sale_id: sale.id,
          sale_number: sale.number,
          chave: contDoc.chave,
          serie,
          number: nNF,
          environment: config.environment,
          tp_emis: 9,
          status: "contingency",
          c_stat: "OFFLINE",
          x_motivo: `Contingência offline: ${reason}`,
          protocol: null,
          qr_code_url: contDoc.qrCodeUrl,
          xml_content: contDoc.finalXml
        });
        db.recordAudit("fiscal_document", saved.id, "fiscal.contingency", { saleNumber: sale.number, chave: contDoc.chave, reason });
        return saved;
      }
      throw networkError;
    }
  });

  protectedHandle("fiscal:status", async () => {
    const rawSettings = db.getFiscalSettingsRaw();
    const { config, certPath, certPass } = validateFiscalConfig(rawSettings);
    const { certPem, keyPem } = parsePfxCertificate(certPath, certPass);
    return checkSefazStatus({ uf: config.uf, environment: config.environment, certPem, keyPem });
  });

  protectedHandle("fiscal:inutilize", async (event, input: { serie: number; startNumber: number; endNumber: number; reason: string }) => {
    const rawSettings = db.getFiscalSettingsRaw();
    const { config, certPath, certPass } = validateFiscalConfig(rawSettings);
    const { certPem, keyPem } = parsePfxCertificate(certPath, certPass);
    const res = await inutilizeNfceRange({
      uf: config.uf,
      environment: config.environment,
      cnpj: config.cnpj,
      serie: Number(input.serie || config.serie),
      startNumber: Number(input.startNumber),
      endNumber: Number(input.endNumber),
      reason: input.reason,
      certPem,
      keyPem
    });
    db.recordAudit("fiscal_inutilizacao", `${input.serie}-${input.startNumber}-${input.endNumber}`, "fiscal.inutilize", { ...res, operator: sessions.get(event.sender.id)?.name });
    return res;
  });

  protectedHandle("fiscal:retransmit", async (event, docId: string) => {
    const doc = db.getFiscalDocumentById(docId);
    if (!doc) throw new Error("Documento fiscal não encontrado.");
    if (doc.status !== "contingency") throw new Error("Somente NFC-e em contingência pode ser retransmitida.");
    const rawSettings = db.getFiscalSettingsRaw();
    const { config, certPath, certPass } = validateFiscalConfig(rawSettings);
    const { certPem, keyPem } = parsePfxCertificate(certPath, certPass);
    const sefaz = await transmitNfceToSefaz({
      finalNfeXml: doc.xml_content,
      uf: config.uf,
      environment: doc.environment === 1 ? 1 : 2,
      certPem,
      keyPem
    });
    const status = (sefaz.cStat === "100" || sefaz.cStat === "150") ? "authorized" : "rejected";
    const updated = db.saveFiscalDocument({
      id: doc.id,
      sale_id: doc.sale_id,
      sale_number: doc.sale_number,
      chave: doc.chave,
      serie: doc.serie,
      number: doc.number,
      environment: doc.environment,
      tp_emis: doc.tp_emis,
      status,
      c_stat: sefaz.cStat,
      x_motivo: sefaz.xMotivo,
      protocol: sefaz.nProt,
      qr_code_url: doc.qr_code_url,
      xml_content: sefaz.nfeProcXml || doc.xml_content
    });
    db.recordAudit("fiscal_document", doc.id, "fiscal.retransmitted", { status, cStat: sefaz.cStat, operator: sessions.get(event.sender.id)?.name });
    return updated;
  });

  protectedHandle("fiscal:cancel", async (event, docId: string, reason: string) => {
    const cleanReason = String(reason || "").trim();
    if (cleanReason.length < 15) throw new Error("A justificativa de cancelamento na SEFAZ exige no mínimo 15 caracteres.");
    const doc = db.getFiscalDocumentById(docId);
    if (!doc) throw new Error("Documento fiscal não encontrado.");
    if (doc.status !== "authorized" || !doc.protocol) throw new Error("Apenas NFC-e autorizada com protocolo pode ser cancelada na SEFAZ.");
    const createdMs = Date.parse(String(doc.created_at || "").replace(" ", "T") + "Z");
    if (Number.isFinite(createdMs) && Date.now() - createdMs > 30 * 60_000) {
      throw new Error("Prazo legal de 30 minutos para cancelamento de NFC-e excedido na SEFAZ. Emita uma NF-e de devolução ou ajuste contábil.");
    }
    const rawSettings = db.getFiscalSettingsRaw();
    const { config, certPath, certPass } = validateFiscalConfig(rawSettings);
    const { certPem, keyPem } = parsePfxCertificate(certPath, certPass);
    const res = await cancelNfceOnSefaz({
      chave: doc.chave,
      nProt: doc.protocol,
      reason: cleanReason,
      cnpj: config.cnpj,
      uf: config.uf,
      environment: doc.environment === 1 ? 1 : 2,
      certPem,
      keyPem
    });
    if (!["135", "136", "155"].includes(res.cStat)) {
      throw new Error(`SEFAZ recusou o cancelamento (${res.cStat}): ${res.xMotivo}`);
    }
    db.recordAudit("fiscal_cancel_xml", doc.id, "fiscal.cancel_event_xml", { cStat: res.cStat, nProt: res.nProt, xmlLength: res.responseXml?.length || 0 });
    return db.markFiscalDocumentCancelled(doc.id, res.nProt, cleanReason, sessions.get(event.sender.id)!);
  });

  protectedHandle("fiscal:export-xmls", async (_event, monthYm?: string) => {
    const targetMonth = monthYm && /^\d{4}-\d{2}$/.test(monthYm)
      ? monthYm
      : (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; })();
    const docs = db.listFiscalDocumentsForExport(targetMonth);
    if (!docs.length) throw new Error(`Nenhum XML fiscal encontrado para o mês ${targetMonth}.`);
    const save = await dialog.showSaveDialog(mainWindow!, {
      title: `Exportar XMLs NFC-e (${targetMonth})`,
      defaultPath: `SMKON-NFCe-XMLs-${targetMonth}.zip`,
      filters: [{ name: "Arquivo ZIP", extensions: ["zip"] }]
    });
    if (save.canceled || !save.filePath) return { canceled: true, count: 0 };
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "smkon-xml-"));
    try {
      for (const d of docs) {
        const safeChave = String(d.chave || d.id).replace(/[^0-9A-Za-z_-]/g, "");
        const suffix = d.status === "cancelled" ? "-cancelada" : d.status === "contingency" ? "-contingencia" : "";
        fs.writeFileSync(path.join(tmpDir, `NFCe-${safeChave}${suffix}.xml`), d.xml_content, "utf8");
      }
      await new Promise<void>((resolve, reject) => {
        execFile("powershell.exe", [
          "-NoProfile", "-NonInteractive", "-Command",
          `Compress-Archive -Path '${tmpDir.replace(/'/g, "''")}\\*.xml' -DestinationPath '${save.filePath!.replace(/'/g, "''")}' -Force`
        ], { windowsHide: true, timeout: 30_000 }, (err) => {
          if (err) reject(new Error(`Falha ao compactar XMLs: ${err.message}`));
          else resolve();
        });
      });
      return { canceled: false, filePath: save.filePath, count: docs.length, month: targetMonth };
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  });

  protectedHandle("fiscal:print-danfe", async (_event, docId: string) => {
    const doc = db.getFiscalDocumentById(docId);
    if (!doc) throw new Error("NFC-e não encontrada.");
    const { sale, items, payments, customer } = db.getSaleForFiscal(doc.sale_id);
    const fiscal = db.getFiscalSettingsRaw();
    const settings = readPrinterSettings();
    if (settings.rawEscPosPrint && settings.printerName) {
      try {
        const endpoints = getNfceEndpoints(fiscal.uf || "SP", doc.environment === 1 ? 1 : 2);
        const rawBuf = buildEscPosDanfeBuffer({
          paperWidth: settings.paperWidth,
          tradeName: fiscal.trade_name || fiscal.legal_name || "EMITENTE",
          cnpj: fiscal.cnpj || "",
          ie: fiscal.ie || "",
          address: [fiscal.street, fiscal.street_number, fiscal.neighborhood, fiscal.city_name, fiscal.uf].filter(Boolean).join(", "),
          environment: doc.environment === 1 ? 1 : 2,
          isContingency: doc.status === "contingency",
          items: items.map((it: any) => ({
            sku: String(it.sku || it.product_id?.slice(0, 6) || "001"),
            name: String(it.product_name || ""),
            quantity: Number(it.quantity),
            unit: String(it.unit || "UN"),
            unitPrice: Number(it.original_unit_price || it.unit_price),
            lineTotal: Number(it.line_total)
          })),
          discountAmount: Number(sale.discount_amount || 0),
          total: Number(sale.total),
          payments: payments.map((p: any) => ({ method: p.method, amount: Number(p.amount) })),
          changeAmount: sale.change_amount != null ? Number(sale.change_amount) : undefined,
          nfceNumber: Number(doc.number),
          serie: Number(doc.serie),
          issueDateText: new Date(String(doc.created_at).replace(" ", "T") + "Z").toLocaleString("pt-BR"),
          protocol: doc.protocol || null,
          chave: String(doc.chave),
          urlChave: endpoints.urlChave,
          qrCodeUrl: doc.qr_code_url || "",
          customerDocument: customer?.document || null
        });
        await sendRawBytesToWindowsPrinter(settings.printerName, rawBuf);
        return { success: true, rawEscPos: true };
      } catch (err) {
        logger.warn("printer", "Falha no DANFE ESC/POS RAW; usando fallback HTML automático.", err);
      }
    }
    const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]!));
    const currency = (value: number) => Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    const chaveFmt = String(doc.chave).replace(/(.{4})/g, "$1 ").trim();
    const qrSvg = doc.qr_code_url
      ? await QRCode.toString(doc.qr_code_url, { type: "svg", margin: 0, width: 135, color: { dark: "#111111", light: "#ffffff" } })
      : "";
    const rows = items.map(it => `<tr><td>${esc(it.product_name)}<small>${esc(it.quantity)} ${esc(it.unit || "UN")} x ${currency(it.original_unit_price || it.unit_price)}</small></td><td>${currency(it.line_total)}</td></tr>`).join("");
    const payRows = payments.map(p => `<div class="line"><span>${esc(p.method)}</span><b>${currency(p.amount)}</b></div>`).join("");
    const width = settings.paperWidth;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>DANFE NFC-e</title><style>
      @page{size:${width}mm auto;margin:2mm}*{box-sizing:border-box}body{font:10.5px Arial,sans-serif;color:#111;width:${width-4}mm;margin:0 auto}
      h1{text-align:center;font-size:14px;margin:2px 0}p{text-align:center;margin:2px 0;font-size:9.5px}
      hr{border:0;border-top:1px dashed #777;margin:6px 0}table{width:100%;border-collapse:collapse}td{padding:3px 0;vertical-align:top}
      td:last-child{text-align:right;white-space:nowrap}small{display:block;color:#444;font-size:9px}.line{display:flex;justify-content:space-between;margin:3px 0}
      .chave{text-align:center;font:700 9.5px monospace;word-break:break-all;margin:4px 0}.qr{display:flex;justify-content:center;margin:6px 0}
      </style></head><body>
      <h1>${esc(fiscal.trade_name || fiscal.legal_name || "EMITENTE")}</h1>
      <p>CNPJ: ${esc(fiscal.cnpj || "")} · IE: ${esc(fiscal.ie || "")}</p>
      <p>${esc([fiscal.street, fiscal.street_number, fiscal.neighborhood, fiscal.city_name, fiscal.uf].filter(Boolean).join(", "))}</p><hr>
      <p><strong>DANFE NFC-e · Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica</strong></p>
      ${doc.environment === 2 ? `<p><strong>EMITIDA EM HOMOLOGAÇÃO - SEM VALOR FISCAL</strong></p>` : ""}
      ${doc.status === "contingency" ? `<p><strong>EMITIDA EM CONTINGÊNCIA OFFLINE</strong></p>` : ""}<hr>
      <table>${rows}</table><hr>
      <div class="line"><span>Qtd. total de itens</span><b>${items.length}</b></div>
      ${Number(sale.discount_amount || 0) > 0 ? `<div class="line"><span>Desconto</span><span>-${currency(sale.discount_amount)}</span></div>` : ""}
      <div class="line" style="font-size:14px;font-weight:bold"><span>VALOR A PAGAR</span><b>${currency(sale.total)}</b></div>
      ${payRows}
      ${sale.cash_received != null ? `<div class="line"><span>Troco</span><b>${currency(sale.change_amount || 0)}</b></div>` : ""}<hr>
      <p>NFC-e nº ${String(doc.number).padStart(9,"0")} · Série ${String(doc.serie).padStart(3,"0")}</p>
      <p>Protocolo: ${esc(doc.protocol || "Aguardando transmissão (Contingência)")}</p>
      <p>Chave de acesso:</p><div class="chave">${esc(chaveFmt)}</div>
      <p>${customer?.document ? `Consumidor CPF/CNPJ: ${esc(customer.document)}` : "Consumidor não identificado"}</p>
      <div class="qr">${qrSvg}</div>
      </body></html>`;
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
    await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    try {
      await new Promise<void>((resolve, reject) => {
        win.webContents.print({ silent: settings.directPrint, ...(settings.directPrint && settings.printerName ? { deviceName: settings.printerName } : {}), printBackground: true, margins: { marginType: "none" } }, (ok, reason) => {
          if (!ok) reject(new Error(reason || "Falha ao imprimir DANFE NFC-e."));
          else resolve();
        });
      });
      return { success: true };
    } finally { if (!win.isDestroyed()) win.close(); }
  });

  // Payment integrations (Dynamic PIX & SmartPOS)
  protectedHandle("payments:integrations:get", () => {
    const raw = db.getPaymentIntegrationsRaw();
    return {
      pix_provider: raw.pix_provider || "static",
      pix_sandbox: raw.pix_sandbox === 1,
      hasPixToken: !!raw.pix_token_enc,
      tef_provider: raw.tef_provider || "manual",
      tef_device_id: raw.tef_device_id || "",
      hasTefToken: !!raw.tef_token_enc
    };
  });

  protectedHandle("payments:integrations:save", (event, input: any) => {
    db.savePaymentIntegrationsRaw({
      pix_provider: ["mercadopago", "asaas"].includes(input.pix_provider) ? input.pix_provider : "static",
      pix_token_enc: typeof input.pix_token === "string" && input.pix_token.trim() ? encryptSecret(input.pix_token.trim()) : undefined,
      pix_sandbox: !!input.pix_sandbox,
      tef_provider: input.tef_provider === "mercadopago_point" ? "mercadopago_point" : "manual",
      tef_token_enc: typeof input.tef_token === "string" && input.tef_token.trim() ? encryptSecret(input.tef_token.trim()) : undefined,
      tef_device_id: typeof input.tef_device_id === "string" ? input.tef_device_id : undefined
    }, sessions.get(event.sender.id)!);
    return { success: true };
  });

  protectedHandle("payments:pix:create", async (_event, amount: number, description: string, customerId?: string) => {
    const integ = db.getPaymentIntegrationsRaw();
    const provider = integ.pix_provider || "static";
    if (provider === "static") {
      const store = db.getStoreSettings() as any;
      if (!store?.pix_key) return { configured: false, mode: "static" };
      const payload = buildPixPayload({
        pixKey: store.pix_key,
        merchantName: store.store_name || "SMKON",
        merchantCity: store.city || "Sao Paulo",
        amount: Number(amount) > 0 ? Number(amount) : undefined,
        txid: `SMKON${Date.now().toString().slice(-8)}`
      });
      const svg = await QRCode.toString(payload, { type: "svg", margin: 1, width: 175, color: { dark: "#111111", light: "#ffffff" } });
      return { configured: true, mode: "static", provider: "static", payload, svg, pixKey: store.pix_key };
    }
    const token = decryptSecret(integ.pix_token_enc);
    const customersList = customerId ? (db.listCustomers() as any[]) : [];
    const cust = customerId ? customersList.find((c) => c.id === customerId) : null;
    const charge = await createDynamicPixCharge({
      provider,
      accessToken: token,
      sandbox: integ.pix_sandbox === 1,
      amount,
      description: description || "Venda SMKON PDV",
      payerEmail: cust?.email || null,
      payerName: cust?.name || null,
      payerDocument: cust?.document || null
    });
    const svg = await QRCode.toString(charge.qrCodeText, { type: "svg", margin: 1, width: 175, color: { dark: "#111111", light: "#ffffff" } });
    return {
      configured: true,
      mode: "dynamic",
      provider: charge.provider,
      chargeId: charge.chargeId,
      payload: charge.qrCodeText,
      svg,
      status: charge.status,
      expiresAt: charge.expiresAt || null
    };
  });

  protectedHandle("payments:pix:status", async (_event, chargeId: string) => {
    const integ = db.getPaymentIntegrationsRaw();
    if (!["mercadopago", "asaas"].includes(integ.pix_provider)) {
      throw new Error("Provedor PIX dinâmico não configurado.");
    }
    return checkDynamicPixStatus({
      provider: integ.pix_provider,
      accessToken: decryptSecret(integ.pix_token_enc),
      sandbox: integ.pix_sandbox === 1,
      chargeId
    });
  });

  protectedHandle("payments:point:create", async (_event, amount: number, method: "Débito" | "Crédito", installments: number, externalReference: string) => {
    const integ = db.getPaymentIntegrationsRaw();
    if (integ.tef_provider !== "mercadopago_point") {
      throw new Error("Integração com maquininha Point não está ativada nas Configurações.");
    }
    const token = decryptSecret(integ.tef_token_enc) || decryptSecret(integ.pix_token_enc);
    return createMercadoPagoPointOrder({
      accessToken: token,
      deviceId: integ.tef_device_id || "",
      amount,
      method,
      installments,
      externalReference
    });
  });

  protectedHandle("payments:point:status", async (_event, orderId: string) => {
    const integ = db.getPaymentIntegrationsRaw();
    if (integ.tef_provider !== "mercadopago_point") {
      throw new Error("Integração com maquininha Point não está ativada.");
    }
    const token = decryptSecret(integ.tef_token_enc) || decryptSecret(integ.pix_token_enc);
    return checkMercadoPagoPointOrder({
      accessToken: token,
      orderId
    });
  });

  protectedHandle("payments:point:cancel", async (_event, orderId: string) => {
    const integ = db.getPaymentIntegrationsRaw();
    const token = decryptSecret(integ.tef_token_enc) || decryptSecret(integ.pix_token_enc);
    if (token && orderId) {
      await cancelMercadoPagoPointOrder({ accessToken: token, orderId });
    }
    return { success: true };
  });
  protectedHandle("sales:print-receipt", async (_event, saleId: string, paperWidthOverride?: number) => {
    const details = db.getSaleDetails(saleId) as { sale: any; items: any[]; payments: any[] };
    const { sale, items, payments } = details;
    if (sale.status !== "completed") throw new Error("Não é possível imprimir comprovante de venda cancelada.");
    const baseSettings = readPrinterSettings();
    const settings: PrinterSettings = paperWidthOverride === 58 || paperWidthOverride === 80
      ? { ...baseSettings, paperWidth: paperWidthOverride }
      : baseSettings;
    const store = (db.getStoreSettings() as any) || {};
    const hasCashPayment = sale.cash_received !== null && sale.cash_received !== undefined
      || payments.some((p: any) => p.method === "Dinheiro");

    if (settings.rawEscPosPrint && settings.printerName) {
      try {
        const storeLines = [store.legal_name, store.document ? `CPF/CNPJ: ${store.document}` : "", store.address, store.phone ? `Tel: ${store.phone}` : ""].filter(Boolean) as string[];
        const rawBuf = buildEscPosReceiptBuffer({
          paperWidth: settings.paperWidth,
          storeName: store.store_name || "SMKON",
          storeLines,
          saleNumber: sale.number,
          saleDate: new Date(String(sale.created_at).replace(" ","T")+"Z").toLocaleString("pt-BR"),
          operatorName: sale.operator_name || "Não informado",
          customerName: sale.customer_name || null,
          items: items.map((it: any) => ({
            name: it.product_name,
            quantity: Number(it.quantity),
            unitPrice: Number(it.original_unit_price || it.unit_price),
            lineTotal: Number(it.line_total),
            discountAmount: Number(it.discount_amount || 0)
          })),
          subtotal: Number(sale.subtotal ?? (sale.total + Number(sale.discount_amount || 0))),
          discountAmount: Number(sale.discount_amount || 0),
          total: Number(sale.total),
          payments: payments.length ? payments.map((p: any) => ({ method: p.method, amount: Number(p.amount) })) : [{ method: sale.payment_method, amount: Number(sale.total) }],
          cashReceived: sale.cash_received,
          changeAmount: sale.change_amount,
          footer: store.receipt_footer || "Obrigado pela preferência!",
          openDrawer: settings.autoOpenDrawer && hasCashPayment,
          drawerPin: settings.drawerPin
        });
        await sendRawBytesToWindowsPrinter(settings.printerName, rawBuf);
        return { success: true, usedSystemDialog: false, fallback: false, rawEscPos: true };
      } catch (err) {
        logger.warn("printer", "Falha no ESC/POS RAW; alternando automaticamente para impressão HTML.", err);
      }
    }

    const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]!));
    const currency = (value: number) => Number(value||0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    const formattedDate = new Date(String(sale.created_at).replace(" ","T")+"Z").toLocaleString("pt-BR");
    const rows = items.map(item => {
      const unitShow = Number(item.original_unit_price || item.unit_price);
      const discLine = Number(item.discount_amount || 0) > 0 ? `<small>Desc. item: -${currency(item.discount_amount)}</small>` : "";
      return `<tr><td>${esc(item.product_name)}<small>${esc(item.quantity)} x ${currency(unitShow)}</small>${discLine}</td><td>${currency(item.line_total)}</td></tr>`;
    }).join("");
    const paymentRows = payments.length
      ? payments.map(payment => `<div class="line"><span>${esc(payment.method)}</span><b>${currency(payment.amount)}</b></div>`).join("")
      : `<div class="line"><span>${esc(sale.payment_method)}</span><b>${currency(sale.total)}</b></div>`;
    const discountHtml = Number(sale.discount_amount || 0) > 0
      ? `<div class="line"><span>Subtotal</span><span>${currency(sale.subtotal ?? (sale.total + sale.discount_amount))}</span></div><div class="line"><span>Desconto</span><span>-${currency(sale.discount_amount)}</span></div>`
      : "";
    const cashHtml = sale.cash_received !== null && sale.cash_received !== undefined
      ? `<div class="line"><span>Valor recebido (Dinheiro)</span><span>${currency(sale.cash_received)}</span></div><div class="line"><span>Troco</span><b>${currency(sale.change_amount || 0)}</b></div>`
      : "";
    const storeMeta = [store.legal_name, store.document ? `CPF/CNPJ: ${store.document}` : "", store.address, store.phone ? `Tel: ${store.phone}` : ""].filter(Boolean).map(line => `<p>${esc(line)}</p>`).join("");
    const saleQrSvg = await QRCode.toString(`SMKON-VENDA-${sale.number}-${sale.id.slice(0,8)}`, { type: "svg", margin: 0, width: 74, color: { dark: "#111111", light: "#ffffff" } });
    const width=settings.paperWidth;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Comprovante SMKON</title><style>
      @page{size:${width}mm auto;margin:2mm}*{box-sizing:border-box}html,body{margin:0;padding:0}body{font:11.5px Arial,sans-serif;color:#111;width:${width-4}mm;margin:0 auto}
      h1{text-align:center;font-size:18px;letter-spacing:1.5px;margin:4px 0}p{text-align:center;margin:2px 0;color:#444;font-size:10px}
      hr{border:0;border-top:1px dashed #777;margin:8px 0}table{width:100%;border-collapse:collapse}td{padding:3.5px 0;vertical-align:top}
      td:last-child{text-align:right;white-space:nowrap}small{display:block;color:#555;margin-top:1.5px;font-size:10px}.line{display:flex;justify-content:space-between;margin:4px 0}
      .total{font-size:16px;font-weight:bold}.foot{text-align:center;font-size:10px;margin-top:10px}.qr{display:flex;flex-direction:column;align-items:center;margin-top:8px;gap:3px}
      </style></head><body><h1>${esc(store.store_name || "SMKON")}</h1>${storeMeta}<p><strong>COMPROVANTE NÃO FISCAL</strong></p><hr>
      <div>Venda: <b>#${sale.number}</b></div><div>Data: ${esc(formattedDate)}</div><div>Operador: ${esc(sale.operator_name || "Não informado")}</div>${sale.customer_name ? `<div>Cliente: ${esc(sale.customer_name)}</div>` : ""}<hr>
      <table>${rows}</table><hr>${discountHtml}<div class="line total"><span>TOTAL</span><b>${currency(sale.total)}</b></div>
      <div style="font-weight:bold;margin-top:8px;font-size:11px">PAGAMENTOS</div>${paymentRows}${cashHtml}${sale.notes ? `<hr><div style="font-size:10px">Obs.: ${esc(sale.notes)}</div>` : ""}<hr>
      <div class="qr">${saleQrSvg}<small>#${sale.number} · ${esc(sale.id.slice(0,8).toUpperCase())}</small></div>
      <p class="foot">${esc(store.receipt_footer || "Obrigado pela preferência! Documento sem validade fiscal.")}</p></body></html>`;
    const receiptWindow = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
    await receiptWindow.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    const printOptions:any={silent:settings.directPrint,printBackground:true,margins:{marginType:"none"}};
    if(settings.directPrint&&settings.printerName) printOptions.deviceName=settings.printerName;
    const doPrint=(options:any)=>new Promise<boolean>((resolve,reject)=>{
      receiptWindow.webContents.print(options,(success,failureReason)=>{
        if(!success&&options.silent) resolve(false);
        else if(!success) reject(new Error(failureReason||"Falha ao imprimir comprovante."));
        else resolve(true);
      });
    });
    try {
      const printed=await doPrint(printOptions);
      if(!printed) {
        const fallback=await doPrint({silent:false,printBackground:true,margins:{marginType:"none"}});
        if(!fallback) throw new Error("A impressora não confirmou a impressão.");
        if (settings.autoOpenDrawer && hasCashPayment && settings.printerName) {
          await sendRawBytesToWindowsPrinter(settings.printerName, buildCashDrawerCommand(settings.drawerPin)).catch(() => {});
        }
        return {success:true,usedSystemDialog:true,fallback:true};
      }
      if (settings.autoOpenDrawer && hasCashPayment && settings.printerName) {
        await sendRawBytesToWindowsPrinter(settings.printerName, buildCashDrawerCommand(settings.drawerPin)).catch(() => {});
      }
      return {success:true,usedSystemDialog:!settings.directPrint,fallback:false};
    } finally { if(!receiptWindow.isDestroyed()) receiptWindow.close(); }
  });
  protectedHandle("cash:current", () => db.currentCash());
  protectedHandle("cash:sessions", () => db.listCashSessions());
  protectedHandle("cash:open", (event, openingAmount: number) => db.openCash(openingAmount, sessions.get(event.sender.id)!));
  protectedHandle("cash:close", (event, closingAmount: number) => db.closeCash(closingAmount, sessions.get(event.sender.id)!));
  protectedHandle("cash:summary", (event) => db.cashSummary(sessions.get(event.sender.id)));
  protectedHandle("cash:movements", () => db.listCashMovements());
  protectedHandle("cash:movement", (event, type:string, amount:number, reason:string) => db.cashMovement(type,amount,reason,sessions.get(event.sender.id)!));
  protectedHandle("cloud:status", () => cloudSync.getStatus());
  protectedHandle("cloud:configure", (_event, supabaseUrl: string, supabaseAnonKey?: string) => cloudSync.configure(supabaseUrl, supabaseAnonKey));
  protectedHandle("cloud:sign-in", (_event, email: string, password: string) => cloudSync.signIn(email, password));
  protectedHandle("cloud:sign-up", (_event, email: string, password: string) => cloudSync.signUp(email, password));
  protectedHandle("cloud:sign-out", () => cloudSync.signOut());
  protectedHandle("cloud:tenants:list", () => cloudSync.listTenants());
  protectedHandle("cloud:company:create", (_event, input: { legalName: string; tradeName: string; taxDocument?: string; branchName?: string }) => cloudSync.createCompany(input));
  protectedHandle("cloud:terminal:bind", (_event, input: any) => cloudSync.bindTerminal(input));
  protectedHandle("cloud:sync:toggle", (_event, enabled: boolean) => cloudSync.setSyncEnabled(enabled));
  protectedHandle("cloud:sync:now", () => cloudSync.syncNow());
  protectedHandle("cloud:outbox:list", (_event, limit?: number) => cloudSync.listOutbox(limit));
  protectedHandle("cloud:outbox:retry-failed", () => cloudSync.retryFailed());

  protectedHandle("database:restore", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: "Selecionar backup para restauração",
      properties: ["openFile"],
      filters: [{ name: "Banco SQLite", extensions: ["sqlite","db"] }]
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const source = result.filePaths[0];
    if (path.resolve(source) === path.resolve(databasePath)) throw new Error("Selecione um arquivo de backup diferente do banco em uso.");
    const stagedRestore = `${databasePath}.staged-restore-${Date.now()}.sqlite`;
    let candidate: Database.Database | null = null;
    try {
      candidate = new Database(source, { readonly: true, fileMustExist: true });
      const integrity = candidate.pragma("integrity_check") as Array<{integrity_check:string}>;
      if (!integrity.length || integrity.some(row => row.integrity_check !== "ok")) throw new Error("O arquivo selecionado não passou na verificação de integridade SQLite.");
      const hasProducts = candidate.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='products'").get();
      const hasSales = candidate.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sales'").get();
      if (!hasProducts || !hasSales) throw new Error("O arquivo não parece ser um backup válido do SMKON PDV.");
      // Use SQLite Online Backup API on candidate so any -wal sidecar of source is cleanly consolidated
      await candidate.backup(stagedRestore);
    } finally {
      candidate?.close();
    }
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
    const safetyCopy = `${databasePath}.pre-restore-${Date.now()}.sqlite`;
    db.pragma("wal_checkpoint(FULL)");
    await db.backup(safetyCopy);
    db.close();
    try {
      for (const suffix of ["-wal","-shm"]) {
        const sidecar = `${databasePath}${suffix}`;
        if (fs.existsSync(sidecar)) fs.rmSync(sidecar, { force: true });
      }
      fs.renameSync(stagedRestore, databasePath);
    } catch (err) {
      // Rollback to safety copy if swap fails
      try { fs.copyFileSync(safetyCopy, databasePath); } catch {}
      try { if (fs.existsSync(stagedRestore)) fs.rmSync(stagedRestore, { force: true }); } catch {}
      db = openDatabase(databasePath);
      throw err;
    }
    app.relaunch();
    app.exit(0);
    return { canceled: false, safetyCopy };
  });
  protectedHandle("database:backup", async () => {
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: "Salvar backup do SMKON PDV",
      defaultPath: `SMKON-backup-${(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })()}.sqlite`,
      filters: [{ name: "Banco SQLite", extensions: ["sqlite"] }]
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    if (path.resolve(result.filePath) === path.resolve(databasePath)) {
      throw new Error("Escolha um arquivo diferente do banco de dados ativo.");
    }
    await db.backup(result.filePath);
    return { canceled: false, filePath: result.filePath };
  });

  // --- Labels Module IPC ---
  protectedHandle("labels:templates:list", () => db.labels.listTemplates());
  protectedHandle("labels:templates:save", (event, input) => db.labels.saveTemplate(input, sessions.get(event.sender.id)));
  protectedHandle("labels:templates:duplicate", (event, id: string) => db.labels.duplicateTemplate(id, sessions.get(event.sender.id)));
  protectedHandle("labels:templates:delete", (_event, id: string) => db.labels.deleteTemplate(id));
  protectedHandle("labels:templates:versions", (_event, templateId: string) => db.labels.getTemplateVersions(templateId));
  protectedHandle("labels:templates:import", (event, rawJson: string) => {
    if (typeof rawJson !== "string" || !rawJson.trim()) throw new Error("Conteúdo do modelo inválido.");
    if (rawJson.length > 5 * 1024 * 1024) throw new Error("Modelo excede o limite de 5 MB.");
    return db.labels.importTemplatePayload(rawJson, sessions.get(event.sender.id));
  });

  protectedHandle("labels:papers:list", () => db.labels.listPaperProfiles());
  protectedHandle("labels:papers:save", (_event, input) => db.labels.savePaperProfile(input));
  protectedHandle("labels:papers:delete", (_event, id: string) => db.labels.deletePaperProfile(id));

  protectedHandle("labels:printers:list", () => db.labels.listPrinterProfiles());
  protectedHandle("labels:printers:save", (_event, input) => db.labels.savePrinterProfile(input));

  protectedHandle("labels:calibrations:list", () => db.labels.listCalibrations());
  protectedHandle("labels:calibrations:save", (event, input) => db.labels.saveCalibration(input, sessions.get(event.sender.id)));

  protectedHandle("labels:automation:get", () => db.labels.getAutomationRules());
  protectedHandle("labels:automation:save", (_event, input) => db.labels.saveAutomationRules(input));

  protectedHandle("labels:pending:list", (_event, filters) => db.labels.listPendingItems(filters));
  protectedHandle("labels:pending:update", (_event, id: string, patch) => db.labels.updatePendingItem(id, patch));

  protectedHandle("labels:notifications:list", (_event, includeResolved?: boolean) => db.labels.listNotifications(includeResolved));
  protectedHandle("labels:notifications:update", (_event, id: string, status) => db.labels.updateNotificationStatus(id, status));

  protectedHandle("labels:jobs:list", (_event, limit?: number) => db.labels.listPrintJobs(limit));
  protectedHandle("labels:jobs:items", (_event, jobId: string) => db.labels.getPrintJobItems(jobId));
  protectedHandle("labels:jobs:create", (event, input) => db.labels.createPrintJob(input, sessions.get(event.sender.id)));
  protectedHandle("labels:jobs:update-status", (_event, jobId: string, status, errorMessage?: string | null) =>
    db.labels.updatePrintJobStatus(jobId, status, errorMessage)
  );

  protectedHandle("labels:print-html", async (_event, payload: { jobId?: string; html: string; pageWidthMm: number; pageHeightMm: number; printerName?: string; silent?: boolean; copies?: number }) => {
    if (!payload || typeof payload.html !== "string" || !payload.html.trim()) throw new Error("HTML de etiqueta inválido.");
    if (payload.html.length > 10 * 1024 * 1024) throw new Error("Conteúdo de impressão excede o limite de 10 MB.");
    const widthMm = Number(payload.pageWidthMm);
    const heightMm = Number(payload.pageHeightMm);
    if (!Number.isFinite(widthMm) || widthMm < 10 || widthMm > 300 || !Number.isFinite(heightMm) || heightMm < 10 || heightMm > 300) {
      throw new Error("Dimensões de página da etiqueta inválidas (10 a 300 mm).");
    }
    const copies = payload.copies === undefined ? 1 : Math.round(Number(payload.copies));
    if (!Number.isFinite(copies) || copies < 1 || copies > 500) throw new Error("Quantidade de cópias inválida (1 a 500).");
    const safePayload = {
      html: payload.html,
      pageWidthMm: widthMm,
      pageHeightMm: heightMm,
      printerName: typeof payload.printerName === "string" ? payload.printerName.replace(/[\u0000-\u001F\u007F]/g, "").slice(0, 220) : "",
      silent: Boolean(payload.silent && payload.printerName),
      copies
    };
    if (payload.jobId) {
      db.labels.updatePrintJobStatus(payload.jobId, "sent", null);
    }
    const res = await printLabelHtml(safePayload);
    if (payload.jobId) {
      if (res.success) {
        db.labels.updatePrintJobStatus(payload.jobId, "completed", null);
      } else {
        db.labels.updatePrintJobStatus(payload.jobId, "failed", res.error || "Falha na impressão.");
      }
    }
    return res;
  });

  protectedHandle("labels:export-pdf", (_event, payload: { html: string; pageWidthMm: number; pageHeightMm: number; defaultFilename?: string }) => {
    if (!payload || typeof payload.html !== "string" || !payload.html.trim()) throw new Error("HTML de etiqueta inválido.");
    if (payload.html.length > 10 * 1024 * 1024) throw new Error("Conteúdo de exportação excede o limite de 10 MB.");
    const widthMm = Number(payload.pageWidthMm);
    const heightMm = Number(payload.pageHeightMm);
    if (!Number.isFinite(widthMm) || widthMm < 10 || widthMm > 300 || !Number.isFinite(heightMm) || heightMm < 10 || heightMm > 300) {
      throw new Error("Dimensões de página da etiqueta inválidas (10 a 300 mm).");
    }
    return exportLabelPdf(mainWindow, {
      html: payload.html,
      pageWidthMm: widthMm,
      pageHeightMm: heightMm,
      defaultFilename: typeof payload.defaultFilename === "string" ? path.basename(payload.defaultFilename) : undefined
    });
  });

  protectedHandle("labels:print-calibration-test", async (_event, params) => {
    const html = buildCalibrationTestHtml(params);
    return printLabelHtml({
      html,
      pageWidthMm: Number(params.pageWidthMm || 86),
      pageHeightMm: Number(params.pageHeightMm || 29),
      printerName: params.printerName || "",
      silent: Boolean(params.silent && params.printerName),
      copies: 1
    });
  });

  protectedHandle("labels:import-image", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: "Importar imagem de etiqueta de referência",
      properties: ["openFile"],
      filters: [{ name: "Imagens (PNG, JPG, JPEG, WEBP)", extensions: ["png", "jpg", "jpeg", "webp"] }]
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const filePath = result.filePaths[0];
    const stat = fs.statSync(filePath);
    if (stat.size > 15 * 1024 * 1024) throw new Error("Imagem muito grande (limite 15 MB).");
    const ext = path.extname(filePath).toLowerCase().replace(".", "");
    const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
    const base64 = fs.readFileSync(filePath).toString("base64");
    return { canceled: false, fileName: path.basename(filePath), dataUrl: `data:${mime};base64,${base64}` };
  });

  protectedHandle("labels:export-template-file", async (_event, payload: { fileName: string; content: string }) => {
    const safeName = path.basename(String(payload?.fileName || "modelo-etiqueta.smkon-label.json").replace(/[<>:"/\\|?*]/g, "_"));
    const content = String(payload?.content || "");
    if (content.length > 5 * 1024 * 1024) throw new Error("Modelo excede o limite de 5 MB.");
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: "Exportar modelo de etiqueta",
      defaultPath: safeName || "modelo-etiqueta.smkon-label.json",
      filters: [{ name: "Modelo SMKON", extensions: ["json", "smkon-label.json"] }]
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    fs.writeFileSync(result.filePath, content, "utf8");
    return { canceled: false, filePath: result.filePath };
  });

  protectedHandle("labels:import-template-file", async (event) => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: "Importar modelo de etiqueta",
      properties: ["openFile"],
      filters: [{ name: "Modelo SMKON JSON", extensions: ["json"] }]
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const raw = fs.readFileSync(result.filePaths[0], "utf8");
    if (raw.length > 5 * 1024 * 1024) throw new Error("Arquivo de modelo excede o limite de 5 MB.");
    const saved = db.labels.importTemplatePayload(raw, sessions.get(event.sender.id));
    return { canceled: false, template: saved };
  });

  // --- Platform Evolution IPC ---
  protectedHandle("permissions:get", (event) => db.getOperatorEffectivePermissions(sessions.get(event.sender.id)!));
  protectedHandle("permissions:get-for", (_event, operatorId: string) => {
    const op = db.getOperatorSession(operatorId) as OperatorSession | null;
    if (!op) throw new Error("Operador não encontrado.");
    return db.getOperatorEffectivePermissions(op);
  });
  protectedHandle("permissions:save", (event, operatorId: string, input: any) =>
    db.saveOperatorCustomPermissions(operatorId, input, sessions.get(event.sender.id)!)
  );

  protectedHandle("runtime:settings:get", () => db.platform.getSystemRuntimeSettings());
  protectedHandle("runtime:settings:save", (event, input) => db.platform.saveSystemRuntimeSettings(input, sessions.get(event.sender.id)!));

  protectedHandle("intelligence:overview", (event, fromDate: string, toDate: string) =>
    db.platform.getCommercialIntelligence(fromDate, toDate, sessions.get(event.sender.id)!)
  );
  protectedHandle("stock:forecast", (event, daysWindow?: number) =>
    db.platform.getSmartDemandForecast(daysWindow, sessions.get(event.sender.id)!)
  );
  protectedHandle("autopilot:actions", (event) => db.platform.getAutopilotActions(sessions.get(event.sender.id)!));
  protectedHandle("pricing:simulate", (event, input) => db.platform.simulatePricing(input, sessions.get(event.sender.id)!));

  protectedHandle("returns:list", (event) => db.platform.listReturns(sessions.get(event.sender.id)!));
  protectedHandle("returns:create", (event, input) => db.platform.createReturn(input, sessions.get(event.sender.id)!));

  protectedHandle("purchase_orders:list", (event) => db.platform.listPurchaseOrders(sessions.get(event.sender.id)!));
  protectedHandle("purchase_orders:items", (event, orderId: string) => db.platform.getPurchaseOrderItems(orderId, sessions.get(event.sender.id)!));
  protectedHandle("purchase_orders:create", (event, input) => db.platform.createPurchaseOrder(input, sessions.get(event.sender.id)!));
  protectedHandle("purchase_orders:receive", (event, orderId: string, items) => db.platform.receivePurchaseOrder(orderId, items, sessions.get(event.sender.id)!));

  protectedHandle("crm:details", (_event, customerId: string) => db.platform.getCustomerCrmDetails(customerId));
  protectedHandle("crm:profile:save", (_event, customerId: string, input) => db.platform.saveCustomerCrmProfile(customerId, input));
  protectedHandle("crm:loyalty:adjust", (_event, customerId: string, kind, points: number, reason: string) =>
    db.platform.adjustLoyaltyPoints(customerId, kind, points, reason)
  );
  protectedHandle("crm:campaigns:list", (event) => db.platform.listCrmCampaigns(sessions.get(event.sender.id)!));
  protectedHandle("crm:campaigns:create", (event, input) => db.platform.createCrmCampaign(input, sessions.get(event.sender.id)!));

  protectedHandle("commissions:rules:list", (event) => db.platform.listCommissionRules(sessions.get(event.sender.id)!));
  protectedHandle("commissions:rules:save", (event, input) => db.platform.saveCommissionRule(input, sessions.get(event.sender.id)!));
  protectedHandle("commissions:list", (event) => db.platform.listCommissionEntries(sessions.get(event.sender.id)!));

  protectedHandle("tasks:list", (event) => db.platform.listTasks(sessions.get(event.sender.id)!));
  protectedHandle("tasks:save", (event, input) => db.platform.saveTask(input, sessions.get(event.sender.id)!));
  protectedHandle("tasks:update", (event, id: string, status, notes?: string) =>
    db.platform.updateTaskStatus(id, status, notes, sessions.get(event.sender.id)!)
  );

  protectedHandle("inventory:counts:list", () => db.platform.listInventoryCounts());
  protectedHandle("inventory:counts:create", (event, input) => db.platform.createInventoryCount(input, sessions.get(event.sender.id)!));
  protectedHandle("inventory:counts:items", (_event, countId: string) => db.platform.getInventoryCountItems(countId));
  protectedHandle("inventory:counts:upsert", (_event, countId: string, productId: string, countedQty: number) =>
    db.platform.upsertInventoryCountItem(countId, productId, countedQty)
  );
  protectedHandle("inventory:counts:apply", (event, countId: string) => db.platform.applyInventoryCount(countId, sessions.get(event.sender.id)!));

  protectedHandle("units:list", () => db.platform.listUnits());
  protectedHandle("units:save", (event, input) => db.platform.saveUnit(input, sessions.get(event.sender.id)!));
  protectedHandle("units:transfers:list", (event) => db.platform.listStockTransfers(sessions.get(event.sender.id)!));
  protectedHandle("units:transfers:create", (event, input) => db.platform.createStockTransfer(input, sessions.get(event.sender.id)!));

  protectedHandle("catalog:media:list", (_event, productId?: string) => db.platform.listProductMedia(productId));
  protectedHandle("catalog:media:save", (_event, productId: string, dataUrl: string, isPrimary?: boolean) =>
    db.platform.saveProductMedia(productId, dataUrl, isPrimary)
  );

  protectedHandle("audit:analytics", (event) => db.platform.getAuditAnalytics(sessions.get(event.sender.id)!));
  protectedHandle("approvals:resolve", (event, id: string, decision) => db.platform.resolveApprovalRequest(id, decision, sessions.get(event.sender.id)!));
  protectedHandle("assistant:ask", (event, question: string) => db.platform.askSmartAssistant(question, sessions.get(event.sender.id)!));

  // --- Universal Commerce Engine IPC ---
  protectedHandle("universal:profile:get", () => db.universal.getBusinessProfile());
  protectedHandle("universal:profile:save", (event, input) => db.universal.saveBusinessProfile(input, sessions.get(event.sender.id)));
  protectedHandle("universal:profile:preset", (event, segment) => db.universal.applySegmentPreset(segment, sessions.get(event.sender.id)));

  protectedHandle("universal:kits:get", (_event, kitProductId: string) => db.universal.getKitComponents(kitProductId));
  protectedHandle("universal:kits:save", (_event, kitProductId: string, items) => db.universal.saveKitComponents(kitProductId, items));
  protectedHandle("universal:expiring:list", (_event, withinDays?: number) => db.universal.listExpiringProducts(withinDays));

  protectedHandle("universal:receivables:list", (_event, status?: string) => db.universal.listReceivables(status));
  protectedHandle("universal:receivables:create", (event, input) => db.universal.createReceivable(input, sessions.get(event.sender.id)));
  protectedHandle("universal:receivables:pay", (event, input) => db.universal.receivePayment(input, sessions.get(event.sender.id)));
  protectedHandle("universal:receivables:payments", (_event, receivableId: string) => db.universal.listReceivablePayments(receivableId));

  protectedHandle("universal:quotes:list", () => db.universal.listQuotes());
  protectedHandle("universal:quotes:save", (event, input) => db.universal.saveQuote(input, sessions.get(event.sender.id)));
  protectedHandle("universal:quotes:status", (_event, id: string, status, convertedSaleId?: string) => db.universal.updateQuoteStatus(id, status, convertedSaleId));

  protectedHandle("universal:tables:list", () => db.universal.listTables());
  protectedHandle("universal:tables:save", (_event, input) => db.universal.saveTable(input));
  protectedHandle("universal:tables:open", (_event, tableId: string, customerName?: string, waiterName?: string) => db.universal.openTable(tableId, customerName, waiterName));
  protectedHandle("universal:tables:add-item", (_event, input) => db.universal.addTableItem(input));
  protectedHandle("universal:tables:item-status", (_event, itemId: string, kitchenStatus) => db.universal.updateTableItemStatus(itemId, kitchenStatus));
  protectedHandle("universal:tables:remove-item", (_event, itemId: string) => db.universal.removeTableItem(itemId));
  protectedHandle("universal:tables:status", (_event, tableId: string, status) => db.universal.setTableStatus(tableId, status));

  protectedHandle("universal:os:list", (_event, status?: string) => db.universal.listServiceOrders(status));
  protectedHandle("universal:os:save", (event, input) => db.universal.saveServiceOrder(input, sessions.get(event.sender.id)));

  protectedHandle("universal:expenses:list", (_event, fromDate?: string, toDate?: string) => db.universal.listExpenses(fromDate, toDate));
  protectedHandle("universal:expenses:save", (event, input) => db.universal.saveExpense(input, sessions.get(event.sender.id)));
  protectedHandle("universal:expenses:delete", (_event, id: string) => db.universal.deleteExpense(id));
  protectedHandle("universal:card-fees:list", () => db.universal.listCardFeeRates());
  protectedHandle("universal:card-fees:save", (_event, rates) => db.universal.saveCardFeeRates(rates));
  protectedHandle("universal:dre:report", (_event, fromDate: string, toDate: string) => db.universal.getDreReport(fromDate, toDate));

  protectedHandle("universal:import:csv-file", async (event) => {
    const pick = await dialog.showOpenDialog(mainWindow!, {
      title: "Importar catálogo de produtos (CSV)",
      properties: ["openFile"],
      filters: [{ name: "Planilha CSV", extensions: ["csv", "txt"] }]
    });
    if (pick.canceled || !pick.filePaths[0]) return { canceled: true };
    if (fs.statSync(pick.filePaths[0]).size > 15 * 1024 * 1024) throw new Error("Arquivo CSV excede o limite de 15 MB.");
    const text = fs.readFileSync(pick.filePaths[0], "utf8");
    const result = db.universal.importProductsCsv(text, sessions.get(event.sender.id));
    return { canceled: false, ...result };
  });

  protectedHandle("universal:import:nfe-xml-file", async (event, defaultMarkupPct = 50) => {
    const pick = await dialog.showOpenDialog(mainWindow!, {
      title: "Importar XML de NF-e de compra (fornecedor)",
      properties: ["openFile"],
      filters: [{ name: "XML NF-e", extensions: ["xml"] }]
    });
    if (pick.canceled || !pick.filePaths[0]) return { canceled: true };
    if (fs.statSync(pick.filePaths[0]).size > 15 * 1024 * 1024) throw new Error("Arquivo XML excede o limite de 15 MB.");
    const markup = Number(defaultMarkupPct);
    const safeMarkup = Number.isFinite(markup) ? Math.min(1000, Math.max(0, markup)) : 50;
    const xml = fs.readFileSync(pick.filePaths[0], "utf8");
    const result = db.universal.importNfeXmlPurchase(xml, safeMarkup, sessions.get(event.sender.id));
    return { canceled: false, ...result };
  });

  protectedHandle("app:open-external", async (_event, url: string) => {
    const clean = String(url || "").trim();
    if (!/^https:\/\//i.test(clean)) throw new Error("Apenas links HTTPS são permitidos.");
    await shell.openExternal(clean);
    return { success: true };
  });

  protectedHandle("customer-display:open", (_event, payload) => openOrUpdateCustomerDisplay(payload, true));
  protectedHandle("customer-display:update", (_event, payload) => openOrUpdateCustomerDisplay(payload, false));
  protectedHandle("customer-display:close", () => {
    if (customerDisplayWindow && !customerDisplayWindow.isDestroyed()) {
      customerDisplayWindow.close();
      customerDisplayWindow = null;
    }
    return { open: false };
  });

  protectedHandle("diagnostics:read", () => ({
    version: app.getVersion(),
    platform: `${process.platform} (${process.arch})`,
    databasePath,
    logs: logger.readRecentLogs(200)
  }));

  protectedHandle("diagnostics:export", async () => {
    const save = await dialog.showSaveDialog(mainWindow!, {
      title: "Exportar pacote de diagnóstico SMKON PDV",
      defaultPath: `smkon-diagnostico-${(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })()}.txt`,
      filters: [{ name: "Relatório de texto", extensions: ["txt", "log"] }]
    });
    if (save.canceled || !save.filePath) return { canceled: true };
    const report = [
      `SMKON PDV Diagnóstico · v${app.getVersion()}`,
      `Data: ${new Date().toISOString()}`,
      `Sistema: ${process.platform} ${process.arch}`,
      `Banco: ${databasePath}`,
      `--- LOGS RECENTES ---`,
      logger.readRecentLogs(400)
    ].join("\n");
    fs.writeFileSync(save.filePath, report, "utf8");
    return { canceled: false, filePath: save.filePath };
  });

  protectedHandle("license:status", () => {
    const fp = getDeviceFingerprint();
    const pubKey = process.env.SMKON_LICENSE_PUBLIC_KEY_PEM || "";
    let token: SignedLicenseToken | null = null;
    try {
      const raw = fs.readFileSync(getLicensePath(), "utf8");
      token = JSON.parse(raw) as SignedLicenseToken;
    } catch {
      token = null;
    }
    if (token && pubKey && !verifyEd25519LicenseSignature(token, pubKey)) {
      return {
        deviceFingerprint: fp,
        licenseId: token?.payload?.licenseId || null,
        expiresAt: token?.payload?.expiresAt || null,
        valid: false,
        status: "revoked",
        plan: token?.payload?.plan || null,
        canOperatePos: false,
        daysRemaining: 0,
        message: "Assinatura criptográfica Ed25519 inválida. Solicite um token oficial SMKON."
      };
    }
    const evaluation = evaluateLicense(token, fp);
    return {
      deviceFingerprint: fp,
      licenseId: token?.payload?.licenseId || null,
      expiresAt: token?.payload?.expiresAt || null,
      ...evaluation
    };
  });

  protectedHandle("license:save", (_event, rawJson: string) => {
    const parsed = JSON.parse(String(rawJson || "")) as SignedLicenseToken;
    if (!parsed?.payload?.licenseId || !parsed?.payload?.plan || !parsed?.signature) {
      throw new Error("Token de licença inválido. Informe o JSON assinado fornecido pela SMKON.");
    }
    const pubKey = process.env.SMKON_LICENSE_PUBLIC_KEY_PEM || "";
    if (pubKey && !verifyEd25519LicenseSignature(parsed, pubKey)) {
      throw new Error("Assinatura digital Ed25519 da licença inválida ou adulterada.");
    }
    const fp = getDeviceFingerprint();
    const evaluation = evaluateLicense(parsed, fp);
    if (!evaluation.valid) {
      throw new Error(evaluation.message);
    }
    fs.writeFileSync(getLicensePath(), JSON.stringify(parsed, null, 2), { encoding: "utf8", mode: 0o600 });
    logger.info("license", "Licença atualizada localmente", { licenseId: parsed.payload.licenseId, plan: parsed.payload.plan, status: evaluation.status });
    return { deviceFingerprint: fp, licenseId: parsed.payload.licenseId, expiresAt: parsed.payload.expiresAt, ...evaluation };
  });

  protectedHandle("license:check-online", async () => {
    const fp = getDeviceFingerprint();
    const baseUrl = (process.env.SMKON_LICENSE_API_URL || "https://xupnslgygooozxfslaau.supabase.co/functions/v1/pix-license-webhook").replace(/\/+$/, "");
    const url = `${baseUrl}?deviceFingerprint=${encodeURIComponent(fp)}`;
    const body = await new Promise<string>((resolve, reject) => {
      const req = https.get(url, { timeout: 12_000 }, (res) => {
        let data = "";
        res.on("data", (chunk) => { data += chunk; });
        res.on("end", () => resolve(data));
      });
      req.on("error", (err) => reject(new Error(`Sem conexão com o servidor de licenças SMKON: ${err.message}`)));
      req.on("timeout", () => { req.destroy(); reject(new Error("Tempo esgotado ao consultar servidor de licenças SMKON.")); });
    });
    const json = JSON.parse(body || "{}") as { activated?: boolean; token?: SignedLicenseToken; message?: string };
    if (!json.activated || !json.token?.payload?.licenseId || !json.token?.signature) {
      return {
        activated: false,
        message: json.message || "Nenhuma licença paga encontrada para este terminal ainda."
      };
    }
    const pubKey = process.env.SMKON_LICENSE_PUBLIC_KEY_PEM || "";
    if (pubKey && !verifyEd25519LicenseSignature(json.token, pubKey)) {
      throw new Error("O servidor retornou um token com assinatura Ed25519 inválida.");
    }
    const evaluation = evaluateLicense(json.token, fp);
    if (!evaluation.valid) {
      throw new Error(evaluation.message);
    }
    fs.writeFileSync(getLicensePath(), JSON.stringify(json.token, null, 2), { encoding: "utf8", mode: 0o600 });
    logger.info("license", "Licença ativada automaticamente via PIX online", { licenseId: json.token.payload.licenseId, plan: json.token.payload.plan });
    return {
      activated: true,
      license: { deviceFingerprint: fp, licenseId: json.token.payload.licenseId, expiresAt: json.token.payload.expiresAt, ...evaluation }
    };
  });

  protectedHandle("scale:read-weight", async (_event, comPort: string, baudRate?: number) => {
    return readWeightFromSerialScale(comPort, baudRate);
  });
}