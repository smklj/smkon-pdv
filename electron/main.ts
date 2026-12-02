import { app, BrowserWindow, ipcMain, dialog } from "electron";
import path from "node:path";
import fs from "node:fs";
import Database from "better-sqlite3";
import QRCode from "qrcode";
import { openDatabase } from "./store";
import { buildPixPayload } from "./pix";

let mainWindow: BrowserWindow | null = null;
let db: ReturnType<typeof openDatabase>;
let databasePath = "";
type PrinterSettings = { printerName:string; paperWidth:58|80; directPrint:boolean };
const defaultPrinterSettings:PrinterSettings = { printerName:"", paperWidth:80, directPrint:false };
function printerSettingsPath() { return path.join(app.getPath("userData"), "printer-settings.json"); }
function readPrinterSettings():PrinterSettings {
  try {
    const raw=JSON.parse(fs.readFileSync(printerSettingsPath(),"utf8"));
    return {
      printerName:typeof raw.printerName==="string"?raw.printerName:"",
      paperWidth:raw.paperWidth===58?58:80,
      directPrint:raw.directPrint===true
    };
  } catch { return {...defaultPrinterSettings}; }
}
function writePrinterSettings(input:Partial<PrinterSettings>):PrinterSettings {
  const current=readPrinterSettings();
  const next:PrinterSettings={
    printerName:typeof input.printerName==="string"?input.printerName.slice(0,250):current.printerName,
    paperWidth:input.paperWidth===58?58:input.paperWidth===80?80:current.paperWidth,
    directPrint:typeof input.directPrint==="boolean"?input.directPrint:current.directPrint
  };
  fs.writeFileSync(printerSettingsPath(),JSON.stringify(next,null,2),{encoding:"utf8",mode:0o600});
  return next;
}

type OperatorSession = { id:string; name:string; role:"admin"|"operator" };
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
  "printer:settings:get":["admin","operator"], "printer:settings:save":["admin"], "printer:list":["admin"],
  "store:settings:get":["admin","operator"], "store:settings:save":["admin"], "pix:qr":["admin","operator"],
  "cash:current":["admin","operator"], "cash:open":["admin","operator"], "cash:close":["admin","operator"], "cash:summary":["admin","operator"], "cash:movements":["admin","operator"], "cash:movement":["admin","operator"], "cash:sessions":["admin","operator"],
  "audit:list":["admin"],
  "database:restore":["admin"], "database:backup":["admin"],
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
    if(!allowed.includes(current.role)) throw new Error("Seu perfil não tem permissão para esta operação.");
    return listener(event,...args);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 700,
    backgroundColor: "#f4f6f8",
    title: "SMKON PDV",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  const webContentsId=mainWindow.webContents.id;
  mainWindow.webContents.once("destroyed",()=>{sessions.delete(webContentsId);loginAttempts.delete(webContentsId);});
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) mainWindow.loadURL(devUrl);
  else mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
}

app.whenReady().then(() => {
  databasePath = path.join(app.getPath("userData"), "smkon-pdv.sqlite");
  db = openDatabase(databasePath);
  registerHandlers();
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
  protectedHandle("operators:create",(_event,name:string,pin:string,role:"admin"|"operator")=>db.createOperator(name,pin,role));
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
  protectedHandle("printer:settings:get", () => readPrinterSettings());
  protectedHandle("printer:settings:save", (_event, input:Partial<PrinterSettings>) => writePrinterSettings(input));
  protectedHandle("printer:list", async (event) => {
    const printers=await event.sender.getPrintersAsync();
    return printers.map(printer=>({name:printer.name,displayName:printer.displayName,isDefault:printer.isDefault,status:printer.status}));
  });
  protectedHandle("sales:print-receipt", async (_event, saleId: string) => {
    const details = db.getSaleDetails(saleId) as { sale: any; items: any[]; payments: any[] };
    const { sale, items, payments } = details;
    if (sale.status !== "completed") throw new Error("Não é possível imprimir comprovante de venda cancelada.");
    const settings=readPrinterSettings();
    const store = (db.getStoreSettings() as any) || {};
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
        return {success:true,usedSystemDialog:true,fallback:true};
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