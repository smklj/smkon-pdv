import { app, BrowserWindow, ipcMain, dialog, safeStorage, Menu } from "electron";
import path from "node:path";
import fs from "node:fs";
import Database from "better-sqlite3";
import QRCode from "qrcode";
import { openDatabase } from "./store";
import { registerCloudAuthHandlers, uploadCloudEvents, downloadCloudEvents } from "./cloud-auth";
import { buildPixPayload } from "./pix";
import { buildCashDrawerCommand, buildEscPosReceiptBuffer, sendRawBytesToWindowsPrinter } from "./escpos";
import {
  appendQrCodeToSignedNfce, buildUnsignedNfceXml, cancelNfceOnSefaz,
  parsePfxCertificate, signXmlNode, transmitNfceToSefaz, type FiscalEmitConfig
} from "./nfce";
import {
  checkDynamicPixStatus, checkMercadoPagoPointOrder,
  createDynamicPixCharge, createMercadoPagoPointOrder
} from "./payments";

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
  if (stored.startsWith("enc:") && safeStorage.isEncryptionAvailable()) {
    return safeStorage.decryptString(Buffer.from(stored.slice(4), "base64"));
  }
  if (stored.startsWith("b64:")) {
    return Buffer.from(stored.slice(4), "base64").toString("utf8");
  }
  return stored;
}

let mainWindow: BrowserWindow | null = null;
let db: ReturnType<typeof openDatabase>;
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

type OperatorSession = { id:string; name:string; role:"admin"|"operator"; permissions?:string[]|null };
const sessions = new Map<number,OperatorSession>();
const loginAttempts = new Map<number,{count:number;blockedUntil:number}>();
const operatorPermissions:Record<string,Array<"admin"|"operator">> = {
  "products:list":["admin","operator"], "products:list-all":["admin"], "products:set-active":["admin"], "products:save":["admin"],
  "customers:list":["admin","operator"], "customers:save":["admin","operator"], "suppliers:list":["admin","operator"], "suppliers:save":["admin"],
  "stock:movements":["admin","operator"], "stock:adjust":["admin"], "stock:insights":["admin"],
  "purchases:list":["admin"], "purchases:create":["admin"], "purchases:items":["admin"],
  "payables:list":["admin"], "payables:payments":["admin"], "payables:pay":["admin"], "finance:overview":["admin"], "reports:management":["admin"],
  "sales:list":["admin","operator"], "sales:payment-totals":["admin"], "sales:create":["admin","operator"], "sales:cancel":["admin"], "sales:items":["admin","operator"], "sales:details":["admin","operator"], "sales:print-receipt":["admin","operator"],
  "sales:held:list":["admin","operator"], "sales:held:save":["admin","operator"], "sales:held:delete":["admin","operator"],
  "printer:settings:get":["admin","operator"], "printer:settings:save":["admin"], "printer:list":["admin"], "printer:open-drawer":["admin","operator"],
  "store:settings:get":["admin","operator"], "store:settings:save":["admin"], "pix:qr":["admin","operator"],
  "fiscal:settings:get":["admin","operator"], "fiscal:settings:save":["admin"], "fiscal:select-certificate":["admin"], "fiscal:test-certificate":["admin"],
  "fiscal:documents:list":["admin","operator"], "fiscal:emit":["admin","operator"], "fiscal:retransmit":["admin","operator"], "fiscal:cancel":["admin"], "fiscal:print-danfe":["admin","operator"],
  "payments:integrations:get":["admin","operator"], "payments:integrations:save":["admin"],
  "payments:pix:create":["admin","operator"], "payments:pix:status":["admin","operator"],
  "payments:point:create":["admin","operator"], "payments:point:status":["admin","operator"],
  "cash:current":["admin","operator"], "cash:open":["admin","operator"], "cash:close":["admin","operator"], "cash:summary":["admin","operator"], "cash:movements":["admin","operator"], "cash:movement":["admin","operator"], "cash:sessions":["admin","operator"],
  "audit:list":["admin"],
  "database:restore":["admin"], "database:backup":["admin"],
};
const extraPermissionByChannel:Record<string,string> = {
  "products:list-all":"products", "products:set-active":"products", "products:save":"products",
  "suppliers:save":"suppliers",
  "stock:adjust":"stock", "stock:insights":"stock",
  "purchases:list":"purchases", "purchases:create":"purchases", "purchases:items":"purchases",
  "payables:list":"finance", "payables:payments":"finance", "payables:pay":"finance", "finance:overview":"finance",
  "reports:management":"reports",
  "fiscal:settings:save":"fiscal", "fiscal:select-certificate":"fiscal", "fiscal:test-certificate":"fiscal", "fiscal:cancel":"fiscal",
  "printer:settings:save":"settings", "printer:list":"settings", "store:settings:save":"settings", "payments:integrations:save":"settings",
  "audit:list":"audit", "database:restore":"backup", "database:backup":"backup",
  "sync:context:get":"cloud", "sync:context:set":"cloud", "sync:outbox:stats":"cloud", "sync:run-now":"cloud",
  "sync:inbox:list":"cloud", "sync:inbox:stats":"cloud", "sync:inbox:reconcile":"cloud", "sync:inbox:decide":"cloud"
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
    const extraPermission=extraPermissionByChannel[channel];
    const hasExtraPermission=current.role==="operator" && !!extraPermission && Array.isArray(current.permissions) && current.permissions.includes(extraPermission);
    if(current.role!=="admin" && !allowed.includes(current.role) && !hasExtraPermission) {
      throw new Error("Seu perfil não tem permissão para esta operação.");
    }
    return listener(event,...args);
  });
}

