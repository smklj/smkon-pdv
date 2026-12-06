export type PaperKind =
  | "roll_1col"
  | "roll_2col"
  | "roll_multi"
  | "roll_continuous"
  | "sheet_a4"
  | "sheet_a5"
  | "sheet_letter"
  | "adhesive"
  | "hangtag"
  | "card"
  | "custom";

export type FeedDirection = "top_to_bottom" | "bottom_to_top" | "left_to_right";
export type PageOrientation = "portrait" | "landscape";

export interface LabelPaperProfile {
  id: string;
  name: string;
  kind: PaperKind;
  unit: "mm";
  page_width_mm: number;
  page_height_mm: number;
  label_width_mm: number;
  label_height_mm: number;
  columns: number;
  rows: number;
  margin_top_mm: number;
  margin_right_mm: number;
  margin_bottom_mm: number;
  margin_left_mm: number;
  gap_x_mm: number;
  gap_y_mm: number;
  safe_margin_mm: number;
  orientation: PageOrientation;
  feed_direction: FeedDirection;
  start_position: number;
  hole_enabled: number;
  hole_x_mm: number;
  hole_y_mm: number;
  hole_diameter_mm: number;
  cut_area_margin_mm: number;
  is_default: number;
  created_at: string;
  updated_at: string;
}

export interface LabelTemplate {
  id: string;
  name: string;
  description: string | null;
  category: string;
  width_mm: number;
  height_mm: number;
  paper_profile_id: string | null;
  elements_json: string;
  settings_json: string;
  is_favorite: number;
  is_default: number;
  is_system: number;
  current_version: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface LabelTemplateVersion {
  id: string;
  template_id: string;
  version_number: number;
  name: string;
  width_mm: number;
  height_mm: number;
  elements_json: string;
  settings_json: string;
  change_note: string | null;
  created_by: string | null;
  created_at: string;
}

export interface LabelPrinterProfile {
  id: string;
  name: string;
  device_name: string;
  printer_type: "thermal" | "label" | "standard";
  dpi: number;
  copies_default: number;
  orientation: PageOrientation;
  paper_profile_id: string | null;
  speed: number | null;
  density: number | null;
  scale_percent: number;
  offset_x_mm: number;
  offset_y_mm: number;
  margin_top_mm: number;
  margin_left_mm: number;
  silent_print: number;
  is_default: number;
  created_at: string;
  updated_at: string;
}

export interface LabelCalibration {
  id: string;
  printer_profile_id: string;
  paper_profile_id: string | null;
  offset_x_mm: number;
  offset_y_mm: number;
  scale_x: number;
  scale_y: number;
  darkness: number;
  notes: string | null;
  updated_by: string | null;
  updated_at: string;
}

export type PendingStatus =
  | "pending"
  | "postponed"
  | "printed"
  | "ignored"
  | "cancelled"
  | "failed"
  | "outdated_price";

export type StockEventType =
  | "PRODUCT_CREATED"
  | "PRODUCT_VARIANT_CREATED"
  | "STOCK_ENTRY_CREATED"
  | "STOCK_ENTRY_CONFIRMED"
  | "STOCK_QUANTITY_INCREASED"
  | "PRODUCT_PRICE_UPDATED"
  | "PRODUCT_BARCODE_UPDATED"
  | "PRODUCT_VARIANT_UPDATED";

export interface LabelPendingItem {
  id: string;
  product_id: string;
  product_name: string;
  sku: string;
  barcode: string | null;
  reference: string | null;
  category: string;
  size: string | null;
  color: string | null;
  variant_key: string | null;
  quantity_received: number;
  quantity_to_print: number;
  reason: string;
  event_type: StockEventType;
  source_type: string;
  source_id: string;
  event_key: string;
  template_id: string | null;
  status: PendingStatus;
  priority: number;
  user_id: string | null;
  user_name: string | null;
  postponed_until: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LabelNotification {
  id: string;
  event_key: string;
  source_type: string;
  source_id: string;
  title: string;
  message: string;
  total_labels: number;
  products_count: number;
  status: "unread" | "read" | "postponed" | "ignored" | "resolved";
  created_at: string;
  updated_at: string;
}

export interface LabelAutomationRule {
  id: string;
  auto_generate_pending: number;
  notifications_enabled: number;
  quantity_mode: "per_unit" | "per_variant" | "custom" | "category_rule";
  custom_quantity: number;
  replenishment_mode: "always_per_unit" | "only_new_or_unlabeled" | "ask";
  new_variant_mode: "auto_pending" | "ignore";
  price_change_mode: "flag_outdated" | "ignore";
  default_template_id: string | null;
  default_printer_profile_id: string | null;
  default_priority: number;
  category_rules_json: string;
  updated_at: string;
}

export interface LabelPrintJob {
  id: string;
  template_id: string | null;
  template_name: string;
  paper_profile_id: string | null;
  printer_profile_id: string | null;
  printer_name: string;
  status: "pending" | "sent" | "completed" | "cancelled" | "failed";
  is_reprint: number;
  total_labels: number;
  copies: number;
  stock_movement_id: string | null;
  purchase_id: string | null;
  error_message: string | null;
  operator_id: string | null;
  operator_name: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface LabelPrintJobItem {
  id: string;
  job_id: string;
  product_id: string;
  product_name: string;
  sku: string;
  barcode: string | null;
  size: string | null;
  color: string | null;
  quantity: number;
  unit_price: number;
  pending_item_id: string | null;
}

export interface LabelStockEventInput {
  eventType: StockEventType;
  sourceType: "product" | "purchase" | "stock_movement" | "manual";
  sourceId: string;
  productId: string;
  quantityReceived?: number;
  reason?: string;
  userId?: string | null;
  userName?: string | null;
  oldPrice?: number;
  newPrice?: number;
}
