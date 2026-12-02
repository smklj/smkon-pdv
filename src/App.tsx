import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Activity, AlertTriangle, RefreshCw, Barcode, Boxes, ChartNoAxesCombined, CircleDollarSign, ClipboardList, CreditCard, LayoutDashboard, Package, Plus, Search, Settings, ShoppingCart, Store, Wallet, X, Check, LogOut, Clock, CheckCircle2 } from "lucide-react";
import type { Product, Sale, CashSession } from "./types";
import JsBarcode from "jsbarcode";

type CartItem = { product: Product; quantity: number };
function BarcodeGraphic({value}:{value:string}) {
  const svgRef=useRef<SVGSVGElement|null>(null);
  const [invalid,setInvalid]=useState(false);
  useEffect(()=>{
    if(!svgRef.current||!value.trim()){setInvalid(true);return;}
    try {
      JsBarcode(svgRef.current,value.trim(),{format:"CODE128",lineColor:"#111",background:"#fff",width:1.45,height:38,displayValue:true,font:"Arial",fontSize:10,textMargin:3,margin:2});
      setInvalid(false);
    } catch { setInvalid(true); }
  },[value]);
  return invalid?<small className="barcode-fallback">Código não compatível com CODE128: {value}</small>:<svg ref={svgRef} className="label-barcode" aria-label={`Código de barras ${value}`}/>;
}
const money = (v:number) => v.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const dateTime = (v:string) => new Date(v.replace(" ","T")+"Z").toLocaleString("pt-BR");
function buildInstallmentPlan(total:number,count:number,firstDueDate:string) {
  if(!Number.isInteger(count)||count<1||count>36||!/^\d{4}-\d{2}-\d{2}$/.test(firstDueDate))return [];
  const cents=Math.round(total*100),base=Math.floor(cents/count),remainder=cents-base*count;
  const [year,month,day]=firstDueDate.split("-").map(Number);
  return Array.from({length:count},(_,index)=>{
    const first=new Date(year,month-1+index,1);
    const lastDay=new Date(first.getFullYear(),first.getMonth()+1,0).getDate();
    const due=new Date(first.getFullYear(),first.getMonth(),Math.min(day,lastDay));
    const dueDate=`${due.getFullYear()}-${String(due.getMonth()+1).padStart(2,"0")}-${String(due.getDate()).padStart(2,"0")}`;
    return {number:index+1,dueDate,amount:(base+(index<remainder?1:0))/100};
  });
}

