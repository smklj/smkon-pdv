export type LabelElementType =
  | "text"
  | "dynamic_text"
  | "image"
  | "logo"
  | "line"
  | "rect"
  | "circle"
  | "ellipse"
  | "border"
  | "divider"
  | "barcode"
  | "qrcode"
  | "price"
  | "promo_price"
  | "size"
  | "color"
  | "reference"
  | "expiry"
  | "custom_field";

export type BarcodeFormatType =
  | "CODE128"
  | "EAN13"
  | "EAN8"
  | "UPC"
  | "UPCE"
  | "CODE39"
  | "ITF";

export interface LabelElement {
  id: string;
  type: LabelElementType;
  name: string;
  x: number; // mm
  y: number; // mm
  width: number; // mm
  height: number; // mm
  rotation: number; // deg
  locked: boolean;
  visible: boolean;
  zIndex: number;
  groupId?: string;
  text?: string;
  variableKey?: string;
  format?: "text" | "currency" | "number" | "date" | "uppercase" | "lowercase";
  fontFamily?: string;
  fontSize?: number; // pt
  fontWeight?: string;
  fontStyle?: "normal" | "italic";
  textAlign?: "left" | "center" | "right";
  color?: string;
  backgroundColor?: string;
  strokeColor?: string;
  strokeWidth?: number; // mm
  borderRadius?: number; // mm
  opacity?: number;
  barcodeFormat?: BarcodeFormatType;
  showBarcodeText?: boolean;
  barcodeHeightMm?: number;
  barcodeMarginMm?: number;
  imageDataUrl?: string;
  customValue?: string;
}

export interface LabelCanvasSettings {
  backgroundColor?: string;
  gridMm?: number;
  snapToGrid?: boolean;
  snapToElements?: boolean;
  safeMarginMm?: number;
  referenceImage?: {
    dataUrl: string;
    opacity: number;
    visible: boolean;
    locked: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
}

export interface LabelTemplateRecord {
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

export interface LabelPaperProfileRecord {
  id: string;
  name: string;
  kind: string;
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
  orientation: "portrait" | "landscape";
  feed_direction: string;
  start_position: number;
  hole_enabled: number;
  hole_x_mm: number;
  hole_y_mm: number;
  hole_diameter_mm: number;
  cut_area_margin_mm: number;
  is_default: number;
}

export interface LabelPrinterProfileRecord {
  id: string;
  name: string;
  device_name: string;
  printer_type: "thermal" | "label" | "standard";
  dpi: number;
  copies_default: number;
  orientation: "portrait" | "landscape";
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
}

export interface LabelPendingItemRecord {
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
  event_type: string;
  source_type: string;
  source_id: string;
  template_id: string | null;
  status: "pending" | "postponed" | "printed" | "ignored" | "cancelled" | "failed" | "outdated_price";
  priority: number;
  user_name: string | null;
  created_at: string;
}

export interface LabelNotificationRecord {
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
}

export interface LabelAutomationRuleRecord {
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
}

export interface LabelCalibrationRecord {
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

export interface LabelPrintJobRecord {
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
  operator_name: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface LabelVariableContext {
  product?: any;
  store?: any;
  stock?: {
    received_qty?: number;
    available_qty?: number;
    batch?: string;
    received_date?: string;
    expiry_date?: string;
    variant_id?: string;
  };
  seq?: number;
  userRole?: "admin" | "manager" | "operator";
  customFields?: Record<string, string>;
}