function createWindow() {
  const isDevelopment = Boolean(process.env.VITE_DEV_SERVER_URL);
  mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1280, minHeight: 720,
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
  const webContentsId=mainWindow.webContents.id;
  mainWindow.webContents.once("destroyed",()=>{sessions.delete(webContentsId);loginAttempts.delete(webContentsId);});
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) mainWindow.loadURL(devUrl);
  else mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
}


let cloudSyncInProgress = false;
async function runCloudSyncOnce(): Promise<{accepted:number;failed:number;downloaded:number;hasMore?:boolean;skipped?:string}> {
  if (cloudSyncInProgress) return { accepted:0, failed:0, downloaded:0, skipped:"already_running" };
  cloudSyncInProgress = true;
  try {
    const context = db.getSyncContext() as {
      company_id:string|null; branch_id:string|null; terminal_id:string|null;
    };
    if (!context?.company_id || !context.branch_id || !context.terminal_id) {
      return { accepted:0, failed:0, downloaded:0, skipped:"terminal_not_bound" };
    }

    // Upload is best-effort; a branch with no pending writes still downloads remote events.
    const pending = db.listPendingSyncEvents(100,context.company_id,context.branch_id,context.terminal_id) as Array<{
      id:string;client_event_id:string;company_id:string;branch_id:string;terminal_id:string|null;
      entity_type:string;entity_id:string;operation:"upsert"|"delete";payload_json:string;created_at:string;
    }>;
    const upload = pending.length ? await uploadCloudEvents(pending) : {accepted:[],failed:[]};
    if (upload.accepted.length) db.markSyncEventsSynced(upload.accepted);
    for (const failure of upload.failed) db.markSyncEventFailed(failure.id,failure.message);

    const cursor = db.getSyncPullCursor(context.company_id,context.branch_id) as
      {last_server_received_at:string;last_server_event_id:string}|null;
    const page = await downloadCloudEvents(context.company_id,context.branch_id,
      cursor ? {server_received_at:cursor.last_server_received_at,id:cursor.last_server_event_id} : null,200);
    const persisted = db.persistRemoteSyncPage(context.company_id,context.branch_id,page.events,page.nextCursor);
    return {
      accepted:upload.accepted.length,
      failed:upload.failed.length,
      downloaded:persisted.inserted,
      hasMore:page.hasMore
    };
  } catch (error) {
    return { accepted:0, failed:0, downloaded:0, skipped:error instanceof Error ? error.message : "sync_failed" };
  } finally {
    cloudSyncInProgress = false;
  }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  app.on("browser-window-created", (_event, window) => { window.removeMenu(); });
  databasePath = path.join(app.getPath("userData"), "smkon-pdv.sqlite");
  db = openDatabase(databasePath);
  registerHandlers();
  registerCloudAuthHandlers();
  ipcMain.handle("sync:run-now", async (event) => { assertMainFrame(event); return runCloudSyncOnce(); });
  ipcMain.handle("sync:inbox:list", (event) => { assertMainFrame(event); return db.listRemoteSyncInbox(100); });
  ipcMain.handle("sync:inbox:stats", (event) => { assertMainFrame(event); return db.getSyncInboxStats(); });
  ipcMain.handle("sync:inbox:reconcile", (event) => { assertMainFrame(event); return db.reconcileRemoteSyncInbox(200); });
  protectedHandle("sync:inbox:decide", (event,input) => db.decideSyncInboxConflict(input,sessions.get(event.sender.id)!));
  setInterval(() => { void runCloudSyncOnce(); }, 30_000);
  createWindow();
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
  protectedHandle("operators:create",(event,name:string,pin:string,role:"admin"|"operator",permissions?:string[])=>db.createOperator(name,pin,role,permissions,sessions.get(event.sender.id)!));
  protectedHandle("operators:update",(event,id:string,input)=>{
    const updated=db.updateOperator(id,input,sessions.get(event.sender.id)!);
    for(const [webId,session] of sessions) {
      if(session.id!==id) continue;
      if(webId===event.sender.id) {
        const refreshed=db.getOperatorSession(id) as OperatorSession|null;
        if(refreshed) sessions.set(webId,refreshed);
        else sessions.delete(webId);
      } else {
        sessions.delete(webId);
      }
    }
    return updated;
  });
  protectedHandle("operators:set-active",(event,id:string,active:boolean)=>{
    const result=db.setOperatorActive(id,active,sessions.get(event.sender.id)!);
    if(!active) for(const [webId,session] of sessions) if(session.id===id) sessions.delete(webId);
    return result;
  });
  protectedHandle("operators:change-pin",(event,id:string,pin:string)=>{
    const result=db.changeOperatorPin(id,pin,sessions.get(event.sender.id)!);
    for(const [webId,session] of sessions) if(session.id===id && webId!==event.sender.id) sessions.delete(webId);
    return result;
  });
  protectedHandle("products:list", () => db.listProducts());
  protectedHandle("products:list-all", () => db.listAllProducts());
  protectedHandle("products:set-active", (_event, id:string, active:boolean) => db.setProductActive(id,active));
  protectedHandle("products:save", (_event, product) => db.saveProduct(product));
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
  protectedHandle("sales:create", (event, sale) => db.createSale(sale, sessions.get(event.sender.id)!));
  protectedHandle("sales:cancel", (event, saleId: string, reason: string) => db.cancelSale(saleId, reason, sessions.get(event.sender.id)!));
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
  protectedHandle("sync:context:get", () => db.getSyncContext());
  protectedHandle("sync:context:set", (_event, context) => db.setSyncContext(context));
  protectedHandle("sync:outbox:stats", () => db.getSyncOutboxStats());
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
    let certSubject: string | null | undefined = undefined;
    let certValidTo: string | null | undefined = undefined;
    const current = db.getFiscalSettingsRaw();
    const certPath = typeof input.cert_path === "string" ? input.cert_path.trim() : (current.cert_path || "");
    const certPass = typeof input.cert_password === "string" && input.cert_password.length > 0
      ? input.cert_password
      : decryptSecret(current.cert_pass_enc);
    if (certPath && fs.existsSync(certPath) && (typeof input.cert_password === "string" && input.cert_password.length > 0 || input.cert_path !== current.cert_path)) {
      const parsed = parsePfxCertificate(certPath, certPass);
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
    const targetPath = (certPath || raw.cert_path || "").trim();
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
        payments: payments.map((p) => ({ method: p.method, amount: Number(p.amount) })),
        changeAmount: Number(sale.change_amount || 0),
        total: Number(sale.total)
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
        vNF: Number(sale.total),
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
      const status = sefaz.cStat === "100" ? "authorized" : "rejected";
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
    } catch (networkError) {
      if (rawSettings.allow_contingency === 1) {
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
    const status = sefaz.cStat === "100" ? "authorized" : "rejected";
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
    return db.markFiscalDocumentCancelled(doc.id, res.nProt, cleanReason, sessions.get(event.sender.id)!);
  });

  protectedHandle("fiscal:print-danfe", async (_event, docId: string) => {
    const doc = db.getFiscalDocumentById(docId);
    if (!doc) throw new Error("NFC-e não encontrada.");
    const { sale, items, payments, customer } = db.getSaleForFiscal(doc.sale_id);
    const fiscal = db.getFiscalSettingsRaw();
    const settings = readPrinterSettings();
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
    return createMercadoPagoPointOrder({
      accessToken: decryptSecret(integ.tef_token_enc),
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
    return checkMercadoPagoPointOrder({
      accessToken: decryptSecret(integ.tef_token_enc),
      orderId
    });
  });
  protectedHandle("sales:print-receipt", async (_event, saleId: string) => {
    const details = db.getSaleDetails(saleId) as { sale: any; items: any[]; payments: any[] };
    const { sale, items, payments } = details;
    if (sale.status !== "completed") throw new Error("Não é possível imprimir comprovante de venda cancelada.");
    const settings=readPrinterSettings();
    const store = (db.getStoreSettings() as any) || {};
    const hasCashPayment = sale.cash_received !== null && sale.cash_received !== undefined
      || payments.some((p: any) => p.method === "Dinheiro");

    if (settings.rawEscPosPrint && settings.printerName) {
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
  protectedHandle("cash:summary", () => db.cashSummary());
  protectedHandle("cash:movements", () => db.listCashMovements());
  protectedHandle("cash:movement", (event, type:string, amount:number, reason:string) => db.cashMovement(type,amount,reason,sessions.get(event.sender.id)!));
  protectedHandle("database:restore", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: "Selecionar backup para restauração",
      properties: ["openFile"],
      filters: [{ name: "Banco SQLite", extensions: ["sqlite","db"] }]
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const source = result.filePaths[0];
    if (path.resolve(source) === path.resolve(databasePath)) throw new Error("Selecione um arquivo de backup diferente do banco em uso.");
    let candidate: Database.Database | null = null;
    try {
      candidate = new Database(source, { readonly: true, fileMustExist: true });
      const integrity = candidate.pragma("integrity_check") as Array<{integrity_check:string}>;
      if (!integrity.length || integrity.some(row => row.integrity_check !== "ok")) throw new Error("O arquivo selecionado não passou na verificação de integridade SQLite.");
      const hasProducts = candidate.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='products'").get();
      const hasSales = candidate.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sales'").get();
      if (!hasProducts || !hasSales) throw new Error("O arquivo não parece ser um backup válido do SMKON PDV.");
    } finally {
      candidate?.close();
    }
    const safetyCopy = `${databasePath}.pre-restore-${Date.now()}.sqlite`;
    db.pragma("wal_checkpoint(FULL)");
    await db.backup(safetyCopy);
    db.close();
    for (const suffix of ["-wal","-shm"]) {
      const sidecar = `${databasePath}${suffix}`;
      if (fs.existsSync(sidecar)) fs.rmSync(sidecar, { force: true });
    }
    fs.copyFileSync(source, databasePath);
    app.relaunch();
    app.exit(0);
    return { canceled: false, safetyCopy };
  });
  protectedHandle("database:backup", async () => {
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: "Salvar backup do SMKON PDV",
      defaultPath: `SMKON-backup-${new Date().toISOString().slice(0,10)}.sqlite`,
      filters: [{ name: "Banco SQLite", extensions: ["sqlite"] }]
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    await db.backup(result.filePath);
    return { canceled: false, filePath: result.filePath };
  });
}