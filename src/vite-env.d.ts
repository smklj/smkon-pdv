/// <reference types="vite/client" />
import type { Product, Sale, CashSession } from "./types";
declare global {
  interface Window {
    smkon: {
      authStatus: () => Promise<{setupRequired:boolean}>;
      authCurrent: () => Promise<{id:string;name:string;role:"admin"|"operator"}|null>;
      setupAdmin: (name:string,pin:string) => Promise<{id:string;name:string;role:"admin"|"operator"}>;
      login: (pin:string) => Promise<{id:string;name:string;role:"admin"|"operator"}>;
      logout: () => Promise<{success:boolean}>;
      listOperators: () => Promise<Array<{id:string;name:string;role:"admin"|"operator";active:number;created_at:string}>>;
      createOperator: (name:string,pin:string,role:"admin"|"operator") => Promise<unknown>;
      setOperatorActive: (id:string,active:boolean) => Promise<{success:boolean;active:boolean}>;
      changeOperatorPin: (id:string,pin:string) => Promise<{success:boolean}>;
      listProducts: () => Promise<Product[]>;
      listAllProducts: () => Promise<Product[]>;
      setProductActive: (id:string, active:boolean) => Promise<{success:boolean;active:boolean}>;
      saveProduct: (product: Partial<Product>) => Promise<Product>;
      listCustomers: () => Promise<Array<{id:string;name:string;document:string|null;phone:string|null;email:string|null}>>;
      saveCustomer: (person: {name:string;document?:string;phone?:string;email?:string}) => Promise<unknown>;
      listSuppliers: () => Promise<Array<{id:string;name:string;document:string|null;phone:string|null;email:string|null}>>;
      saveSupplier: (person: {name:string;document?:string;phone?:string;email?:string}) => Promise<unknown>;
      inventoryInsights: (asOfDate:string) => Promise<{asOfDate:string;products:Array<{id:string;name:string;sku:string;category:string;stock:number;current_cost:number;sale_price:number;sold_30:number;last_sale_date:string|null;avg_daily:number;days_cover:number|null;suggested_purchase:number;last_purchase_date:string|null;last_supplier:string|null;last_supplier_cost:number|null;min_supplier_cost:number|null;max_supplier_cost:number|null}>}>;
      listStockMovements: () => Promise<Array<{id:string;product_id:string;product_name:string;sku:string;movement_type:string;quantity:number;reason:string;created_at:string}>>;
      listPurchases: () => Promise<Array<{id:string;number:number;supplier_id:string;supplier_name:string;total:number;status:string;operator_name:string|null;created_at:string}>>;
      createPurchase: (input:{supplierId:string;dueDate?:string;installments?:Array<{dueDate:string;amount:number}>;items:Array<{productId:string;quantity:number;unitCost:number}>}) => Promise<{id:string;number:number;total:number}>;
      listPayables: () => Promise<Array<{id:string;payable_id:string;purchase_id:string;purchase_number:number;supplier_name:string;installment_number:number;due_date:string;total_amount:number;paid_amount:number;balance:number;status:string;created_at:string}>>;
      listPayablePayments: (installmentId:string) => Promise<Array<{id:string;amount:number;method:string;payment_date:string;operator_name:string|null;created_at:string}>>;
      registerPayablePayment: (input:{installmentId:string;amount:number;method:string;paymentDate:string}) => Promise<{paidAmount:number;balance:number;status:string}>;
      financialOverview: (fromDate:string,toDate:string) => Promise<{fromDate:string;toDate:string;totalIncome:number;totalExpenses:number;net:number;outstanding:number;rows:Array<{day:string;income:number;expenses:number;balance:number}>}>;
      managementReport: (fromDate:string,toDate:string) => Promise<{fromDate:string;toDate:string;salesCount:number;revenue:number;averageTicket:number;unitsSold:number;historicalCost:number;historicalProfit:number;historicalMargin:number;revenueWithHistoricalCost:number;unitsWithHistoricalCost:number;unitsWithoutHistoricalCost:number;topProducts:Array<{product_id:string;name:string;sku:string;quantity:number;revenue:number;historical_cost:number;historical_profit:number;historical_margin:number|null;units_with_cost:number;units_without_cost:number}>;daily:Array<{day:string;sales_count:number;revenue:number}>;methods:Array<{method:string;total:number}>;lowStock:Array<{id:string;name:string;sku:string;stock:number;cost:number;price:number}>}>;
      listPurchaseItems: (purchaseId:string) => Promise<Array<{id:string;purchase_id:string;product_id:string;product_name:string;quantity:number;unit_cost:number;line_total:number}>>;
      adjustStock: (productId:string,movementType:string,quantity:number,reason:string) => Promise<{success:boolean;stock:number}>;
      listSales: () => Promise<Sale[]>;
      paymentTotals: () => Promise<Array<{method:string;total:number}>>;
      createSale: (sale: {items: Array<{productId:string;quantity:number;unitPrice:number}>;paymentMethod?:string;payments?:Array<{method:string;amount:number}>;total:number}) => Promise<{id:string;number:number;total:number}>;
      cancelSale: (saleId:string, reason:string) => Promise<{success:boolean;saleNumber:number}>;
      listSaleItems: (saleId:string) => Promise<unknown[]>;
      printReceipt: (saleId:string) => Promise<{success:boolean}>;
      getPrinterSettings: () => Promise<{printerName:string;paperWidth:58|80;directPrint:boolean}>;
      savePrinterSettings: (settings:{printerName:string;paperWidth:58|80;directPrint:boolean}) => Promise<{printerName:string;paperWidth:58|80;directPrint:boolean}>;
      listPrinters: () => Promise<Array<{name:string;displayName:string;isDefault:boolean;status:number}>>;
      currentCash: () => Promise<CashSession | null>;
      openCash: (amount:number) => Promise<CashSession>;
      closeCash: (amount:number) => Promise<{success:boolean;expected_amount:number;closing_amount:number;difference:number}>;
      cashSummary: () => Promise<any>;
      listCashMovements: () => Promise<Array<{id:string;movement_type:string;amount:number;reason:string;operator_id?:string|null;operator_name?:string|null;created_at:string}>>;
      cashMovement: (type:string,amount:number,reason:string) => Promise<{success:boolean}>;
      backupDatabase: () => Promise<{canceled:boolean;filePath?:string}>;
      restoreDatabase: () => Promise<{canceled:boolean;safetyCopy?:string}>;
    }
  }
}
export {};
