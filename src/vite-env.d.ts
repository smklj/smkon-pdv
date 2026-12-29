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
  AuditLogEntry,
  CloudStatus,
  CloudTenant,
  SyncOutboxItem,
  BusinessSegment,
  UniversalFeatureFlags,
  CustomerReceivable,
  QuoteRecord,
  PosTableRecord,
  ServiceOrderRecord,
  DreReport,
  LicenseState
} from "./types";

declare global {
  interface Window {
    smkon: {
      authStatus: () => Promise<{setupRequired:boolean}>;
      authCurrent: () => Promise<{id:string;name:string;role:"admin"|"manager"|"operator";unit_id?:string|null}|null>;
      setupAdmin: (name:string,pin:string) => Promise<{id:string;name:string;role:"admin"|"manager"|"operator"}>;
      login: (pin:string) => Promise<{id:string;name:string;role:"admin"|"manager"|"operator";unit_id?:string|null}>;
      logout: () => Promise<{success:boolean}>;
      listOperators: () => Promise<Array<{id:string;name:string;role:"admin"|"manager"|"operator";active:number;unit_id?:string|null;created_at:string}>>;
      createOperator: (name:string,pin:string,role:"admin"|"manager"|"operator",unitId?:string|null) => Promise<unknown>;
      setOperatorActive: (id:string,active:boolean) => Promise<{success:boolean;active:boolean}>;
      changeOperatorPin: (id:string,pin:string) => Promise<{success:boolean}>;
      listProducts: () => Promise<Product[]>;
      listAllProducts: () => Promise<Product[]>;
      searchProductsFast: (query: string, category?: string, limit?: number, offset?: number) => Promise<Product[]>;
      setProductActive: (id:string, active:boolean) => Promise<{success:boolean;active:boolean}>;
      saveProduct: (product: Partial<Product>) => Promise<Product>;
      listCustomers: () => Promise<Customer[]>;
      saveCustomer: (person: {id?:string;name:string;document?:string;phone?:string;email?:string;credit_limit?:number}) => Promise<Customer>;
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
      createSale: (sale: {items: Array<{productId:string;quantity:number;unitPrice:number;discountAmount?:number}>;paymentMethod?:string;payments?:Array<{method:string;amount:number;cardBrand?:string;installments?:number;nsu?:string;externalId?:string;provider?:string}>;customerId?:string;discountAmount?:number;cashReceived?:number;notes?:string;total:number;supervisorPin?:string;idempotencyKey?:string}) => Promise<{id:string;number:number;total:number;changeAmount?:number}>;
      cancelSale: (saleId:string, reason:string, supervisorPin?:string) => Promise<{success:boolean;saleNumber:number}>;
      listSaleItems: (saleId:string) => Promise<SaleItem[]>;
      getSaleDetails: (saleId:string) => Promise<{sale:Sale;items:SaleItem[];payments:SalePayment[]}>;
      listHeldSales: () => Promise<HeldSale[]>;
      saveHeldSale: (input:{label:string;customerId?:string;items:Array<{productId:string;quantity:number;discountAmount?:number}>;discountAmount?:number;notes?:string}) => Promise<HeldSale>;
      deleteHeldSale: (id:string) => Promise<{success:boolean}>;
      printReceipt: (saleId:string, paperWidth?: 58 | 80) => Promise<{success:boolean;usedSystemDialog?:boolean;fallback?:boolean;rawEscPos?:boolean}>;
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
      printDanfe: (docId:string) => Promise<{success:boolean;rawEscPos?:boolean}>;
      checkSefazStatus: () => Promise<{cStat:string;xMotivo:string;online:boolean}>;
      inutilizeNfce: (input: { serie: number; startNumber: number; endNumber: number; reason: string }) => Promise<{cStat:string;xMotivo:string;nProt:string|null}>;
      exportFiscalXmls: (monthYm?: string) => Promise<{canceled:boolean;filePath?:string;count:number;month?:string}>;
      getPaymentIntegrations: () => Promise<PaymentIntegrations>;
      savePaymentIntegrations: (input: Partial<PaymentIntegrations> & {pix_token?:string;tef_token?:string}) => Promise<{success:boolean}>;
      createDynamicPix: (amount:number, description:string, customerId?:string) => Promise<{configured:boolean;mode:"static"|"dynamic";provider:string;chargeId?:string;payload?:string;svg?:string;pixKey?:string;status?:string;expiresAt?:string|null}>;
      checkDynamicPixStatus: (chargeId:string) => Promise<{status:"pending"|"approved"|"cancelled"|"expired";rawStatus:string}>;
      createPointOrder: (amount:number, method:"Débito"|"Crédito", installments:number, externalReference:string) => Promise<{orderId:string;status:string}>;
      checkPointOrder: (orderId:string) => Promise<{status:"pending"|"approved"|"cancelled";rawStatus:string;nsu?:string|null}>;
      cancelPointOrder: (orderId:string) => Promise<{success:boolean}>;
      currentCash: () => Promise<CashSession | null>;
      listCashSessions: () => Promise<CashSession[]>;
      openCash: (amount:number) => Promise<CashSession>;
      closeCash: (amount:number) => Promise<{success:boolean;expected_amount:number;closing_amount:number;difference:number}>;
      cashSummary: () => Promise<any>;
      listCashMovements: () => Promise<Array<{id:string;movement_type:string;amount:number;reason:string;operator_id?:string|null;operator_name?:string|null;created_at:string}>>;
      cashMovement: (type:string,amount:number,reason:string) => Promise<{success:boolean}>;
      listAuditLogs: (limit?:number) => Promise<AuditLogEntry[]>;
      getCloudStatus: () => Promise<CloudStatus>;
      configureCloud: (supabaseUrl:string, supabaseAnonKey?:string) => Promise<CloudStatus>;
      cloudSignIn: (email:string, password:string) => Promise<CloudStatus>;
      cloudSignUp: (email:string, password:string) => Promise<{status:CloudStatus;confirmationRequired:boolean}>;
      cloudSignOut: () => Promise<CloudStatus>;
      listCloudTenants: () => Promise<CloudTenant[]>;
      createCloudCompany: (input:{legalName:string;tradeName:string;taxDocument?:string;branchName?:string}) => Promise<unknown>;
      bindCloudTerminal: (input:{companyId:string;companyName:string;branchId:string;branchName:string;terminalCode:string;displayName:string;enableSync?:boolean}) => Promise<CloudStatus>;
      toggleCloudSync: (enabled:boolean) => Promise<CloudStatus>;
      syncCloudNow: () => Promise<{synced:number;skipped?:boolean;error?:string}>;
      listCloudOutbox: (limit?:number) => Promise<SyncOutboxItem[]>;
      retryFailedOutbox: () => Promise<{requeued:number}>;
      backupDatabase: () => Promise<{canceled:boolean;filePath?:string}>;
      restoreDatabase: () => Promise<{canceled:boolean;safetyCopy?:string}>;
      labelsListTemplates: () => Promise<any[]>;
      labelsSaveTemplate: (input: any) => Promise<any>;
      labelsDuplicateTemplate: (id: string) => Promise<any>;
      labelsDeleteTemplate: (id: string) => Promise<{success:boolean}>;
      labelsGetTemplateVersions: (templateId: string) => Promise<any[]>;
      labelsImportTemplate: (rawJson: string) => Promise<any>;
      labelsListPaperProfiles: () => Promise<any[]>;
      labelsSavePaperProfile: (input: any) => Promise<any>;
      labelsDeletePaperProfile: (id: string) => Promise<{success:boolean}>;
      labelsListPrinterProfiles: () => Promise<any[]>;
      labelsSavePrinterProfile: (input: any) => Promise<any>;
      labelsListCalibrations: () => Promise<any[]>;
      labelsSaveCalibration: (input: any) => Promise<any>;
      labelsGetAutomationRules: () => Promise<any>;
      labelsSaveAutomationRules: (input: any) => Promise<any>;
      labelsListPendingItems: (filters?: any) => Promise<any[]>;
      labelsUpdatePendingItem: (id: string, patch: any) => Promise<any>;
      labelsListNotifications: (includeResolved?: boolean) => Promise<any[]>;
      labelsUpdateNotificationStatus: (id: string, status: string) => Promise<any>;
      labelsListPrintJobs: (limit?: number) => Promise<any[]>;
      labelsGetPrintJobItems: (jobId: string) => Promise<any[]>;
      labelsCreatePrintJob: (input: any) => Promise<any>;
      labelsUpdatePrintJobStatus: (jobId: string, status: string, errorMessage?: string | null) => Promise<any>;
      labelsPrintHtml: (payload: any) => Promise<{success:boolean;usedSystemDialog:boolean;error?:string}>;
      labelsExportPdf: (payload: any) => Promise<{canceled:boolean;filePath?:string}>;
      labelsPrintCalibrationTest: (params: any) => Promise<{success:boolean;usedSystemDialog:boolean;error?:string}>;
      labelsImportImage: () => Promise<{canceled:boolean;fileName?:string;dataUrl?:string}>;
      labelsExportTemplateFile: (payload: {fileName:string;content:string}) => Promise<{canceled:boolean;filePath?:string}>;
      labelsImportTemplateFile: () => Promise<{canceled:boolean;template?:any}>;
      getMyPermissions: () => Promise<any>;
      getOperatorPermissions: (operatorId: string) => Promise<any>;
      saveOperatorPermissions: (operatorId: string, input: any) => Promise<any>;
      getRuntimeSettings: () => Promise<any>;
      saveRuntimeSettings: (input: any) => Promise<any>;
      getCommercialIntelligence: (fromDate: string, toDate: string) => Promise<any>;
      getSmartDemandForecast: (daysWindow?: number) => Promise<any[]>;
      getAutopilotActions: () => Promise<any[]>;
      simulatePricing: (input: any) => Promise<any>;
      listReturns: () => Promise<any[]>;
      createReturn: (input: any) => Promise<any>;
      listPurchaseOrders: () => Promise<any[]>;
      getPurchaseOrderItems: (orderId: string) => Promise<any[]>;
      createPurchaseOrder: (input: any) => Promise<any>;
      receivePurchaseOrder: (orderId: string, items: any) => Promise<any>;
      getCustomerCrmDetails: (customerId: string) => Promise<any>;
      saveCustomerCrmProfile: (customerId: string, input: any) => Promise<any>;
      adjustLoyaltyPoints: (customerId: string, kind: string, points: number, reason: string) => Promise<any>;
      listCrmCampaigns: () => Promise<any[]>;
      createCrmCampaign: (input: any) => Promise<any>;
      listCommissionRules: () => Promise<any[]>;
      saveCommissionRule: (input: any) => Promise<any>;
      listCommissionEntries: () => Promise<any[]>;
      listTasks: () => Promise<any[]>;
      saveTask: (input: any) => Promise<any>;
      updateTaskStatus: (id: string, status: string, notes?: string) => Promise<any>;
      listInventoryCounts: () => Promise<any[]>;
      createInventoryCount: (input: any) => Promise<any>;
      getInventoryCountItems: (countId: string) => Promise<any[]>;
      upsertInventoryCountItem: (countId: string, productId: string, countedQty: number) => Promise<any[]>;
      applyInventoryCount: (countId: string) => Promise<any>;
      listUnits: () => Promise<any[]>;
      saveUnit: (input: any) => Promise<any>;
      listStockTransfers: () => Promise<any[]>;
      createStockTransfer: (input: any) => Promise<any>;
      listProductMedia: (productId?: string) => Promise<any[]>;
      saveProductMedia: (productId: string, dataUrl: string, isPrimary?: boolean) => Promise<any>;
      getAuditAnalytics: () => Promise<any>;
      resolveApprovalRequest: (id: string, decision: string) => Promise<any>;
      askSmartAssistant: (question: string) => Promise<{answer:string;restricted?:boolean;suggestedAction?:{label:string;page:string}}>;
      getBusinessProfile: () => Promise<UniversalFeatureFlags>;
      saveBusinessProfile: (input: Partial<UniversalFeatureFlags>) => Promise<UniversalFeatureFlags>;
      applySegmentPreset: (segment: BusinessSegment) => Promise<UniversalFeatureFlags>;
      getKitComponents: (kitProductId: string) => Promise<Array<{id:string;component_product_id:string;component_name:string;component_sku:string;component_stock:number;quantity:number}>>;
      saveKitComponents: (kitProductId: string, items: Array<{componentProductId:string;quantity:number}>) => Promise<any[]>;
      listExpiringProducts: (withinDays?: number) => Promise<Array<{id:string;name:string;sku:string;category:string;stock:number;lot_number:string|null;expiration_date:string;price:number}>>;
      listReceivables: (status?: string) => Promise<CustomerReceivable[]>;
      createReceivable: (input: {customerId:string;description:string;dueDate:string;totalAmount:number}) => Promise<CustomerReceivable>;
      receiveReceivablePayment: (input: {receivableId:string;amount:number;method:string;paymentDate?:string;notes?:string}) => Promise<{paidAmount:number;balance:number;status:string}>;
      listReceivablePayments: (receivableId: string) => Promise<Array<{id:string;amount:number;method:string;payment_date:string;notes:string|null;operator_name:string|null;created_at:string}>>;
      listQuotes: () => Promise<QuoteRecord[]>;
      saveQuote: (input: any) => Promise<QuoteRecord>;
      updateQuoteStatus: (id: string, status: string, convertedSaleId?: string) => Promise<QuoteRecord>;
      listTables: () => Promise<PosTableRecord[]>;
      saveTable: (input: {number:number;label:string;capacity?:number}) => Promise<PosTableRecord[]>;
      openTable: (tableId: string, customerName?: string, waiterName?: string) => Promise<PosTableRecord[]>;
      addTableItem: (input: {tableId:string;productId:string;quantity:number;notes?:string}) => Promise<PosTableRecord[]>;
      updateTableItemStatus: (itemId: string, kitchenStatus: string) => Promise<PosTableRecord[]>;
      removeTableItem: (itemId: string) => Promise<PosTableRecord[]>;
      setTableStatus: (tableId: string, status: string) => Promise<PosTableRecord[]>;
      listServiceOrders: (status?: string) => Promise<ServiceOrderRecord[]>;
      saveServiceOrder: (input: any) => Promise<ServiceOrderRecord>;
      listExpenses: (fromDate?: string, toDate?: string) => Promise<Array<{id:string;category:string;description:string;amount:number;expense_date:string;payment_method:string;operator_name:string|null}>>;
      saveExpense: (input: {category:string;description:string;amount:number;expenseDate:string;paymentMethod?:string}) => Promise<any>;
      deleteExpense: (id: string) => Promise<{success:boolean}>;
      listCardFeeRates: () => Promise<Array<{id:string;method:string;fee_percent:number}>>;
      saveCardFeeRates: (rates: Array<{method:string;fee_percent:number}>) => Promise<Array<{id:string;method:string;fee_percent:number}>>;
      getDreReport: (fromDate: string, toDate: string) => Promise<DreReport>;
      importProductsCsvFile: () => Promise<{canceled:boolean;imported?:number;updated?:number}>;
      importNfeXmlFile: (defaultMarkupPct?: number) => Promise<{canceled:boolean;purchaseNumber?:number;nfeNumber?:string;supplierName?:string;total?:number;itemsCount?:number;createdProducts?:number;updatedProducts?:number}>;
      openCustomerDisplay: (payload: any) => Promise<{open:boolean}>;
      updateCustomerDisplay: (payload: any) => Promise<{open:boolean}>;
      closeCustomerDisplay: () => Promise<{open:boolean}>;
      readDiagnostics: () => Promise<{version:string;platform:string;databasePath:string;logs:string}>;
      exportDiagnostics: () => Promise<{canceled:boolean;filePath?:string}>;
      openExternal: (url: string) => Promise<{success:boolean}>;
      readScaleWeight: (comPort: string, baudRate?: number) => Promise<{weightKg:number;raw:string}>;
      getLicenseStatus: () => Promise<LicenseState>;
      saveLicenseToken: (rawJson: string) => Promise<LicenseState>;
      checkLicenseOnline: () => Promise<{activated:boolean;message?:string;license?:LicenseState}>;
    }
  }
}
export {};
