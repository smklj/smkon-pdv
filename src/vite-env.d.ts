/// <reference types="vite/client" />
import type {
  Product,
  Sale,
  SaleItem,
  SalePayment,
  CashSession,
  Customer,
  Supplier,
  StoreSettings,
  PrinterSettings,
  FiscalSettings,
  FiscalDocument,
  PaymentIntegrations,
  HeldSale,
  AuditLogEntry
} from "./types";

declare global {
  interface Window {
    smkon: {
      authStatus: () => Promise<{setupRequired:boolean}>;
      authCurrent: () => Promise<{id:string;name:string;role:"admin"|"operator";permissions?:string[]|null}|null>;
      setupAdmin: (name:string,pin:string) => Promise<{id:string;name:string;role:"admin"|"operator";permissions?:string[]|null}>;
      login: (pin:string) => Promise<{id:string;name:string;role:"admin"|"operator";permissions?:string[]|null}>;
      logout: () => Promise<{success:boolean}>;
      cloudAuthStatus: () => Promise<{configured:boolean;authenticated:boolean;user:{id:string;email:string|null}|null}>;
      cloudSignIn: (email:string,password:string) => Promise<{id:string;email:string|null}>;
      cloudSignUp: (email:string,password:string) => Promise<{id:string;email:string|null;confirmationRequired:boolean}>;
      cloudBootstrapCompany: (input:{legalName:string;tradeName:string;branchName:string;branchCode:string;terminalName:string}) => Promise<{company_id:string;branch_id:string;terminal_id:string;installation_id:string}>;
      cloudCreateTerminalInvitation: (input:{companyId:string;branchId:string;role:"manager"|"cashier"|"inventory"|"viewer"}) => Promise<{token:string;expires_at:string}>;
      cloudAcceptTerminalInvitation: (input:{token:string;terminalName:string}) => Promise<{company_id:string;branch_id:string;terminal_id:string;installation_id:string;role?:string}>;
      cloudSignOut: () => Promise<{success:boolean}>;
      listOperators: () => Promise<Array<{id:string;name:string;role:"admin"|"operator";active:number;created_at:string;last_login_at:string|null;permissions:string[]|null}>>;
      createOperator: (name:string,pin:string,role:"admin"|"operator",permissions?:string[]) => Promise<unknown>;
      updateOperator: (id:string,input:{name:string;role:"admin"|"operator";permissions?:string[]}) => Promise<{id:string;name:string;role:"admin"|"operator";active:number;permissions:string[]|null}>;
      setOperatorActive: (id:string,active:boolean) => Promise<{success:boolean;active:boolean}>;
      changeOperatorPin: (id:string,pin:string) => Promise<{success:boolean}>;
      listProducts: () => Promise<Product[]>;
      listAllProducts: () => Promise<Product[]>;
      setProductActive: (id:string, active:boolean) => Promise<{success:boolean;active:boolean}>;
      saveProduct: (product: Partial<Product>) => Promise<Product>;
      listCustomers: () => Promise<Customer[]>;
      saveCustomer: (person: {id?:string;name:string;document?:string;phone?:string;email?:string}) => Promise<Customer>;
      listSuppliers: () => Promise<Supplier[]>;
      saveSupplier: (person: {id?:string;name:string;document?:string;phone?:string;email?:string}) => Promise<Supplier>;
      inventoryInsights: (asOfDate:string) => Promise<{asOfDate:string;products:Array<{id:string;name:string;sku:string;category:string;stock:number;current_cost:number;sale_price:number;sold_30:number;last_sale_date:string|null;avg_daily:number;days_cover:number|null;suggested_purchase:number;last_purchase_date:string|null;last_supplier:string|null;last_supplier_cost:number|null;min_supplier_cost:number|null;max_supplier_cost:number|null}>}>;
      listStockMovements: () => Promise<Array<{id:string;product_id:string;product_name:string;sku:string;movement_type:string;quantity:number;reason:string;created_at:string}>>;
      listPurchases: () => Promise<Array<{id:string;number:number;supplier_id:string;supplier_name:string;total:number;status:string;operator_name:string|null;created_at:string}>>;
      createPurchase: (input:{supplierId:string;dueDate?:string;installments?:Array<{dueDate:string;amount:number}>;items:Array<{productId:string;quantity:number;unitCost:number}>}) => Promise<{id:string;number:number;total:number}>;
      listPayables: () => Promise<Array<{id:string;payable_id:string;purchase_id:string;purchase_number:number;supplier_name:string;installment_number:number;due_date:string;total_amount:number;paid_amount:number;balance:number;status:string;created_at:string}>>;
      listPayablePayments: (installmentId:string) => Promise<Array<{id:string;amount:number;method:string;payment_date:string;operator_name:string|null;created_at:string}>>;
      registerPayablePayment: (input:{installmentId:string;amount:number;method:string;paymentDate:string}) => Promise<{paidAmount:number;balance:number;status:string}>;
      financialOverview: (fromDate:string,toDate:string) => Promise<{fromDate:string;toDate:string;totalIncome:number;totalExpenses:number;net:number;outstanding:number;rows:Array<{day:string;income:number;expenses:number;balance:number}>}>;
      managementReport: (fromDate:string,toDate:string) => Promise<{fromDate:string;toDate:string;salesCount:number;revenue:number;averageTicket:number;unitsSold:number;historicalCost:number;historicalProfit:number;historicalMargin:number;revenueWithHistoricalCost:number;unitsWithHistoricalCost:number;unitsWithoutHistoricalCost:number;lowStockThreshold?:number;topProducts:Array<{product_id:string;name:string;sku:string;quantity:number;revenue:number;historical_cost:number;historical_profit:number;historical_margin:number|null;units_with_cost:number;units_without_cost:number}>;daily:Array<{day:string;sales_count:number;revenue:number}>;methods:Array<{method:string;total:number}>;lowStock:Array<{id:string;name:string;sku:string;stock:number;cost:number;price:number}>}>;
      listPurchaseItems: (purchaseId:string) => Promise<Array<{id:string;purchase_id:string;product_id:string;product_name:string;quantity:number;unit_cost:number;line_total:number}>>;
      adjustStock: (productId:string,movementType:string,quantity:number,reason:string) => Promise<{success:boolean;stock:number}>;
      listSales: () => Promise<Sale[]>;
      paymentTotals: () => Promise<Array<{method:string;total:number}>>;
      createSale: (sale: {items: Array<{productId:string;quantity:number;unitPrice:number;discountAmount?:number}>;paymentMethod?:string;payments?:Array<{method:string;amount:number;cardBrand?:string;installments?:number;nsu?:string;externalId?:string;provider?:string}>;customerId?:string;discountAmount?:number;cashReceived?:number;notes?:string;total:number}) => Promise<{id:string;number:number;total:number;changeAmount?:number}>;
      cancelSale: (saleId:string, reason:string) => Promise<{success:boolean;saleNumber:number}>;
      listSaleItems: (saleId:string) => Promise<SaleItem[]>;
      getSaleDetails: (saleId:string) => Promise<{sale:Sale;items:SaleItem[];payments:SalePayment[]}>;
      listHeldSales: () => Promise<HeldSale[]>;
      saveHeldSale: (input:{label:string;customerId?:string;items:Array<{productId:string;quantity:number;discountAmount?:number}>;discountAmount?:number;notes?:string}) => Promise<HeldSale>;
      deleteHeldSale: (id:string) => Promise<{success:boolean}>;
      printReceipt: (saleId:string) => Promise<{success:boolean;usedSystemDialog?:boolean;fallback?:boolean;rawEscPos?:boolean}>;
      getPrinterSettings: () => Promise<PrinterSettings>;
      savePrinterSettings: (settings:Partial<PrinterSettings>) => Promise<PrinterSettings>;
      listPrinters: () => Promise<Array<{name:string;displayName:string;isDefault:boolean;status:number}>>;
      openCashDrawer: (reason?:string) => Promise<{success:boolean;printerName:string}>;
      getStoreSettings: () => Promise<StoreSettings>;
      saveStoreSettings: (settings: Partial<StoreSettings>) => Promise<StoreSettings>;
      generatePixQr: (amount:number, txid?:string) => Promise<{configured:boolean;payload?:string;svg?:string;pixKey?:string}>;
      getFiscalSettings: () => Promise<FiscalSettings>;
      saveFiscalSettings: (settings: Partial<FiscalSettings> & {csc_token?:string;cert_password?:string}) => Promise<{success:boolean;cert_subject:string;cert_valid_to:string}>;
      selectFiscalCertificate: () => Promise<{canceled:boolean;filePath?:string}>;
      testFiscalCertificate: (certPath?:string, password?:string) => Promise<{subjectCN:string;validFrom:string;validTo:string;cnpj:string|null}>;
      listFiscalDocuments: () => Promise<FiscalDocument[]>;
      emitNfce: (saleId:string) => Promise<FiscalDocument>;
      retransmitNfce: (docId:string) => Promise<FiscalDocument>;
      cancelNfce: (docId:string, reason:string) => Promise<FiscalDocument>;
      printDanfe: (docId:string) => Promise<{success:boolean}>;
      getPaymentIntegrations: () => Promise<PaymentIntegrations>;
      savePaymentIntegrations: (input: Partial<PaymentIntegrations> & {pix_token?:string;tef_token?:string}) => Promise<{success:boolean}>;
      createDynamicPix: (amount:number, description:string, customerId?:string) => Promise<{configured:boolean;mode:"static"|"dynamic";provider:string;chargeId?:string;payload?:string;svg?:string;pixKey?:string;status?:string;expiresAt?:string|null}>;
      checkDynamicPixStatus: (chargeId:string) => Promise<{status:"pending"|"approved"|"cancelled"|"expired";rawStatus:string}>;
      createPointOrder: (amount:number, method:"Débito"|"Crédito", installments:number, externalReference:string) => Promise<{orderId:string;status:string}>;
      checkPointOrder: (orderId:string) => Promise<{status:"pending"|"approved"|"cancelled";rawStatus:string;nsu?:string|null}>;
      currentCash: () => Promise<CashSession | null>;
      listCashSessions: () => Promise<CashSession[]>;
      openCash: (amount:number) => Promise<CashSession>;
      closeCash: (amount:number) => Promise<{success:boolean;expected_amount:number;closing_amount:number;difference:number}>;
      cashSummary: () => Promise<any>;
      listCashMovements: () => Promise<Array<{id:string;movement_type:string;amount:number;reason:string;operator_id?:string|null;operator_name?:string|null;created_at:string}>>;
      cashMovement: (type:string,amount:number,reason:string) => Promise<{success:boolean}>;
      listAuditLogs: (limit?:number) => Promise<AuditLogEntry[]>;
      getSyncContext: () => Promise<{company_id:string|null;branch_id:string|null;terminal_id:string|null;installation_id:string|null;updated_at:string}>;
      setSyncContext: (context:{companyId:string;branchId:string;terminalId:string;installationId:string}) => Promise<{success:boolean}>;
      getSyncOutboxStats: () => Promise<{pending:number|null;synced:number|null}>;
      runCloudSyncNow: () => Promise<{accepted:number;failed:number;downloaded:number;hasMore?:boolean;skipped?:string}>;
      listRemoteSyncInbox: () => Promise<Array<{server_event_id:string;entity_type:string;entity_id:string;operation:"upsert"|"delete";payload_json:string;client_event_id:string;client_created_at:string;server_received_at:string;received_at:string}>>;
      getSyncInboxStats: () => Promise<{received:number}>;
      reconcileRemoteSyncInbox: () => Promise<{compared:number;results:Array<{server_event_id:string;entity_type:string;entity_id:string;outcome:"aligned"|"remote_only"|"divergent"|"delete_review"|"absent"|"unsupported";compared_at:string;history_count:number;local_snapshot_json:string|null;remote_snapshot_json:string;decision:"keep_local"|"accept_remote"|"manual_merge"|null}>}>;
      decideRemoteSyncConflict: (input:{serverEventId:string;decision:"keep_local"|"accept_remote"|"manual_merge";manualSnapshot?:Record<string,unknown>}) => Promise<{success:boolean;decision:string;appliedSnapshot:Record<string,unknown>|null}>;
      getSyncContext: () => Promise<{company_id:string|null;branch_id:string|null;terminal_id:string|null;installation_id:string|null;updated_at:string}>;
      setSyncContext: (context:{companyId:string;branchId:string;terminalId:string;installationId:string}) => Promise<{success:boolean}>;
      getSyncOutboxStats: () => Promise<{pending:number|null;synced:number|null}>;
      backupDatabase: () => Promise<{canceled:boolean;filePath?:string}>;
      restoreDatabase: () => Promise<{canceled:boolean;safetyCopy?:string}>;
    }
  }
}
export {};