export default function App() {
  const [page,setPage] = useState("Visão geral");
  const [authReady,setAuthReady] = useState(false);
  const [setupRequired,setSetupRequired] = useState(false);
  const [authUser,setAuthUser] = useState<{id:string;name:string;role:"admin"|"operator"}|null>(null);
  const [authPin,setAuthPin] = useState("");
  const [setupName,setSetupName] = useState("");
  const [setupPin,setSetupPin] = useState("");
  const [setupPinConfirm,setSetupPinConfirm] = useState("");
  const [authError,setAuthError] = useState("");
  const [operators,setOperators] = useState<Array<{id:string;name:string;role:"admin"|"operator";active:number;created_at:string}>>([]);
  const [showOperatorForm,setShowOperatorForm] = useState(false);
  const [operatorForm,setOperatorForm] = useState({name:"",pin:"",role:"operator" as "admin"|"operator"});
  const [pinResetTarget,setPinResetTarget] = useState<{id:string;name:string}|null>(null);
  const [newOperatorPin,setNewOperatorPin] = useState("");
  const [products,setProducts] = useState<Product[]>([]);
  const [allProducts,setAllProducts] = useState<Product[]>([]);
  const [editingProductId,setEditingProductId] = useState<string|null>(null);
  const [sales,setSales] = useState<Sale[]>([]);
  const [paymentTotals,setPaymentTotals] = useState<Array<{method:string;total:number}>>([]);
  const [customers,setCustomers] = useState<Array<{id:string;name:string;document:string|null;phone:string|null;email:string|null}>>([]);
  const [suppliers,setSuppliers] = useState<Array<{id:string;name:string;document:string|null;phone:string|null;email:string|null}>>([]);
  const [movements,setMovements] = useState<Array<{id:string;product_id:string;product_name:string;sku:string;movement_type:string;quantity:number;reason:string;created_at:string}>>([]);
  const [inventoryInsights,setInventoryInsights] = useState<Awaited<ReturnType<typeof window.smkon.inventoryInsights>>|null>(null);
  const [purchases,setPurchases] = useState<Array<{id:string;number:number;supplier_id:string;supplier_name:string;total:number;status:string;operator_name:string|null;created_at:string}>>([]);
  const [payables,setPayables] = useState<Array<{id:string;payable_id:string;purchase_id:string;purchase_number:number;supplier_name:string;installment_number:number;due_date:string;total_amount:number;paid_amount:number;balance:number;status:string;created_at:string}>>([]);
  const [paymentTarget,setPaymentTarget] = useState<{id:string;purchase_number:number;supplier_name:string;installment_number:number;balance:number}|null>(null);
  const [paymentForm,setPaymentForm] = useState({amount:"",method:"PIX",paymentDate:""});
  const [paymentError,setPaymentError] = useState("");
  const [paymentBusy,setPaymentBusy] = useState(false);
  const [financialReport,setFinancialReport] = useState<{fromDate:string;toDate:string;totalIncome:number;totalExpenses:number;net:number;outstanding:number;rows:Array<{day:string;income:number;expenses:number;balance:number}>}|null>(null);
  const [managementReport,setManagementReport] = useState<Awaited<ReturnType<typeof window.smkon.managementReport>>|null>(null);
  const [reportFrom,setReportFrom] = useState(()=>{const d=new Date();d.setDate(d.getDate()-29);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;});
  const [reportTo,setReportTo] = useState(()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;});
  const [cashSummary,setCashSummary] = useState<any>(null);
  const [cashMovements,setCashMovements] = useState<Array<{id:string;movement_type:string;amount:number;reason:string;operator_id?:string|null;operator_name?:string|null;created_at:string}>>([]);
  const [cash,setCash] = useState<CashSession|null>(null);
  const [cart,setCart] = useState<CartItem[]>([]);
  const [search,setSearch] = useState("");
  const [notice,setNotice] = useState("");
  const [showProduct,setShowProduct] = useState(false);
  const [labelProduct,setLabelProduct] = useState<Product|null>(null);
  const [labelCopies,setLabelCopies] = useState("1");
  const [printerSettings,setPrinterSettings] = useState({printerName:"",paperWidth:80 as 58|80,directPrint:false});
  const [availablePrinters,setAvailablePrinters] = useState<Array<{name:string;displayName:string;isDefault:boolean;status:number}>>([]);
  const [printerBusy,setPrinterBusy] = useState(false);
  const [showCash,setShowCash] = useState(false);
  const [showSupplierForm,setShowSupplierForm] = useState(false);
  const [supplierForm,setSupplierForm] = useState({name:"",document:"",phone:"",email:""});
  const [showPurchaseForm,setShowPurchaseForm] = useState(false);
  const [purchaseSupplierId,setPurchaseSupplierId] = useState("");
  const [purchaseDueDate,setPurchaseDueDate] = useState(()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;});
  const [purchaseInstallmentCount,setPurchaseInstallmentCount] = useState("1");
  const [purchaseItems,setPurchaseItems] = useState<Array<{productId:string;quantity:string;unitCost:string}>>([]);
  const [purchaseBusy,setPurchaseBusy] = useState(false);
  const [supplierError,setSupplierError] = useState("");
  const [purchaseError,setPurchaseError] = useState("");
  const [cashAmount,setCashAmount] = useState("0");
  const emptyProductForm = {name:"",sku:"",barcode:"",category:"Geral",size:"",color:"",price:"",cost:"",stock:""};
  const [productForm,setProductForm] = useState(emptyProductForm);
  const [payment,setPayment] = useState("PIX");
  const [splitEnabled,setSplitEnabled] = useState(false);
  const [secondPayment,setSecondPayment] = useState("Dinheiro");
  const [firstAmount,setFirstAmount] = useState("");
  const [busy,setBusy] = useState(false);

  async function refresh() {
    if(!authUser)return;
    const admin=authUser.role==="admin";
    const [p,ap,s,c,cu,su,mv,cs,cm,pt,pu,pa] = await Promise.all([
      window.smkon.listProducts(),
      admin?window.smkon.listAllProducts():window.smkon.listProducts(),
      window.smkon.listSales(),window.smkon.currentCash(),window.smkon.listCustomers(),window.smkon.listSuppliers(),
      window.smkon.listStockMovements(),window.smkon.cashSummary(),window.smkon.listCashMovements(),
      admin?window.smkon.paymentTotals():Promise.resolve([]),
      admin?window.smkon.listPurchases():Promise.resolve([]),
      admin?window.smkon.listPayables():Promise.resolve([])
    ]);
    setProducts(p); setAllProducts(ap); setSales(s); setCash(c); setCustomers(cu); setSuppliers(su); setMovements(mv); setCashSummary(cs); setCashMovements(cm); setPaymentTotals(pt); setPurchases(pu); setPayables(pa);
  }
  useEffect(()=>{
    Promise.all([window.smkon.authStatus(),window.smkon.authCurrent()]).then(([status,current])=>{
      setSetupRequired(status.setupRequired);
      if(current)setAuthUser(current);
      setAuthReady(true);
    }).catch(e=>{setAuthError(e.message||"Falha ao iniciar autenticação.");setAuthReady(true);});
  },[]);
  useEffect(()=>{ if(authUser) refresh().catch(e=>setNotice(e.message)); },[authUser]);
  useEffect(()=>{ if(authUser?.role==="admin" && page==="Operadores") window.smkon.listOperators().then(setOperators).catch(e=>setNotice(e.message)); },[authUser,page]);
  useEffect(()=>{ if(authUser?.role==="admin" && page==="Financeiro") loadFinancialReport(); },[authUser,page]);
  useEffect(()=>{ if(authUser?.role==="admin" && page==="Relatórios") loadManagementReport(); },[authUser,page]);
  useEffect(()=>{ if(authUser?.role==="admin" && page==="Estoque") loadInventoryInsights(); },[authUser,page]);
  useEffect(()=>{ if(authUser?.role==="admin" && page==="Configurações") loadPrinterConfiguration(); },[authUser,page]);
  useEffect(()=>{ if(!notice)return; const t=setTimeout(()=>setNotice(""),4000); return ()=>clearTimeout(t); },[notice]);

  async function loadPrinterConfiguration() {
    setPrinterBusy(true);
    try {
      const [settings,printers]=await Promise.all([window.smkon.getPrinterSettings(),window.smkon.listPrinters()]);
      setPrinterSettings(settings);setAvailablePrinters(printers);
    } catch(error) { setNotice(error instanceof Error?error.message:"Não foi possível carregar as impressoras."); }
    finally { setPrinterBusy(false); }
  }
  async function savePrinterConfiguration() {
    setPrinterBusy(true);
    try {
      const saved=await window.smkon.savePrinterSettings(printerSettings);
      setPrinterSettings(saved);setNotice("Configuração da impressora salva neste computador.");
    } catch(error) { setNotice(error instanceof Error?error.message:"Não foi possível salvar a configuração."); }
    finally { setPrinterBusy(false); }
  }
  async function submitLogin(e:FormEvent) {
    e.preventDefault();setAuthError("");
    try { const user=await window.smkon.login(authPin);setAuthUser(user);setAuthPin("");setPage("Visão geral"); }
    catch(error) { setAuthError(error instanceof Error?error.message:"Não foi possível entrar."); }
  }
  async function submitFirstAdmin(e:FormEvent) {
    e.preventDefault();setAuthError("");
    if(setupPin!==setupPinConfirm){setAuthError("Os PINs não coincidem.");return;}
    try { const user=await window.smkon.setupAdmin(setupName,setupPin);setAuthUser(user);setSetupRequired(false);setSetupPin("");setSetupPinConfirm(""); }
    catch(error) { setAuthError(error instanceof Error?error.message:"Não foi possível configurar o administrador."); }
  }
  async function logout() {
    await window.smkon.logout();setAuthUser(null);setPage("Visão geral");setCart([]);setAuthPin("");
  }
  function addOperator() {
    setOperatorForm({name:"",pin:"",role:"operator"});
    setShowOperatorForm(true);
  }
  async function saveOperator(e:FormEvent) {
    e.preventDefault();
    try {
      await window.smkon.createOperator(operatorForm.name,operatorForm.pin,operatorForm.role);
      setShowOperatorForm(false);setOperatorForm({name:"",pin:"",role:"operator"});
      setOperators(await window.smkon.listOperators());setNotice("Usuário criado. Entregue o PIN diretamente ao operador.");
    } catch(error) { setNotice(error instanceof Error?error.message:"Não foi possível criar o usuário."); }
  }
  async function toggleOperator(operator:{id:string;name:string;active:number}) {
    const active=operator.active!==1;
    if(!active && !window.confirm(`Inativar ${operator.name}?`))return;
    try { await window.smkon.setOperatorActive(operator.id,active);setOperators(await window.smkon.listOperators());setNotice(active?"Operador reativado.":"Operador inativado."); }
    catch(error) { setNotice(error instanceof Error?error.message:"Falha ao alterar operador."); }
  }
  function resetOperatorPin(operator:{id:string;name:string}) {
    setPinResetTarget(operator);setNewOperatorPin("");
  }
  async function saveResetPin(e:FormEvent) {
    e.preventDefault();
    if(!pinResetTarget)return;
    try {
      await window.smkon.changeOperatorPin(pinResetTarget.id,newOperatorPin);
      setPinResetTarget(null);setNewOperatorPin("");setNotice("PIN alterado com sucesso.");
    } catch(error) { setNotice(error instanceof Error?error.message:"Falha ao alterar PIN."); }
  }

  const todayKey = new Date().toLocaleDateString("pt-BR");
  const totalToday = sales
    .filter(s => s.status === "completed" && new Date(s.created_at.replace(" ","T")+"Z").toLocaleDateString("pt-BR") === todayKey)
    .reduce((sum,s)=>sum+s.total,0);
  const filtered = products.filter(p => `${p.name} ${p.sku} ${p.barcode||""}`.toLowerCase().includes(search.toLowerCase()));
  const cartTotal = cart.reduce((sum,i)=>sum+i.product.price*i.quantity,0);
  const cartCount = cart.reduce((sum,i)=>sum+i.quantity,0);

  function addToCart(p:Product) {
    setCart(prev=>{ const found=prev.find(i=>i.product.id===p.id); return found ? prev.map(i=>i.product.id===p.id?{...i,quantity:i.quantity+1}:i) : [...prev,{product:p,quantity:1}]; });
  }
  function changeQty(id:string,delta:number) {
    setCart(prev=>prev.map(i=>i.product.id===id?{...i,quantity:i.quantity+delta}:i).filter(i=>i.quantity>0));
  }
  async function checkout() {
    if(!cash){setNotice("Abra o caixa antes de registrar vendas.");setShowCash(true);return;}
    if(!cart.length)return;
    setBusy(true);
    try {
      const payments = splitEnabled
        ? [{ method: payment, amount: Number(firstAmount) }, { method: secondPayment, amount: Math.round((cartTotal - Number(firstAmount)) * 100) / 100 }]
        : [{ method: payment, amount: cartTotal }];
      const result=await window.smkon.createSale({items:cart.map(i=>({productId:i.product.id,quantity:i.quantity,unitPrice:i.product.price})),payments,total:cartTotal});
      setNotice(`Venda #${result.number} registrada com sucesso.`);
      setCart([]); setSplitEnabled(false); setFirstAmount(""); await refresh();
      try { await window.smkon.printReceipt(result.id); } catch (printError) {
        setNotice(`Venda #${result.number} registrada. Impressão não concluída: ${printError instanceof Error?printError.message:"erro de impressão"}`);
      }
    } catch(e) { setNotice(e instanceof Error?e.message:"Não foi possível concluir a venda."); }
    finally {setBusy(false);}
  }
  async function saveProduct(e:FormEvent) {
    e.preventDefault();
    try {
      await window.smkon.saveProduct({id:editingProductId||undefined,name:productForm.name,sku:productForm.sku,barcode:productForm.barcode,category:productForm.category,size:productForm.size,color:productForm.color,price:Number(productForm.price),cost:Number(productForm.cost||0),stock:Number(productForm.stock||0)});
      setShowProduct(false);setEditingProductId(null);setProductForm(emptyProductForm);await refresh();setNotice("Produto salvo e operação auditada.");
    } catch(e) {setNotice(e instanceof Error?e.message:"Erro ao salvar produto.");}
  }
  function openProductEditor(product?:Product) {
    setEditingProductId(product?.id||null);
    setProductForm(product?{name:product.name,sku:product.sku,barcode:product.barcode||"",category:product.category||"Geral",size:product.size||"",color:product.color||"",price:String(product.price),cost:String(product.cost),stock:String(product.stock)}:emptyProductForm);
    setShowProduct(true);
  }
  async function toggleProduct(product:Product) {
    const next=product.active!==1;
    if(!next && !window.confirm(`Inativar "${product.name}"? O histórico de vendas será preservado.`))return;
    try{await window.smkon.setProductActive(product.id,next);await refresh();setNotice(next?"Produto reativado.":"Produto inativado; histórico preservado.");}
    catch(e){setNotice(e instanceof Error?e.message:"Não foi possível alterar o produto.");}
  }
  async function cancelSale(sale: Sale) {
    if (sale.status !== "completed") return;
    const reason = window.prompt(`Informe o motivo do cancelamento da venda #${sale.number}:`);
    if (reason === null) return;
    if (!reason.trim()) { setNotice("O motivo do cancelamento é obrigatório."); return; }
    try {
      const result = await window.smkon.cancelSale(sale.id, reason.trim());
      await refresh();
      setNotice(`Venda #${result.saleNumber} cancelada. Estoque restaurado e operação auditada.`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Não foi possível cancelar a venda.");
    }
  }
  async function addCustomer() {
    const name=window.prompt("Nome do cliente:");
    if(!name?.trim()) return;
    const document=window.prompt("CPF/CNPJ (opcional):")||"";
    const phone=window.prompt("Telefone (opcional):")||"";
    const email=window.prompt("E-mail (opcional):")||"";
    try { await window.smkon.saveCustomer({name,document,phone,email}); await refresh(); setNotice("Cliente cadastrado."); }
    catch(e) { setNotice(e instanceof Error?e.message:"Erro ao cadastrar cliente."); }
  }
  function addSupplier() {
    setSupplierForm({name:"",document:"",phone:"",email:""});
    setSupplierError("");
    setShowSupplierForm(true);
  }
  async function saveSupplierForm(e:FormEvent) {
    e.preventDefault();
    setSupplierError("");
    try {
      await window.smkon.saveSupplier({name:supplierForm.name.trim(),document:supplierForm.document.trim(),phone:supplierForm.phone.trim(),email:supplierForm.email.trim()});
      setShowSupplierForm(false);
      setSupplierForm({name:"",document:"",phone:"",email:""});
      await refresh();
      setNotice("Fornecedor cadastrado com sucesso.");
    } catch(error) {
      setSupplierError(error instanceof Error?error.message:"Não foi possível cadastrar o fornecedor.");
    }
  }
  function registerPurchase() {
    if(!suppliers.length){setNotice("Cadastre um fornecedor antes de registrar uma compra.");setPage("Fornecedores");return;}
    if(!products.length){setNotice("Cadastre produtos antes de registrar uma compra.");setPage("Produtos");return;}
    const today=new Date();
    const todayLocal=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;
    setPurchaseSupplierId(suppliers[0].id);
    setPurchaseDueDate(todayLocal);
    setPurchaseInstallmentCount("1");
    setPurchaseItems([{productId:products[0].id,quantity:"1",unitCost:String(products[0].cost||0)}]);
    setPurchaseError("");
    setShowPurchaseForm(true);
  }
  function addPurchaseItem() {
    const used=new Set(purchaseItems.map(item=>item.productId));
    const next=products.find(product=>!used.has(product.id))||products[0];
    setPurchaseItems(prev=>[...prev,{productId:next.id,quantity:"1",unitCost:String(next.cost||0)}]);
  }
  function updatePurchaseItem(index:number,field:"productId"|"quantity"|"unitCost",value:string) {
    setPurchaseItems(prev=>prev.map((item,i)=>{
      if(i!==index)return item;
      if(field==="productId"){
        const selected=products.find(product=>product.id===value);
        return {...item,productId:value,unitCost:String(selected?.cost||0)};
      }
      return {...item,[field]:value};
    }));
  }
  async function submitPurchase(e:FormEvent) {
    e.preventDefault();
    setPurchaseError("");
    const normalized=purchaseItems.map(item=>({productId:item.productId,quantity:Number(item.quantity),unitCost:Number(item.unitCost.replace(",","."))}));
    if(!purchaseSupplierId){setPurchaseError("Selecione um fornecedor.");return;}
    const count=Number(purchaseInstallmentCount);
    if(!purchaseDueDate){setPurchaseError("Informe o primeiro vencimento.");return;}
    if(!Number.isInteger(count)||count<1||count>36){setPurchaseError("Escolha entre 1 e 36 parcelas.");return;}
    if(!normalized.length || normalized.some(item=>!item.productId||!Number.isFinite(item.quantity)||item.quantity<=0||!Number.isFinite(item.unitCost)||item.unitCost<0)){
      setPurchaseError("Revise os produtos, as quantidades e os custos. A quantidade deve ser maior que zero.");return;
    }
    if(new Set(normalized.map(item=>item.productId)).size!==normalized.length){
      setPurchaseError("Cada produto deve aparecer apenas uma vez. Ajuste a quantidade na linha existente.");return;
    }
    const total=normalized.reduce((sum,item)=>sum+Math.round(item.quantity*item.unitCost*100)/100,0);
    if(total>0 && Math.round(total*100)<count){setPurchaseError("A quantidade de parcelas não pode superar o total em centavos.");return;}
    setPurchaseBusy(true);
    try {
      const plan=buildInstallmentPlan(total,count,purchaseDueDate).map(item=>({dueDate:item.dueDate,amount:item.amount}));
      const result=await window.smkon.createPurchase({supplierId:purchaseSupplierId,installments:plan,items:normalized});
      setShowPurchaseForm(false);setPurchaseItems([]);await refresh();
      setNotice(`Compra #${result.number} recebida. Total ${money(result.total)} · estoque atualizado.`);
    } catch(error) {
      setPurchaseError(error instanceof Error?error.message:"Não foi possível registrar a compra.");
    } finally {setPurchaseBusy(false);}
  }

  async function loadFinancialReport() {
    try { const report=await window.smkon.financialOverview(reportFrom,reportTo);setFinancialReport(report); }
    catch(error){setNotice(error instanceof Error?error.message:"Não foi possível gerar o relatório financeiro.");}
  }

  async function loadInventoryInsights() {
    try {
      const today=new Date();const date=`${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;
      setInventoryInsights(await window.smkon.inventoryInsights(date));
    } catch(error){setNotice(error instanceof Error?error.message:"Não foi possível analisar o estoque.");}
  }

  async function loadManagementReport() {
    try { const report=await window.smkon.managementReport(reportFrom,reportTo);setManagementReport(report); }
    catch(error){setNotice(error instanceof Error?error.message:"Não foi possível gerar os relatórios.");}
  }

  function exportManagementCsv() {
    if(!managementReport)return;
    const rows = [
      ["Relatório SMKON PDV", `${managementReport.fromDate} a ${managementReport.toDate}`],
      ["Indicador","Valor"],
      ["Faturamento",managementReport.revenue.toFixed(2)],
      ["Vendas",String(managementReport.salesCount)],
      ["Ticket médio",managementReport.averageTicket.toFixed(2)],
      ["Unidades vendidas",String(managementReport.unitsSold)],
      ["Custo histórico conhecido",managementReport.historicalCost.toFixed(2)],
      ["Lucro bruto calculado (somente itens com custo histórico)",managementReport.historicalProfit.toFixed(2)],
      ["Margem sobre faturamento com custo histórico (%)",managementReport.historicalMargin.toFixed(2)],
      ["Faturamento com custo histórico",managementReport.revenueWithHistoricalCost.toFixed(2)],
      ["Unidades com custo histórico",String(managementReport.unitsWithHistoricalCost)],
      ["Unidades sem custo histórico",String(managementReport.unitsWithoutHistoricalCost)],
      [],
      ["Produtos mais vendidos","SKU","Quantidade","Faturamento","Custo histórico","Lucro histórico","Margem histórica (%)"],
      ...managementReport.topProducts.map(item=>[item.name,item.sku,String(item.quantity),item.revenue.toFixed(2),item.historical_cost.toFixed(2),item.historical_profit.toFixed(2),item.historical_margin===null?"N/D":item.historical_margin.toFixed(2)]),
      [],
      ["Vendas por dia","Quantidade de vendas","Faturamento"],
      ...managementReport.daily.map(item=>[item.day,String(item.sales_count),item.revenue.toFixed(2)]),
      [],
      ["Estoque baixo","SKU","Saldo","Custo unitário"],
      ...managementReport.lowStock.map(item=>[item.name,item.sku,String(item.stock),item.cost.toFixed(2)])
    ];
    const csv = "\uFEFF" + rows.map(row=>row.map(value=>`"${String(value??"").replace(/"/g,'""')}"`).join(";")).join("\r\n");
    const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    const link=document.createElement("a");link.href=url;link.download=`SMKON-relatorio-${managementReport.fromDate}-${managementReport.toDate}.csv`;link.click();URL.revokeObjectURL(url);
  }

  function registerPayablePayment(payable:{id:string;purchase_number:number;supplier_name:string;installment_number:number;balance:number}) {
    const now=new Date();const todayLocal=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}-${String(now.getDate()).padStart(2,"0")}`;
    setPaymentTarget(payable);
    setPaymentForm({amount:payable.balance.toFixed(2),method:"PIX",paymentDate:todayLocal});
    setPaymentError("");
  }
  async function submitPayablePayment(e:FormEvent) {
    e.preventDefault();
    if(!paymentTarget)return;
    const amount=Number(paymentForm.amount.replace(",","."));
    if(!Number.isFinite(amount)||amount<=0){setPaymentError("Informe um valor maior que zero.");return;}
    setPaymentBusy(true);setPaymentError("");
    try{
      const result=await window.smkon.registerPayablePayment({installmentId:paymentTarget.id,amount,method:paymentForm.method,paymentDate:paymentForm.paymentDate});
      setPaymentTarget(null);await refresh();
      setNotice(result.balance===0?"Parcela quitada com sucesso.":`Pagamento registrado. Saldo da parcela: ${money(result.balance)}.`);
    }catch(error){setPaymentError(error instanceof Error?error.message:"Não foi possível registrar o pagamento.");}
    finally{setPaymentBusy(false);}
  }
  async function showPayablePayments(payableId:string) {
    try{
      const payments=await window.smkon.listPayablePayments(payableId);
      const detail=payments.map(p=>`${p.payment_date} · ${p.method} · ${money(p.amount)} · ${p.operator_name||"—"}`).join("\\n");
      window.alert(detail||"Nenhum pagamento registrado para esta conta.");
    }catch(error){setNotice(error instanceof Error?error.message:"Não foi possível consultar os pagamentos.");}
  }

  async function toggleCash() {
    try {
      if(cash) {
        const result=await window.smkon.closeCash(Number(cashAmount));
        setNotice(`Caixa fechado. Previsto ${money(result.expected_amount)} · diferença ${money(result.difference)}.`);
      } else {
        await window.smkon.openCash(Number(cashAmount));
        setNotice("Caixa aberto e vinculado ao operador.");
      }
      setShowCash(false);setCashAmount("0");await refresh();
    } catch(e) {setNotice(e instanceof Error?e.message:"Erro na operação de caixa.");}
  }

  const nav=[{name:"Visão geral",icon:LayoutDashboard},{name:"Frente de caixa",icon:ShoppingCart},{name:"Produtos",icon:Package},{name:"Estoque",icon:Boxes},{name:"Clientes",icon:Store},{name:"Fornecedores",icon:Package},{name:"Compras",icon:ClipboardList},{name:"Vendas",icon:ClipboardList},{name:"Financeiro",icon:Wallet},{name:"Relatórios",icon:ChartNoAxesCombined},{name:"Operadores",icon:Settings},{name:"Configurações",icon:Settings}];
  if(!authReady) return <div className="auth-screen"><div className="auth-card"><img className="auth-logo" src="/branding/logo_principal_transparente.png" alt="SMKON"/><h1>SMKON PDV</h1><p>Inicializando ambiente seguro...</p></div></div>;
  if(!authUser) return <div className="auth-screen"><form className="auth-card" onSubmit={setupRequired?submitFirstAdmin:submitLogin}><img className="auth-logo" src="/branding/logo_principal_transparente.png" alt="SMKON"/><h1>SMKON PDV</h1><p>{setupRequired?"Configure o administrador principal para proteger este terminal.":"Entre com seu PIN de operador para acessar o caixa."}</p>{setupRequired?<><label>Nome do administrador<input autoFocus required value={setupName} onChange={e=>setSetupName(e.target.value)} placeholder="Seu nome"/></label><label>PIN de acesso<input required inputMode="numeric" type="password" minLength={6} maxLength={12} value={setupPin} onChange={e=>setSetupPin(e.target.value.replace(/\D/g,""))} placeholder="6 a 12 números"/></label><label>Confirmar PIN<input required inputMode="numeric" type="password" minLength={6} maxLength={12} value={setupPinConfirm} onChange={e=>setSetupPinConfirm(e.target.value.replace(/\D/g,""))} placeholder="Repita o PIN"/></label><button className="primary" type="submit">Criar administrador</button></>:<><label>PIN de acesso<input autoFocus required inputMode="numeric" type="password" maxLength={12} value={authPin} onChange={e=>setAuthPin(e.target.value.replace(/\D/g,""))} placeholder="Digite seu PIN"/></label><button className="primary" type="submit">Entrar no sistema</button></>}{authError&&<div className="auth-error">{authError}</div>}<small>PIN protegido por hash criptográfico. Não compartilhe seu código.</small></form></div>;
  const visibleNav=nav.filter(item=>authUser.role==="admin" || ["Visão geral","Frente de caixa","Vendas","Financeiro"].includes(item.name));
  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><img className="brand-logo" src="/branding/simbolo_transparente.png" alt="SMKON"/><div><b>SMKON</b><span>PDV · RETAIL SYSTEM</span></div></div>
      <div className="store-chip"><Store size={16}/><div><b>Minha loja</b><span>Ambiente local</span></div><span className="online-dot"/></div>
      <div className="nav-label">MENU PRINCIPAL</div>
      <nav>{visibleNav.map(n=><button key={n.name} className={`nav-item ${page===n.name?"active":""}`} onClick={()=>setPage(n.name)}><n.icon size={18}/><span>{n.name}</span>{n.name==="Frente de caixa"&&cartCount>0&&<em>{cartCount}</em>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="version">SMKON PDV <span>v2.7.0</span></div><div className="user"><div className="avatar">{authUser.name.slice(0,2).toUpperCase()}</div><div><b>{authUser.name}</b><span>{authUser.role==="admin"?"Administrador":"Operador de caixa"}</span></div><button className="logout-btn" title="Sair" onClick={logout}><LogOut size={16}/></button></div></div>
    </aside>
    <main className="main">
      <header className="topbar"><div><span className="eyebrow">OPERAÇÃO COMERCIAL</span><h1>{page}</h1></div><div className="top-actions"><div className="status"><span className="online-dot"/>{cash?"Caixa aberto":"Caixa fechado"}</div><button className="icon-btn" title="Atividade"><Activity size={18}/></button><div className="avatar">{authUser.name.slice(0,2).toUpperCase()}</div></div></header>
      {notice&&<div className="toast"><Check size={16}/>{notice}<button onClick={()=>setNotice("")}><X size={15}/></button></div>}
      {page==="Visão geral"&&<section className="content">
        <div className="welcome"><div><span className="eyebrow">PAINEL DE CONTROLE</span><h2>Bom dia. Vamos vender?</h2><p>Acompanhe a operação da sua loja em um só lugar.</p></div><button className="primary" onClick={()=>setPage("Frente de caixa")}><ShoppingCart size={17}/> Abrir frente de caixa</button></div>
        <div className="stats">
          <Stat icon={<CircleDollarSign/>} label="Vendas registradas" value={money(totalToday)} hint={`${sales.length} operações no histórico`}/>
          <Stat icon={<ShoppingCart/>} label="Vendas realizadas" value={String(sales.length)} hint="Vendas locais registradas"/>
          <Stat icon={<Package/>} label="Produtos cadastrados" value={String(products.length)} hint="Itens ativos no catálogo"/>
          <Stat icon={<Wallet/>} label="Status do caixa" value={cash?"Aberto":"Fechado"} hint={cash?`Abertura ${money(cash.opening_amount)}`:"Abra o caixa para vender"}/>
        </div>
        <div className="dashboard-grid"><div className="panel"><div className="panel-head"><div><h3>Vendas recentes</h3><p>Últimas operações registradas</p></div><button className="text-btn" onClick={()=>setPage("Vendas")}>Ver todas</button></div>
          {sales.length===0?<Empty text="Nenhuma venda registrada ainda."/>:<div className="table-wrap"><table><thead><tr><th>VENDA</th><th>DATA</th><th>PAGAMENTO</th><th className="right">TOTAL</th></tr></thead><tbody>{sales.slice(0,5).map(s=><tr key={s.id}><td className="strong">#{s.number}</td><td>{dateTime(s.created_at)}</td><td>{s.payment_method}</td><td className="right strong">{money(s.total)}</td></tr>)}</tbody></table></div>}</div>
          <div className="panel"><div className="panel-head"><div><h3>Resumo do estoque</h3><p>Posição atual dos produtos</p></div></div><div className="stock-summary"><div><span>Unidades em estoque</span><b>{products.reduce((a,p)=>a+p.stock,0)}</b></div><div><span>Produtos com estoque baixo</span><b className="warning">{products.filter(p=>p.stock<=5).length}</b></div><div><span>Valor de venda estimado</span><b>{money(products.reduce((a,p)=>a+p.stock*p.price,0))}</b></div></div></div></div>
      </section>}
      {page==="Frente de caixa"&&<section className="content pos-layout"><div className="pos-products"><div className="section-head"><div><h2>Selecionar produtos</h2><p>Busque pelo nome, SKU ou código de barras.</p></div><span className="count-pill">{filtered.length} produtos</span></div><div className="searchbox"><Search size={18}/><input autoFocus placeholder="Buscar produto ou bipar código..." value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();const term=search.trim().toLocaleLowerCase();if(!term)return;const exact=products.find(p=>(p.barcode||"").trim().toLocaleLowerCase()===term)||(products.find(p=>(p.sku||"").trim().toLocaleLowerCase()===term));if(exact){if(exact.stock<=0){setNotice("Produto sem estoque disponível.");return;}addToCart(exact);setSearch("");return;}if(filtered.length===1){if(filtered[0].stock<=0){setNotice("Produto sem estoque disponível.");return;}addToCart(filtered[0]);setSearch("");return;}setNotice(filtered.length?"Leitura ambígua. Informe o código completo ou selecione o produto.":"Nenhum produto encontrado para este código.");}}}/></div><div className="product-grid">{filtered.map(p=><button key={p.id} className="product-card" onClick={()=>addToCart(p)} disabled={p.stock<=0}><div className="product-icon"><Barcode size={22}/></div><b>{p.name}</b><span>{p.sku}</span><div><strong>{money(p.price)}</strong><small>{p.stock} un.</small></div></button>)}</div></div>
        <div className="cart-panel"><div className="cart-title"><div><h2>Venda atual</h2><p>{cartCount} item(ns)</p></div><button className="icon-btn" onClick={()=>setCart([])} title="Limpar carrinho"><X size={18}/></button></div><div className="cart-items">{cart.length===0?<Empty text="Adicione produtos para iniciar a venda."/>:cart.map(i=><div className="cart-row" key={i.product.id}><div className="cart-product"><b>{i.product.name}</b><span>{money(i.product.price)} / un.</span><div className="qty"><button onClick={()=>changeQty(i.product.id,-1)}>−</button><b>{i.quantity}</b><button onClick={()=>changeQty(i.product.id,1)}>+</button></div></div><strong>{money(i.product.price*i.quantity)}</strong></div>)}</div><div className="cart-footer"><label>Forma de pagamento<select value={payment} onChange={e=>setPayment(e.target.value)}><option>PIX</option><option>Dinheiro</option><option>Débito</option><option>Crédito</option></select></label>
      <label className="split-toggle"><input type="checkbox" checked={splitEnabled} onChange={e=>setSplitEnabled(e.target.checked)}/> Dividir pagamento em duas formas</label>
      {splitEnabled&&<div className="split-fields"><label>Primeiro pagamento (R$)<input type="number" min="0.01" step="0.01" max={cartTotal} value={firstAmount} onChange={e=>setFirstAmount(e.target.value)} placeholder="Ex.: 50,00"/></label><label>Segunda forma<select value={secondPayment} onChange={e=>setSecondPayment(e.target.value)}><option>Dinheiro</option><option>PIX</option><option>Débito</option><option>Crédito</option></select></label><div className="change-line"><span>Restante</span><b>{money(Math.max(0,cartTotal-(Number(firstAmount)||0)))}</b></div></div>}
      <div className="total-line"><span>Total</span><b>{money(cartTotal)}</b></div><button className="primary checkout" disabled={!cart.length||busy||(splitEnabled&&(!(Number(firstAmount)>0)||Number(firstAmount)>=cartTotal))} onClick={checkout}><CreditCard size={18}/>{busy?"Processando...":"Finalizar venda"}</button>{!cash&&<p className="helper warning">Abra o caixa antes de finalizar uma venda.</p>}</div></div>
      </section>}
      {page==="Produtos"&&<section className="content"><div className="section-head"><div><h2>Catálogo de produtos</h2><p>Cadastre e gerencie os itens vendidos na loja.</p></div><button className="primary" onClick={()=>openProductEditor()}><Plus size={17}/> Novo produto</button></div><div className="searchbox compact"><Search size={18}/><input placeholder="Buscar produto..." value={search} onChange={e=>setSearch(e.target.value)}/></div><div className="panel table-wrap"><table><thead><tr><th>PRODUTO</th><th>SKU</th><th>CATEGORIA / VARIAÇÃO</th><th>ESTOQUE</th><th>PREÇO</th><th>STATUS</th><th>AÇÕES</th></tr></thead><tbody>{allProducts.filter(p=>`${p.name} ${p.sku} ${p.barcode||""}`.toLowerCase().includes(search.toLowerCase())).map(p=><tr key={p.id}><td className="strong">{p.name}</td><td>{p.sku}</td><td>{p.category}<small>{[p.size,p.color].filter(Boolean).join(" · ")||"—"}</small></td><td><span className={p.stock<=5?"warning":""}>{p.stock}</span></td><td className="strong">{money(p.price)}</td><td><span className={`pill ${p.active===1?"pill-ok":"pill-warn"}`}>{p.active===1?"Ativo":"Inativo"}</span></td><td className="actions-cell"><button className="table-action" onClick={()=>openProductEditor(p)}>Editar</button><button className="table-action" onClick={()=>toggleProduct(p)}>{p.active===1?"Inativar":"Reativar"}</button></td></tr>)}</tbody></table></div></section>}
      {page==="Estoque"&&<section className="content">
        <div className="section-head"><div><h2>Controle inteligente de estoque</h2><p>Reposição sugerida com base nas vendas dos últimos 30 dias e histórico de compras.</p></div>
          <button className="secondary" onClick={loadInventoryInsights}><RefreshCw size={16}/> Atualizar análise</button></div>
        {inventoryInsights&&<>
          <div className="stats">
            <Stat icon={<Package/>} label="Produtos ativos" value={String(inventoryInsights.products.length)} hint="Itens monitorados"/>
            <Stat icon={<AlertTriangle/>} label="Sem vendas em 30 dias" value={String(inventoryInsights.products.filter(p=>p.stock>0&&p.sold_30===0).length)} hint="Possíveis produtos parados"/>
            <Stat icon={<ShoppingCart/>} label="Reposição sugerida" value={String(inventoryInsights.products.filter(p=>p.suggested_purchase>0).length)} hint="Produtos abaixo da cobertura de 14 dias"/>
            <Stat icon={<Boxes/>} label="Unidades sugeridas" value={String(inventoryInsights.products.reduce((sum,p)=>sum+p.suggested_purchase,0))} hint="Para atingir até 14 dias de cobertura"/>
          </div>
          <div className="panel table-wrap"><div className="panel-head"><div><h3>Reposição e giro de produtos</h3><p>Estimativa baseada na média diária de vendas dos últimos 30 dias.</p></div></div>
            <table><thead><tr><th>PRODUTO</th><th className="right">ESTOQUE</th><th className="right">VENDAS 30D</th><th className="right">COBERTURA</th><th className="right">REPOR</th><th>ÚLTIMA VENDA</th></tr></thead><tbody>
              {inventoryInsights.products.filter(p=>p.suggested_purchase>0||p.sold_30===0&&p.stock>0).map(p=><tr key={p.id}>
                <td className="strong">{p.name}<small>{p.sku}</small></td><td className="right">{p.stock}</td><td className="right">{p.sold_30}</td>
                <td className="right">{p.days_cover===null?"Sem giro":`${p.days_cover} dias`}</td>
                <td className="right">{p.suggested_purchase>0?<span className="pill pill-warn">{p.suggested_purchase} un.</span>:"—"}</td>
                <td>{p.last_sale_date||"Sem venda registrada"}</td></tr>)}
            </tbody></table>
            {!inventoryInsights.products.some(p=>p.suggested_purchase>0||p.sold_30===0&&p.stock>0)&&<Empty text="Nenhum alerta de reposição ou produto parado neste momento."/>}
          </div>
          <div className="panel table-wrap"><div className="panel-head"><div><h3>Histórico de custo dos fornecedores</h3><p>Comparação entre custo atual e compras anteriores registradas.</p></div></div>
            <table><thead><tr><th>PRODUTO</th><th>FORNECEDOR RECENTE</th><th>ÚLTIMA COMPRA</th><th className="right">ÚLTIMO CUSTO</th><th className="right">MENOR CUSTO</th><th className="right">MAIOR CUSTO</th></tr></thead><tbody>
              {inventoryInsights.products.filter(p=>p.last_supplier_cost!==null).map(p=><tr key={p.id}><td className="strong">{p.name}<small>{p.sku}</small></td><td>{p.last_supplier||"—"}</td><td>{p.last_purchase_date||"—"}</td><td className="right">{money(p.last_supplier_cost!)}</td><td className="right">{money(p.min_supplier_cost!)}</td><td className="right">{money(p.max_supplier_cost!)}</td></tr>)}
            </tbody></table>
            {!inventoryInsights.products.some(p=>p.last_supplier_cost!==null)&&<Empty text="Ainda não há compras com custos registrados."/>}
          </div>
        </>}
        <div className="panel table-wrap"><div className="panel-head"><div><h3>Saldo atual</h3><p>Valor de estoque calculado pelo custo médio cadastrado.</p></div></div>
          <table><thead><tr><th>PRODUTO</th><th>SKU</th><th>ESTOQUE ATUAL</th><th>VALOR EM ESTOQUE</th><th>MOVIMENTAR</th></tr></thead><tbody>{products.map(p=><tr key={p.id}><td className="strong">{p.name}</td><td>{p.sku}</td><td>{p.stock}</td><td>{money(p.stock*p.cost)}</td><td className="actions-cell"><button className="secondary label-action" onClick={()=>{setLabelProduct(p);setLabelCopies("1");}}>Etiqueta</button><button className="table-action" onClick={async()=>{const type=window.prompt("Tipo: entrada, saída ou ajuste (substitui o saldo):","entrada");if(!type)return;const map:any={"entrada":"entry","saída":"exit","ajuste":"adjustment"};const qty=Number(window.prompt(type==="ajuste"?"Novo saldo:":"Quantidade:", "1"));const reason=window.prompt("Motivo da movimentação:");if(!map[type.toLowerCase()]||!qty||!reason?.trim()){setNotice("Informe tipo válido, quantidade e motivo.");return;}try{await window.smkon.adjustStock(p.id,map[type.toLowerCase()],qty,reason);await refresh();await loadInventoryInsights();setNotice("Estoque atualizado e movimentação auditada.");}catch(e){setNotice(e instanceof Error?e.message:"Falha ao movimentar estoque.");}}}>Movimentar</button></td></tr>)}</tbody></table>
        </div>
        <div className="panel table-wrap movement-panel"><div className="panel-head"><div><h3>Últimas movimentações</h3><p>Histórico de entradas, saídas e ajustes.</p></div></div><table><thead><tr><th>DATA</th><th>PRODUTO</th><th>TIPO</th><th>QUANTIDADE</th><th>MOTIVO</th></tr></thead><tbody>{movements.slice(0,30).map(m=><tr key={m.id}><td>{dateTime(m.created_at)}</td><td>{m.product_name}</td><td>{m.movement_type==="entry"?"Entrada":m.movement_type==="exit"?"Saída":"Ajuste"}</td><td>{m.quantity}</td><td>{m.reason}</td></tr>)}</tbody></table></div>
      </section>}
      {page==="Clientes"&&<section className="content"><div className="section-head"><div><h2>Cadastro de clientes</h2><p>Base local de clientes da loja.</p></div><button className="primary" onClick={addCustomer}><Plus size={17}/> Novo cliente</button></div><div className="panel table-wrap"><table><thead><tr><th>NOME</th><th>CPF/CNPJ</th><th>TELEFONE</th><th>E-MAIL</th></tr></thead><tbody>{customers.map(c=><tr key={c.id}><td className="strong">{c.name}</td><td>{c.document||"—"}</td><td>{c.phone||"—"}</td><td>{c.email||"—"}</td></tr>)}</tbody></table>{!customers.length&&<Empty text="Nenhum cliente cadastrado."/>}</div></section>}
      {page==="Fornecedores"&&<section className="content"><div className="section-head"><div><h2>Cadastro de fornecedores</h2><p>Contatos comerciais e dados básicos de fornecimento.</p></div><button className="primary" onClick={addSupplier}><Plus size={17}/> Novo fornecedor</button></div><div className="panel table-wrap"><table><thead><tr><th>NOME</th><th>CPF/CNPJ</th><th>TELEFONE</th><th>E-MAIL</th></tr></thead><tbody>{suppliers.map(c=><tr key={c.id}><td className="strong">{c.name}</td><td>{c.document||"—"}</td><td>{c.phone||"—"}</td><td>{c.email||"—"}</td></tr>)}</tbody></table>{!suppliers.length&&<Empty text="Nenhum fornecedor cadastrado."/>}</div></section>}
      {page==="Financeiro"&&<section className="content"><div className="section-head"><div><h2>Financeiro do caixa</h2><p>Conferência de dinheiro físico, sangrias e suprimentos.</p></div><button className="secondary" onClick={async()=>{const type=window.prompt("Digite: suprimento ou sangria","sangria");if(!type)return;const amount=Number(window.prompt("Valor em R$:",""));const reason=window.prompt("Motivo obrigatório:");const map:any={"suprimento":"supply","sangria":"withdrawal"};if(!map[type.toLowerCase()]||!(amount>0)||!reason?.trim()){setNotice("Dados inválidos para movimentação.");return;}try{await window.smkon.cashMovement(map[type.toLowerCase()],amount,reason);await refresh();setNotice("Movimentação de caixa registrada e auditada.");}catch(e){setNotice(e instanceof Error?e.message:"Falha na movimentação.");}}}><Plus size={17}/> Sangria / suprimento</button></div>{cashSummary?<><div className="stats"><Stat icon={<Wallet/>} label="Fundo inicial" value={money(cashSummary.opening_amount)} hint="Abertura do caixa"/><Stat icon={<CircleDollarSign/>} label="Vendas em dinheiro" value={money(cashSummary.cash_sales)} hint="Desde a abertura"/><Stat icon={<Plus/>} label="Suprimentos" value={money(cashSummary.supplies)} hint="Entradas manuais"/><Stat icon={<Activity/>} label="Saldo esperado" value={money(cashSummary.expected_amount)} hint={`Sangrias: ${money(cashSummary.withdrawals)}`}/></div></>:<div className="panel"><Empty text="Abra o caixa para visualizar a conferência financeira."/></div>}<div className="panel table-wrap movement-panel"><div className="panel-head"><div><h3>Movimentações de caixa</h3><p>Registro local de sangrias e suprimentos.</p></div></div><table><thead><tr><th>DATA</th><th>TIPO</th><th>VALOR</th><th>OPERADOR</th><th>MOTIVO</th></tr></thead><tbody>{cashMovements.map(m=><tr key={m.id}><td>{dateTime(m.created_at)}</td><td>{m.movement_type==="supply"?"Suprimento":"Sangria"}</td><td>{money(m.amount)}</td><td>{m.operator_name||"—"}</td><td>{m.reason}</td></tr>)}</tbody></table></div>{authUser.role==="admin"&&<div className="panel finance-report"><div className="panel-head"><div><h3>Fluxo financeiro consolidado</h3><p>Entradas de vendas e saídas de pagamentos a fornecedores no período selecionado.</p></div><button className="secondary" onClick={loadFinancialReport}>Atualizar relatório</button></div>
        <div className="report-filters"><label>De <input type="date" value={reportFrom} onChange={e=>setReportFrom(e.target.value)}/></label><label>Até <input type="date" value={reportTo} onChange={e=>setReportTo(e.target.value)}/></label></div>
        {financialReport&&<><div className="stats">
          <Stat icon={<CircleDollarSign/>} label="Entradas" value={money(financialReport.totalIncome)} hint="Vendas concluídas"/>
          <Stat icon={<Wallet/>} label="Saídas" value={money(financialReport.totalExpenses)} hint="Pagamentos a fornecedores"/>
          <Stat icon={<ChartNoAxesCombined/>} label="Resultado" value={money(financialReport.net)} hint="Entradas menos saídas"/>
          <Stat icon={<Clock/>} label="A pagar" value={money(financialReport.outstanding)} hint="Saldo de fornecedores"/>
        </div>
        <div className="table-wrap"><table><thead><tr><th>DATA</th><th className="right">ENTRADAS</th><th className="right">SAÍDAS</th><th className="right">RESULTADO DO DIA</th></tr></thead><tbody>{financialReport.rows.map(r=><tr key={r.day}><td>{r.day}</td><td className="right">{money(r.income)}</td><td className="right">{money(r.expenses)}</td><td className="right strong">{money(r.balance)}</td></tr>)}</tbody></table>{!financialReport.rows.length&&<Empty text="Não há movimentações financeiras neste período."/>}</div></>}
      </div>}
      {authUser.role==="admin"&&<div className="panel table-wrap"><div className="panel-head"><div><h3>Contas a pagar · fornecedores</h3><p>Parcelas geradas no recebimento das compras, com vencimentos e pagamentos independentes.</p></div></div>
        <div className="stats">
          <Stat icon={<Wallet/>} label="Em aberto" value={money(payables.filter(p=>p.status!=="paid").reduce((sum,p)=>sum+p.balance,0))} hint="Saldo pendente total"/>
          <Stat icon={<Clock/>} label="Parcelas vencidas" value={String(payables.filter(p=>p.status!=="paid"&&p.due_date<new Date().toISOString().slice(0,10)).length)} hint="Parcelas após o vencimento"/>
          <Stat icon={<CheckCircle2/>} label="Parcelas quitadas" value={String(payables.filter(p=>p.status==="paid").length)} hint="Parcelas totalmente pagas"/>
        </div>
        <table><thead><tr><th>COMPRA</th><th>PARCELA</th><th>FORNECEDOR</th><th>VENCIMENTO</th><th className="right">VALOR</th><th className="right">PAGO</th><th className="right">SALDO</th><th>STATUS</th><th>AÇÕES</th></tr></thead>
          <tbody>{payables.map(p=><tr key={p.id}><td className="strong">#{p.purchase_number}</td><td>{p.installment_number}ª</td><td>{p.supplier_name}</td><td>{p.due_date}</td><td className="right">{money(p.total_amount)}</td><td className="right">{money(p.paid_amount)}</td><td className="right strong">{money(p.balance)}</td><td><span className={`pill ${p.status==="paid"?"pill-ok":p.due_date<new Date().toISOString().slice(0,10)?"pill-warn":"pill-neutral"}`}>{p.status==="paid"?"Quitada":p.status==="partial"?"Parcial":p.due_date<new Date().toISOString().slice(0,10)?"Vencida":"Em aberto"}</span></td><td className="actions-cell">{p.status!=="paid"&&<button className="table-action" onClick={()=>registerPayablePayment(p)}>Pagar</button>}<button className="table-action" onClick={()=>showPayablePayments(p.id)}>Histórico</button></td></tr>)}</tbody></table>
        {!payables.length&&<Empty text="Nenhuma conta a pagar. Ao registrar uma compra, o título será criado automaticamente."/>}
      </div>}
      {authUser.role==="admin"&&<div className="panel backup-panel"><div><h3>Backup do banco local</h3><p>Gere uma cópia consistente do banco SQLite para guardar em local seguro.</p></div><button className="secondary" onClick={async()=>{try{const result=await window.smkon.backupDatabase();setNotice(result.canceled?"Backup cancelado.":"Backup salvo com sucesso.");}catch(e){setNotice(e instanceof Error?e.message:"Falha no backup.");}}}> <ClipboardList size={16}/> Exportar backup</button><button className="secondary" onClick={async()=>{if(!window.confirm("Restaurar um backup substitui os dados atuais. Será criada uma cópia de segurança automática antes da troca. Continuar?"))return;try{await window.smkon.restoreDatabase();}catch(e){setNotice(e instanceof Error?e.message:"Falha ao restaurar backup.");}}}><ClipboardList size={16}/> Restaurar backup</button></div>}</section>}
      {page==="Configurações"&&authUser.role==="admin"&&<section className="content">
        <div className="section-head"><div><h2>Configurações de impressão</h2><p>Configure a impressora térmica utilizada neste computador.</p></div><button className="secondary" onClick={loadPrinterConfiguration} disabled={printerBusy}><RefreshCw size={16}/> Atualizar impressoras</button></div>
        <div className="panel printer-settings-panel"><div className="panel-head"><div><h3>Impressora de comprovantes</h3><p>As preferências ficam salvas localmente neste terminal.</p></div></div>
          <div className="printer-settings-body">
            <label>Impressora disponível<select value={printerSettings.printerName} onChange={e=>setPrinterSettings({...printerSettings,printerName:e.target.value})}><option value="">Impressora padrão do Windows</option>{availablePrinters.map(printer=><option key={printer.name} value={printer.name}>{printer.displayName||printer.name}{printer.isDefault?" · Padrão":""}</option>)}</select></label>
            <label>Largura do papel<select value={printerSettings.paperWidth} onChange={e=>setPrinterSettings({...printerSettings,paperWidth:Number(e.target.value) as 58|80})}><option value={58}>58 mm</option><option value={80}>80 mm</option></select></label>
            <div className="printer-toggle"><div><b>Impressão direta</b><p>Envia o comprovante diretamente à impressora, sem abrir a janela do Windows. Se falhar, o sistema abre a janela nativa como alternativa.</p></div><label className="switch-label"><input type="checkbox" checked={printerSettings.directPrint} onChange={e=>setPrinterSettings({...printerSettings,directPrint:e.target.checked})}/> Ativar</label></div>
            <div className="printer-settings-actions"><button className="primary" onClick={savePrinterConfiguration} disabled={printerBusy}>{printerBusy?"Salvando...":"Salvar configuração"}</button><span>{availablePrinters.length} impressora(s) detectada(s)</span></div>
            {!availablePrinters.length&&<div className="printer-empty">Nenhuma impressora foi detectada pelo Windows. Verifique se ela está instalada e ligada e atualize a lista.</div>}
          </div>
        </div>
        <div className="panel printer-help-panel"><div className="panel-head"><div><h3>Sobre a impressão</h3><p>Comportamento do PDV para recibos e etiquetas.</p></div></div><ul><li>Comprovantes usam a largura configurada de 58 mm ou 80 mm.</li><li>Impressão direta depende do driver da impressora e da disponibilidade do dispositivo.</li><li>Em caso de falha, o PDV oferece a janela nativa para tentar novamente.</li><li>Etiquetas usam código de barras CODE128; confirme a compatibilidade do leitor e a qualidade de impressão.</li></ul></div>
      </section>}
      {page==="Operadores"&&authUser.role==="admin"&&<section className="content"><div className="section-head"><div><h2>Usuários e permissões</h2><p>Gerencie quem pode acessar este terminal e operar o caixa.</p></div><button className="primary" onClick={addOperator}><Plus size={17}/> Novo usuário</button></div><div className="panel table-wrap"><table><thead><tr><th>USUÁRIO</th><th>PERFIL</th><th>STATUS</th><th>AÇÕES</th></tr></thead><tbody>{operators.map(operator=><tr key={operator.id}><td className="strong">{operator.name}</td><td>{operator.role==="admin"?"Administrador":"Operador de caixa"}</td><td><span className={`pill ${operator.active===1?"pill-ok":"pill-warn"}`}>{operator.active===1?"Ativo":"Inativo"}</span></td><td className="actions-cell"><button className="table-action" onClick={()=>resetOperatorPin(operator)}>Redefinir PIN</button><button className="table-action" onClick={()=>toggleOperator(operator)}>{operator.active===1?"Inativar":"Reativar"}</button></td></tr>)}</tbody></table>{!operators.length&&<Empty text="Nenhum usuário cadastrado."/>}</div><div className="panel permission-note"><b>Permissões por perfil</b><p><strong>Administrador:</strong> acesso total, cadastro, estoque, relatórios, usuários, backup e restauração.</p><p><strong>Operador:</strong> frente de caixa, vendas, impressão de comprovantes e operações de abertura/fechamento de caixa. Não pode editar produtos, ajustar estoque, cancelar vendas, gerenciar usuários ou restaurar backups.</p></div></section>}
      {page==="Relatórios"&&<section className="content">
        <div className="section-head"><div><h2>Relatórios gerenciais</h2><p>Desempenho de vendas, produtos e alertas operacionais do período.</p></div>
          <button className="secondary" onClick={exportManagementCsv} disabled={!managementReport}><ClipboardList size={16}/> Exportar CSV</button></div>
        <div className="panel report-filters">
          <label>De <input type="date" value={reportFrom} max={reportTo} onChange={e=>setReportFrom(e.target.value)}/></label>
          <label>Até <input type="date" value={reportTo} min={reportFrom} onChange={e=>setReportTo(e.target.value)}/></label>
          <button className="primary" onClick={loadManagementReport}><Activity size={16}/> Gerar relatório</button>
        </div>
        {managementReport&&<>
          <div className="stats">
            <Stat icon={<CircleDollarSign/>} label="Faturamento" value={money(managementReport.revenue)} hint={`${managementReport.salesCount} vendas concluídas`}/>
            <Stat icon={<ShoppingCart/>} label="Ticket médio" value={money(managementReport.averageTicket)} hint="Faturamento ÷ vendas"/>
            <Stat icon={<Boxes/>} label="Unidades vendidas" value={String(managementReport.unitsSold)} hint="Itens em vendas concluídas"/>
            <Stat icon={<Activity/>} label="Lucro bruto histórico" value={money(managementReport.historicalProfit)} hint={`Margem: ${managementReport.historicalMargin.toFixed(1)}% sobre itens com custo conhecido`}/>
          </div>
          <div className="report-grid">
            <div className="panel table-wrap"><div className="panel-head"><div><h3>Produtos mais vendidos</h3><p>Ordenados pela quantidade comercializada.</p></div></div>
              <table><thead><tr><th>PRODUTO</th><th>SKU</th><th className="right">QTD.</th><th className="right">FATURAMENTO</th><th className="right">CUSTO</th><th className="right">LUCRO</th><th className="right">MARGEM</th></tr></thead><tbody>
                {managementReport.topProducts.map(item=><tr key={item.product_id}><td className="strong">{item.name}</td><td>{item.sku}</td><td className="right">{item.quantity}</td><td className="right strong">{money(item.revenue)}</td><td className="right">{money(item.historical_cost)}</td><td className="right">{money(item.historical_profit)}</td><td className="right">{item.historical_margin===null?"N/D":`${item.historical_margin.toFixed(1)}%`}</td></tr>)}
              </tbody></table>{!managementReport.topProducts.length&&<Empty text="Sem vendas no período selecionado."/>}
            </div>
            <div className="panel table-wrap"><div className="panel-head"><div><h3>Formas de pagamento</h3><p>Valores registrados nas vendas concluídas.</p></div></div>
              <table><thead><tr><th>FORMA</th><th className="right">TOTAL</th></tr></thead><tbody>{managementReport.methods.map(item=><tr key={item.method}><td>{item.method}</td><td className="right strong">{money(item.total)}</td></tr>)}</tbody></table>
              {!managementReport.methods.length&&<Empty text="Sem pagamentos no período."/>}
            </div>
          </div>
          <div className="panel table-wrap"><div className="panel-head"><div><h3>Desempenho diário</h3><p>Faturamento e quantidade de vendas por dia.</p></div></div>
            <table><thead><tr><th>DATA</th><th className="right">VENDAS</th><th className="right">FATURAMENTO</th></tr></thead><tbody>{managementReport.daily.map(item=><tr key={item.day}><td>{item.day}</td><td className="right">{item.sales_count}</td><td className="right strong">{money(item.revenue)}</td></tr>)}</tbody></table>
            {!managementReport.daily.length&&<Empty text="Nenhuma movimentação no período."/>}
          </div>
          <div className="panel table-wrap"><div className="panel-head"><div><h3>Alerta de estoque baixo</h3><p>Produtos ativos com saldo igual ou inferior a 5 unidades.</p></div></div>
            <table><thead><tr><th>PRODUTO</th><th>SKU</th><th className="right">ESTOQUE</th><th className="right">CUSTO CADASTRADO</th></tr></thead><tbody>{managementReport.lowStock.map(item=><tr key={item.id}><td className="strong">{item.name}</td><td>{item.sku}</td><td className="right"><span className={`pill ${item.stock<=0?"pill-warn":"pill-neutral"}`}>{item.stock}</span></td><td className="right">{money(item.cost)}</td></tr>)}</tbody></table>
            {!managementReport.lowStock.length&&<Empty text="Nenhum produto com estoque baixo."/>}
          </div>
          <div className="report-disclaimer">
            <strong>Cobertura do custo histórico:</strong> {managementReport.unitsWithHistoricalCost} unidades com custo registrado na venda e {managementReport.unitsWithoutHistoricalCost} unidades sem esse dado (vendas anteriores à v2.4.0). O lucro e a margem consideram somente itens com custo histórico conhecido; margens por produto aparecem como N/D quando há itens sem custo histórico. Isso não é uma DRE contábil.
          </div>
        </>}
      </section>}
      {page==="Compras"&&authUser.role==="admin"&&<section className="content">
        <div className="section-head"><div><h2>Entrada de mercadorias</h2><p>Registre compras recebidas, atualize o estoque e mantenha o custo médio dos produtos.</p></div><button className="primary" onClick={registerPurchase}><Plus size={17}/> Registrar compra</button></div>
        <div className="stats">
          <Stat icon={<ClipboardList/>} label="Compras registradas" value={String(purchases.length)} hint="Histórico deste terminal"/>
          <Stat icon={<CircleDollarSign/>} label="Total de compras" value={money(purchases.reduce((sum,p)=>sum+p.total,0))} hint="Soma das entradas registradas"/>
          <Stat icon={<Package/>} label="Fornecedores" value={String(suppliers.length)} hint="Cadastros disponíveis"/>
          <Stat icon={<Boxes/>} label="Itens no catálogo" value={String(products.length)} hint="Produtos ativos"/>
        </div>
        <div className="panel table-wrap"><div className="panel-head"><div><h3>Histórico de compras recebidas</h3><p>O recebimento atualiza o estoque e gera movimentações auditáveis.</p></div></div>
          <table><thead><tr><th>COMPRA</th><th>DATA</th><th>FORNECEDOR</th><th>OPERADOR</th><th className="right">TOTAL</th><th>STATUS</th></tr></thead>
          <tbody>{purchases.map(p=><tr key={p.id}><td className="strong">#{p.number}</td><td>{dateTime(p.created_at)}</td><td>{p.supplier_name}</td><td>{p.operator_name||"—"}</td><td className="right strong">{money(p.total)}</td><td><span className="pill pill-ok">Recebida</span></td></tr>)}</tbody></table>
          {!purchases.length&&<Empty text="Nenhuma compra registrada. Use “Registrar compra” para lançar a primeira entrada de mercadorias."/>}
        </div>
        <div className="panel permission-note"><b>Como o custo é atualizado</b><p>Ao receber uma compra, o sistema soma a quantidade ao estoque e recalcula o custo médio ponderado do produto. A operação inteira é transacional: se algum item falhar, nenhuma parte da compra é aplicada.</p></div>
      </section>}
      {page==="Vendas"&&<section className="content"><div className="section-head"><div><h2>Histórico de vendas</h2><p>Operações registradas neste terminal.</p></div></div><div className="panel table-wrap"><table><thead><tr><th>NÚMERO</th><th>DATA</th><th>PAGAMENTO</th><th>OPERADOR</th><th>SITUAÇÃO</th><th className="right">TOTAL</th><th>AÇÕES</th></tr></thead><tbody>{sales.map(s=><tr key={s.id}><td className="strong">#{s.number}</td><td>{dateTime(s.created_at)}</td><td>{s.payment_method}</td><td>{s.operator_name||"—"}</td><td><span className={`pill ${s.status==="completed"?"pill-ok":"pill-warn"}`}>{s.status==="completed"?"Concluída":"Cancelada"}</span></td><td className="right strong">{money(s.total)}</td><td className="actions-cell">{s.status==="completed"?<><button className="table-action print-action" onClick={()=>window.smkon.printReceipt(s.id).then(()=>setNotice("Comprovante enviado para impressão.")).catch(e=>setNotice(e.message))}>Imprimir</button>{authUser.role==="admin"&&<button className="table-action" onClick={()=>cancelSale(s)}>Cancelar</button>}</>:<span className="muted">—</span>}</td></tr>)}</tbody></table></div></section>}
      {!["Visão geral","Frente de caixa","Produtos","Estoque","Clientes","Fornecedores","Vendas","Financeiro","Relatórios"].includes(page)&&<section className="content"><div className="empty-module"><div className="product-icon"><Settings size={26}/></div><h2>{page}</h2><p>Este módulo está previsto para a próxima etapa do desenvolvimento.</p><span>SMKON PDV · v2.7.0</span></div></section>}
    </main>
    {paymentTarget&&<div className="modal-backdrop"><form className="modal small-modal" onSubmit={submitPayablePayment}>
      <div className="modal-head"><div><h2>Registrar pagamento</h2><p>Compra #{paymentTarget.purchase_number} · parcela {paymentTarget.installment_number} · {paymentTarget.supplier_name}</p></div><button type="button" className="icon-btn" onClick={()=>setPaymentTarget(null)}><X/></button></div>
      <div className="payment-balance"><span>Saldo desta parcela</span><b>{money(paymentTarget.balance)}</b></div>
      <label>Valor pago (R$)<input required autoFocus type="number" min="0.01" max={paymentTarget.balance} step="0.01" value={paymentForm.amount} onChange={e=>setPaymentForm({...paymentForm,amount:e.target.value})}/></label>
      <div className="form-grid"><label>Forma de pagamento<select value={paymentForm.method} onChange={e=>setPaymentForm({...paymentForm,method:e.target.value})}><option>PIX</option><option>Dinheiro</option><option>Cartão</option><option>Transferência</option><option>Boleto</option><option>Outro</option></select></label><label>Data do pagamento<input required type="date" value={paymentForm.paymentDate} onChange={e=>setPaymentForm({...paymentForm,paymentDate:e.target.value})}/></label></div>
      {paymentError&&<div className="form-error">{paymentError}</div>}
      <div className="modal-actions"><button type="button" className="secondary" onClick={()=>setPaymentTarget(null)} disabled={paymentBusy}>Cancelar</button><button className="primary" disabled={paymentBusy}>{paymentBusy?"Salvando...":"Confirmar pagamento"}</button></div>
    </form></div>}
    {showSupplierForm&&<div className="modal-backdrop"><form className="modal business-modal" onSubmit={saveSupplierForm}>
      <div className="modal-head"><div><h2>Novo fornecedor</h2><p>Cadastre os dados comerciais para vincular às entradas de mercadorias.</p></div><button type="button" className="icon-btn" onClick={()=>setShowSupplierForm(false)}><X/></button></div>
      <label>Nome / razão social<input required autoFocus maxLength={120} value={supplierForm.name} onChange={e=>setSupplierForm({...supplierForm,name:e.target.value})} placeholder="Ex.: Distribuidora São Paulo"/></label>
      <div className="form-grid"><label>CPF / CNPJ<input maxLength={18} value={supplierForm.document} onChange={e=>setSupplierForm({...supplierForm,document:e.target.value})} placeholder="Documento (opcional)"/></label><label>Telefone<input maxLength={24} value={supplierForm.phone} onChange={e=>setSupplierForm({...supplierForm,phone:e.target.value})} placeholder="(11) 00000-0000"/></label><label className="full-field">E-mail<input type="email" maxLength={160} value={supplierForm.email} onChange={e=>setSupplierForm({...supplierForm,email:e.target.value})} placeholder="compras@fornecedor.com.br"/></label></div>
      {supplierError&&<div className="form-error">{supplierError}</div>}
      <div className="modal-actions"><button type="button" className="secondary" onClick={()=>setShowSupplierForm(false)}>Cancelar</button><button className="primary">Salvar fornecedor</button></div>
    </form></div>}
    {showPurchaseForm&&<div className="modal-backdrop"><form className="modal purchase-modal" onSubmit={submitPurchase}>
      <div className="modal-head"><div><h2>Registrar compra</h2><p>Informe o fornecedor, os produtos recebidos e o vencimento.</p></div><button type="button" className="icon-btn" onClick={()=>setShowPurchaseForm(false)}><X/></button></div>
      <div className="form-grid"><label>Fornecedor<select required value={purchaseSupplierId} onChange={e=>setPurchaseSupplierId(e.target.value)}>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Quantidade de parcelas<select value={purchaseInstallmentCount} onChange={e=>setPurchaseInstallmentCount(e.target.value)}>{Array.from({length:36},(_,i)=><option key={i+1} value={String(i+1)}>{i+1}x</option>)}</select></label><label className="full-field">Primeiro vencimento<input required type="date" value={purchaseDueDate} onChange={e=>setPurchaseDueDate(e.target.value)}/></label></div>
      <div className="purchase-lines-head"><div><b>Produtos recebidos</b><span>{purchaseItems.length} linha(s)</span></div><button type="button" className="secondary" onClick={addPurchaseItem} disabled={purchaseItems.length>=products.length}><Plus size={15}/> Adicionar produto</button></div>
      <div className="purchase-lines">{purchaseItems.map((item,index)=>{
        const lineTotal=(Number(item.quantity)||0)*(Number(item.unitCost.replace(",","."))||0);
        return <div className="purchase-line" key={`${index}-${item.productId}`}>
          <label className="purchase-product">Produto<select required value={item.productId} onChange={e=>updatePurchaseItem(index,"productId",e.target.value)}>{products.map(p=><option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select></label>
          <label>Qtd.<input required type="number" min="0.001" step="0.001" value={item.quantity} onChange={e=>updatePurchaseItem(index,"quantity",e.target.value)}/></label>
          <label>Custo unit. (R$)<input required type="number" min="0" step="0.01" value={item.unitCost} onChange={e=>updatePurchaseItem(index,"unitCost",e.target.value)}/></label>
          <div className="purchase-line-total"><span>Total</span><b>{money(lineTotal)}</b></div>
          <button type="button" className="remove-line" title="Remover produto" disabled={purchaseItems.length===1} onClick={()=>setPurchaseItems(prev=>prev.filter((_,i)=>i!==index))}><X size={16}/></button>
        </div>;
      })}</div>
      <div className="purchase-total"><span>Total da compra</span><b>{money(purchaseItems.reduce((sum,item)=>sum+(Number(item.quantity)||0)*(Number(item.unitCost.replace(",","."))||0),0))}</b></div>
      <div className="installment-preview"><div className="installment-preview-head"><b>Previsão das parcelas</b><span>Valores divididos em centavos</span></div><div className="installment-preview-list">{buildInstallmentPlan(purchaseItems.reduce((sum,item)=>sum+(Number(item.quantity)||0)*(Number(item.unitCost.replace(",","."))||0),0),Number(purchaseInstallmentCount),purchaseDueDate).map(part=><div key={part.number}><span>Parcela {part.number}/{purchaseInstallmentCount}</span><time>{part.dueDate}</time><b>{money(part.amount)}</b></div>)}</div></div>
      <p className="purchase-hint">O estoque será atualizado pelo custo médio ponderado. Cada parcela terá vencimento e saldo próprios; a soma das parcelas será igual ao total da compra.</p>
      {purchaseError&&<div className="form-error">{purchaseError}</div>}
      <div className="modal-actions"><button type="button" className="secondary" onClick={()=>setShowPurchaseForm(false)} disabled={purchaseBusy}>Cancelar</button><button className="primary" disabled={purchaseBusy||!purchaseItems.length}>{purchaseBusy?"Registrando...":"Confirmar recebimento"}</button></div>
    </form></div>}
    {showOperatorForm&&<div className="modal-backdrop"><form className="modal small-modal" onSubmit={saveOperator}><div className="modal-head"><div><h2>Novo usuário</h2><p>Crie um acesso individual para este terminal.</p></div><button type="button" className="icon-btn" onClick={()=>setShowOperatorForm(false)}><X/></button></div><label>Nome<input required autoFocus value={operatorForm.name} onChange={e=>setOperatorForm({...operatorForm,name:e.target.value})}/></label><label>PIN numérico (6 a 12 dígitos)<input required type="password" inputMode="numeric" minLength={6} maxLength={12} value={operatorForm.pin} onChange={e=>setOperatorForm({...operatorForm,pin:e.target.value.replace(/\D/g,"")})}/></label><label>Perfil<select value={operatorForm.role} onChange={e=>setOperatorForm({...operatorForm,role:e.target.value as "admin"|"operator"})}><option value="operator">Operador de caixa</option><option value="admin">Administrador</option></select></label><div className="modal-actions"><button type="button" className="secondary" onClick={()=>setShowOperatorForm(false)}>Cancelar</button><button className="primary">Criar usuário</button></div></form></div>}
    {pinResetTarget&&<div className="modal-backdrop"><form className="modal small-modal" onSubmit={saveResetPin}><div className="modal-head"><div><h2>Redefinir PIN</h2><p>Novo código de acesso para {pinResetTarget.name}.</p></div><button type="button" className="icon-btn" onClick={()=>setPinResetTarget(null)}><X/></button></div><label>Novo PIN (6 a 12 dígitos)<input required autoFocus type="password" inputMode="numeric" minLength={6} maxLength={12} value={newOperatorPin} onChange={e=>setNewOperatorPin(e.target.value.replace(/\D/g,""))}/></label><div className="modal-actions"><button type="button" className="secondary" onClick={()=>setPinResetTarget(null)}>Cancelar</button><button className="primary">Salvar novo PIN</button></div></form></div>}
    {showProduct&&<div className="modal-backdrop"><form className="modal" onSubmit={saveProduct}><div className="modal-head"><div><h2>{editingProductId?"Editar produto":"Novo produto"}</h2><p>Atualize cadastro, preço, estoque e variações.</p></div><button type="button" className="icon-btn" onClick={()=>{setShowProduct(false);setEditingProductId(null);}}><X/></button></div><label>Nome do produto<input required value={productForm.name} onChange={e=>setProductForm({...productForm,name:e.target.value})}/></label><div className="form-grid"><label>SKU<input required value={productForm.sku} onChange={e=>setProductForm({...productForm,sku:e.target.value})}/></label><label>Código de barras<input value={productForm.barcode} onChange={e=>setProductForm({...productForm,barcode:e.target.value})}/></label><label>Categoria<input value={productForm.category} onChange={e=>setProductForm({...productForm,category:e.target.value})}/></label><label>Tamanho / modelo<input value={productForm.size} onChange={e=>setProductForm({...productForm,size:e.target.value})} placeholder="Ex.: M, 42, 500 ml"/></label><label>Cor<input value={productForm.color} onChange={e=>setProductForm({...productForm,color:e.target.value})} placeholder="Ex.: Preto"/></label><label>Preço de venda<input required type="number" min="0" step="0.01" value={productForm.price} onChange={e=>setProductForm({...productForm,price:e.target.value})}/></label><label>Custo<input type="number" min="0" step="0.01" value={productForm.cost} onChange={e=>setProductForm({...productForm,cost:e.target.value})}/></label><label>{editingProductId?"Estoque atual (gerenciado em Estoque)":"Estoque inicial"}<input disabled={!!editingProductId} type="number" min="0" step="1" value={productForm.stock} onChange={e=>setProductForm({...productForm,stock:e.target.value})}/></label></div><div className="modal-actions"><button type="button" className="secondary" onClick={()=>{setShowProduct(false);setEditingProductId(null);}}>Cancelar</button><button className="primary">Salvar produto</button></div></form></div>}
    {labelProduct&&<div className="modal-backdrop label-modal-backdrop"><div className="modal label-modal"><div className="modal-head no-print"><div><h2>Imprimir etiqueta</h2><p>Etiqueta de identificação e preço para o produto selecionado.</p></div><button className="icon-btn" onClick={()=>setLabelProduct(null)}><X/></button></div><div className="label-controls no-print"><label>Quantidade de etiquetas<input type="number" min="1" max="200" value={labelCopies} onChange={e=>setLabelCopies(e.target.value)}/></label><p>Código CODE128 gerado para leitura por scanners compatíveis. A seleção de impressora é feita na janela de impressão.</p><button className="primary" onClick={()=>window.print()}>Imprimir etiquetas</button></div><div className="label-print-area">{Array.from({length:Math.min(200,Math.max(1,Number(labelCopies)||1))},(_,i)=><div className="product-label" key={i}><b>SMKON</b><strong>{labelProduct.name}</strong><span>{labelProduct.size||labelProduct.color?`${labelProduct.size||""} ${labelProduct.color||""}`.trim():labelProduct.category}</span><em>{money(labelProduct.price)}</em><small>SKU: {labelProduct.sku}</small><BarcodeGraphic value={labelProduct.barcode||labelProduct.sku}/><small>SKU: {labelProduct.sku}</small></div>)}</div></div></div>}
    {showCash&&<div className="modal-backdrop"><div className="modal small-modal"><div className="modal-head"><div><h2>{cash?"Fechar caixa":"Abrir caixa"}</h2><p>{cash?"Informe o valor contado no caixa.":"Informe o valor inicial em dinheiro."}</p></div><button className="icon-btn" onClick={()=>setShowCash(false)}><X/></button></div><label>{cash?"Valor contado (R$)":"Fundo de caixa (R$)"}<input autoFocus type="number" min="0" step="0.01" value={cashAmount} onChange={e=>setCashAmount(e.target.value)}/></label><div className="modal-actions"><button className="secondary" onClick={()=>setShowCash(false)}>Cancelar</button><button className="primary" onClick={toggleCash}>{cash?"Fechar caixa":"Abrir caixa"}</button></div></div></div>}
    <button className="cash-fab" onClick={()=>setShowCash(true)}><Wallet size={17}/>{cash?"Fechar caixa":"Abrir caixa"}</button>
  </div>;
}
function Stat({icon,label,value,hint}:{icon:ReactNode;label:string;value:string;hint:string}) {return <div className="stat-card"><div className="stat-icon">{icon}</div><span>{label}</span><b>{value}</b><small>{hint}</small></div>}
function Empty({text}:{text:string}) {return <div className="empty"><ShoppingCart size={22}/><span>{text}</span></div>}
