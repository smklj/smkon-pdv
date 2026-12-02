export type Product = { id:string; name:string; sku:string; barcode:string|null; category:string; size?:string|null; color?:string|null; price:number; cost:number; stock:number; active:number };
export type Sale = { id:string; number:number; total:number; payment_method:string; status:string; cancellation_reason:string|null; cancelled_at:string|null; operator_id?:string|null; operator_name?:string|null; cash_session_id?:string|null; created_at:string };
export type SaleItem = { id:string; sale_id:string; product_id:string; product_name:string; sku:string; quantity:number; unit_price:number; line_total:number };
export type CashSession = { id:string; opening_amount:number; closing_amount:number|null; status:string; opened_at:string; closed_at:string|null };
