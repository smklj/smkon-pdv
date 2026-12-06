import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";

export function ensureLabelSchema(db: Database.Database) {
  // Additive columns on products for richer label data (preserving existing rows & schema)
  const productCols = db.prepare("PRAGMA table_info(products)").all() as Array<{ name: string }>;
  const colNames = new Set(productCols.map((c) => c.name));
  const addCol = (name: string, def: string) => {
    if (!colNames.has(name)) {
      db.exec(`ALTER TABLE products ADD COLUMN ${name} ${def}`);
    }
  };
  addCol("reference", "TEXT");
  addCol("brand", "TEXT");
  addCol("description", "TEXT");
  addCol("promo_price", "REAL");
  addCol("expiration_date", "TEXT");
  addCol("updated_at", "TEXT");

  db.exec(`
    CREATE TABLE IF NOT EXISTS label_paper_profiles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'custom',
      unit TEXT NOT NULL DEFAULT 'mm',
      page_width_mm REAL NOT NULL CHECK(page_width_mm > 0),
      page_height_mm REAL NOT NULL CHECK(page_height_mm > 0),
      label_width_mm REAL NOT NULL CHECK(label_width_mm > 0),
      label_height_mm REAL NOT NULL CHECK(label_height_mm > 0),
      columns INTEGER NOT NULL DEFAULT 1 CHECK(columns >= 1),
      rows INTEGER NOT NULL DEFAULT 1 CHECK(rows >= 1),
      margin_top_mm REAL NOT NULL DEFAULT 2 CHECK(margin_top_mm >= 0),
      margin_right_mm REAL NOT NULL DEFAULT 2 CHECK(margin_right_mm >= 0),
      margin_bottom_mm REAL NOT NULL DEFAULT 2 CHECK(margin_bottom_mm >= 0),
      margin_left_mm REAL NOT NULL DEFAULT 2 CHECK(margin_left_mm >= 0),
      gap_x_mm REAL NOT NULL DEFAULT 2 CHECK(gap_x_mm >= 0),
      gap_y_mm REAL NOT NULL DEFAULT 2 CHECK(gap_y_mm >= 0),
      safe_margin_mm REAL NOT NULL DEFAULT 1.5 CHECK(safe_margin_mm >= 0),
      orientation TEXT NOT NULL DEFAULT 'portrait' CHECK(orientation IN ('portrait','landscape')),
      feed_direction TEXT NOT NULL DEFAULT 'top_to_bottom',
      start_position INTEGER NOT NULL DEFAULT 1 CHECK(start_position >= 1),
      hole_enabled INTEGER NOT NULL DEFAULT 0,
      hole_x_mm REAL NOT NULL DEFAULT 0,
      hole_y_mm REAL NOT NULL DEFAULT 0,
      hole_diameter_mm REAL NOT NULL DEFAULT 4,
      cut_area_margin_mm REAL NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS label_templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      category TEXT NOT NULL DEFAULT 'Produtos',
      width_mm REAL NOT NULL CHECK(width_mm > 0),
      height_mm REAL NOT NULL CHECK(height_mm > 0),
      paper_profile_id TEXT REFERENCES label_paper_profiles(id) ON DELETE SET NULL,
      elements_json TEXT NOT NULL DEFAULT '[]',
      settings_json TEXT NOT NULL DEFAULT '{}',
      is_favorite INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      is_system INTEGER NOT NULL DEFAULT 0,
      current_version INTEGER NOT NULL DEFAULT 1,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS label_template_versions (
      id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL REFERENCES label_templates(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      name TEXT NOT NULL,
      width_mm REAL NOT NULL,
      height_mm REAL NOT NULL,
      elements_json TEXT NOT NULL,
      settings_json TEXT NOT NULL,
      change_note TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(template_id, version_number)
    );

    CREATE TABLE IF NOT EXISTS label_printer_profiles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      device_name TEXT NOT NULL DEFAULT '',
      printer_type TEXT NOT NULL DEFAULT 'label' CHECK(printer_type IN ('thermal','label','standard')),
      dpi INTEGER NOT NULL DEFAULT 203 CHECK(dpi >= 72),
      copies_default INTEGER NOT NULL DEFAULT 1 CHECK(copies_default >= 1),
      orientation TEXT NOT NULL DEFAULT 'portrait' CHECK(orientation IN ('portrait','landscape')),
      paper_profile_id TEXT REFERENCES label_paper_profiles(id) ON DELETE SET NULL,
      speed INTEGER,
      density INTEGER,
      scale_percent REAL NOT NULL DEFAULT 100,
      offset_x_mm REAL NOT NULL DEFAULT 0,
      offset_y_mm REAL NOT NULL DEFAULT 0,
      margin_top_mm REAL NOT NULL DEFAULT 0,
      margin_left_mm REAL NOT NULL DEFAULT 0,
      silent_print INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS label_calibrations (
      id TEXT PRIMARY KEY,
      printer_profile_id TEXT NOT NULL REFERENCES label_printer_profiles(id) ON DELETE CASCADE,
      paper_profile_id TEXT REFERENCES label_paper_profiles(id) ON DELETE SET NULL,
      offset_x_mm REAL NOT NULL DEFAULT 0,
      offset_y_mm REAL NOT NULL DEFAULT 0,
      scale_x REAL NOT NULL DEFAULT 1,
      scale_y REAL NOT NULL DEFAULT 1,
      darkness INTEGER NOT NULL DEFAULT 8,
      notes TEXT,
      updated_by TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS label_pending_items (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      product_name TEXT NOT NULL,
      sku TEXT NOT NULL,
      barcode TEXT,
      reference TEXT,
      category TEXT NOT NULL DEFAULT 'Geral',
      size TEXT,
      color TEXT,
      variant_key TEXT,
      quantity_received REAL NOT NULL DEFAULT 1,
      quantity_to_print INTEGER NOT NULL DEFAULT 1 CHECK(quantity_to_print >= 1),
      reason TEXT NOT NULL,
      event_type TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      event_key TEXT NOT NULL UNIQUE,
      template_id TEXT REFERENCES label_templates(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','postponed','printed','ignored','cancelled','failed','outdated_price')),
      priority INTEGER NOT NULL DEFAULT 5,
      user_id TEXT,
      user_name TEXT,
      postponed_until TEXT,
      resolved_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS label_stock_event_links (
      id TEXT PRIMARY KEY,
      event_key TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      pending_item_id TEXT REFERENCES label_pending_items(id) ON DELETE SET NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS label_notifications (
      id TEXT PRIMARY KEY,
      event_key TEXT NOT NULL UNIQUE,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      total_labels INTEGER NOT NULL DEFAULT 0,
      products_count INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'unread' CHECK(status IN ('unread','read','postponed','ignored','resolved')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS label_automation_rules (
      id TEXT PRIMARY KEY,
      auto_generate_pending INTEGER NOT NULL DEFAULT 1,
      notifications_enabled INTEGER NOT NULL DEFAULT 1,
      quantity_mode TEXT NOT NULL DEFAULT 'per_unit' CHECK(quantity_mode IN ('per_unit','per_variant','custom','category_rule')),
      custom_quantity INTEGER NOT NULL DEFAULT 1 CHECK(custom_quantity >= 1),
      replenishment_mode TEXT NOT NULL DEFAULT 'always_per_unit' CHECK(replenishment_mode IN ('always_per_unit','only_new_or_unlabeled','ask')),
      new_variant_mode TEXT NOT NULL DEFAULT 'auto_pending' CHECK(new_variant_mode IN ('auto_pending','ignore')),
      price_change_mode TEXT NOT NULL DEFAULT 'flag_outdated' CHECK(price_change_mode IN ('flag_outdated','ignore')),
      default_template_id TEXT,
      default_printer_profile_id TEXT,
      default_priority INTEGER NOT NULL DEFAULT 5,
      category_rules_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS label_print_jobs (
      id TEXT PRIMARY KEY,
      template_id TEXT REFERENCES label_templates(id) ON DELETE SET NULL,
      template_name TEXT NOT NULL,
      paper_profile_id TEXT REFERENCES label_paper_profiles(id) ON DELETE SET NULL,
      printer_profile_id TEXT REFERENCES label_printer_profiles(id) ON DELETE SET NULL,
      printer_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','completed','cancelled','failed')),
      is_reprint INTEGER NOT NULL DEFAULT 0,
      total_labels INTEGER NOT NULL DEFAULT 0,
      copies INTEGER NOT NULL DEFAULT 1,
      stock_movement_id TEXT,
      purchase_id TEXT,
      error_message TEXT,
      operator_id TEXT,
      operator_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS label_print_job_items (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL REFERENCES label_print_jobs(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      sku TEXT NOT NULL,
      barcode TEXT,
      size TEXT,
      color TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      pending_item_id TEXT
    );
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_label_pending_status ON label_pending_items(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_label_pending_product ON label_pending_items(product_id, status);
    CREATE INDEX IF NOT EXISTS idx_label_pending_source ON label_pending_items(source_type, source_id);
    CREATE INDEX IF NOT EXISTS idx_label_notifications_status ON label_notifications(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_label_jobs_created ON label_print_jobs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_label_job_items_product ON label_print_job_items(product_id);
  `);

  seedDefaults(db);
}

function seedDefaults(db: Database.Database) {
  const paperCount = (db.prepare("SELECT COUNT(*) AS c FROM label_paper_profiles").get() as { c: number }).c;
  if (paperCount === 0) {
    const insertPaper = db.prepare(`
      INSERT INTO label_paper_profiles (
        id, name, kind, unit, page_width_mm, page_height_mm, label_width_mm, label_height_mm,
        columns, rows, margin_top_mm, margin_right_mm, margin_bottom_mm, margin_left_mm,
        gap_x_mm, gap_y_mm, safe_margin_mm, orientation, feed_direction, start_position,
        hole_enabled, hole_x_mm, hole_y_mm, hole_diameter_mm, cut_area_margin_mm, is_default
      ) VALUES (
        @id, @name, @kind, 'mm', @page_width_mm, @page_height_mm, @label_width_mm, @label_height_mm,
        @columns, @rows, @margin_top_mm, @margin_right_mm, @margin_bottom_mm, @margin_left_mm,
        @gap_x_mm, @gap_y_mm, @safe_margin_mm, @orientation, @feed_direction, 1,
        @hole_enabled, @hole_x_mm, @hole_y_mm, @hole_diameter_mm, @cut_area_margin_mm, @is_default
      )
    `);
    const profiles = [
      {
        id: "paper-roll-1col-50x30", name: "Bobina 1 Coluna 50×30 mm", kind: "roll_1col",
        page_width_mm: 54, page_height_mm: 34, label_width_mm: 50, label_height_mm: 30,
        columns: 1, rows: 1, margin_top_mm: 2, margin_right_mm: 2, margin_bottom_mm: 2, margin_left_mm: 2,
        gap_x_mm: 0, gap_y_mm: 2, safe_margin_mm: 1.5, orientation: "landscape", feed_direction: "top_to_bottom",
        hole_enabled: 0, hole_x_mm: 0, hole_y_mm: 0, hole_diameter_mm: 4, cut_area_margin_mm: 0, is_default: 0
      },
      {
        id: "paper-roll-2col-40x25", name: "Bobina 2 Colunas 40×25 mm", kind: "roll_2col",
        page_width_mm: 86, page_height_mm: 29, label_width_mm: 40, label_height_mm: 25,
        columns: 2, rows: 1, margin_top_mm: 2, margin_right_mm: 2, margin_bottom_mm: 2, margin_left_mm: 2,
        gap_x_mm: 2, gap_y_mm: 2, safe_margin_mm: 1.5, orientation: "landscape", feed_direction: "top_to_bottom",
        hole_enabled: 0, hole_x_mm: 0, hole_y_mm: 0, hole_diameter_mm: 4, cut_area_margin_mm: 0, is_default: 1
      },
      {
        id: "paper-roll-3col-33x22", name: "Bobina 3 Colunas 33×22 mm", kind: "roll_multi",
        page_width_mm: 107, page_height_mm: 26, label_width_mm: 33, label_height_mm: 22,
        columns: 3, rows: 1, margin_top_mm: 2, margin_right_mm: 2, margin_bottom_mm: 2, margin_left_mm: 2,
        gap_x_mm: 2, gap_y_mm: 2, safe_margin_mm: 1.2, orientation: "landscape", feed_direction: "top_to_bottom",
        hole_enabled: 0, hole_x_mm: 0, hole_y_mm: 0, hole_diameter_mm: 4, cut_area_margin_mm: 0, is_default: 0
      },
      {
        id: "paper-roll-cont-80", name: "Bobina Contínua 80 mm", kind: "roll_continuous",
        page_width_mm: 80, page_height_mm: 40, label_width_mm: 76, label_height_mm: 36,
        columns: 1, rows: 1, margin_top_mm: 2, margin_right_mm: 2, margin_bottom_mm: 2, margin_left_mm: 2,
        gap_x_mm: 0, gap_y_mm: 2, safe_margin_mm: 1.5, orientation: "landscape", feed_direction: "top_to_bottom",
        hole_enabled: 0, hole_x_mm: 0, hole_y_mm: 0, hole_diameter_mm: 4, cut_area_margin_mm: 0, is_default: 0
      },
      {
        id: "paper-a4-3x7", name: "Folha A4 (3×7 · 63,5×38,1 mm)", kind: "sheet_a4",
        page_width_mm: 210, page_height_mm: 297, label_width_mm: 63.5, label_height_mm: 38.1,
        columns: 3, rows: 7, margin_top_mm: 15.1, margin_right_mm: 7.2, margin_bottom_mm: 15.1, margin_left_mm: 7.2,
        gap_x_mm: 2.5, gap_y_mm: 0, safe_margin_mm: 2, orientation: "portrait", feed_direction: "top_to_bottom",
        hole_enabled: 0, hole_x_mm: 0, hole_y_mm: 0, hole_diameter_mm: 4, cut_area_margin_mm: 0, is_default: 0
      },
      {
        id: "paper-a5-2x4", name: "Folha A5 (2×4 · 65×45 mm)", kind: "sheet_a5",
        page_width_mm: 148, page_height_mm: 210, label_width_mm: 65, label_height_mm: 45,
        columns: 2, rows: 4, margin_top_mm: 10, margin_right_mm: 7, margin_bottom_mm: 10, margin_left_mm: 7,
        gap_x_mm: 4, gap_y_mm: 3, safe_margin_mm: 2, orientation: "portrait", feed_direction: "top_to_bottom",
        hole_enabled: 0, hole_x_mm: 0, hole_y_mm: 0, hole_diameter_mm: 4, cut_area_margin_mm: 0, is_default: 0
      },
      {
        id: "paper-letter-3x10", name: "Folha Carta (3×10 · 66,7×25,4 mm)", kind: "sheet_letter",
        page_width_mm: 215.9, page_height_mm: 279.4, label_width_mm: 66.7, label_height_mm: 25.4,
        columns: 3, rows: 10, margin_top_mm: 12.7, margin_right_mm: 4.8, margin_bottom_mm: 12.7, margin_left_mm: 4.8,
        gap_x_mm: 3.1, gap_y_mm: 0, safe_margin_mm: 1.5, orientation: "portrait", feed_direction: "top_to_bottom",
        hole_enabled: 0, hole_x_mm: 0, hole_y_mm: 0, hole_diameter_mm: 4, cut_area_margin_mm: 0, is_default: 0
      },
      {
        id: "paper-hangtag-45x85", name: "Etiqueta Suspensa / Tag 45×85 mm", kind: "hangtag",
        page_width_mm: 49, page_height_mm: 89, label_width_mm: 45, label_height_mm: 85,
        columns: 1, rows: 1, margin_top_mm: 2, margin_right_mm: 2, margin_bottom_mm: 2, margin_left_mm: 2,
        gap_x_mm: 0, gap_y_mm: 2, safe_margin_mm: 2, orientation: "portrait", feed_direction: "top_to_bottom",
        hole_enabled: 1, hole_x_mm: 22.5, hole_y_mm: 6, hole_diameter_mm: 4.5, cut_area_margin_mm: 1, is_default: 0
      }
    ];
    for (const p of profiles) insertPaper.run(p);
  }

  const tplCount = (db.prepare("SELECT COUNT(*) AS c FROM label_templates").get() as { c: number }).c;
  if (tplCount === 0) {
    const insertTpl = db.prepare(`
      INSERT INTO label_templates (
        id, name, description, category, width_mm, height_mm, paper_profile_id,
        elements_json, settings_json, is_favorite, is_default, is_system, current_version, created_by
      ) VALUES (
        @id, @name, @description, @category, @width_mm, @height_mm, @paper_profile_id,
        @elements_json, @settings_json, @is_favorite, @is_default, 1, 1, 'Sistema'
      )
    `);
    const starterTemplates = buildStarterTemplates();
    for (const t of starterTemplates) {
      insertTpl.run(t);
      db.prepare(`
        INSERT INTO label_template_versions (id, template_id, version_number, name, width_mm, height_mm, elements_json, settings_json, change_note, created_by)
        VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'Versão inicial do sistema', 'Sistema')
      `).run(randomUUID(), t.id, t.name, t.width_mm, t.height_mm, t.elements_json, t.settings_json);
    }
  }

  const ruleExists = db.prepare("SELECT id FROM label_automation_rules WHERE id='default'").get();
  if (!ruleExists) {
    db.prepare(`
      INSERT INTO label_automation_rules (
        id, auto_generate_pending, notifications_enabled, quantity_mode, custom_quantity,
        replenishment_mode, new_variant_mode, price_change_mode, default_template_id,
        default_printer_profile_id, default_priority, category_rules_json
      ) VALUES ('default', 1, 1, 'per_unit', 1, 'always_per_unit', 'auto_pending', 'flag_outdated', 'tpl-vestuario-40x25', NULL, 5, '{}')
    `).run();
  }
}

function buildStarterTemplates() {
  const baseSettings = JSON.stringify({ backgroundColor: "#ffffff", gridMm: 1, snapToGrid: true, snapToElements: true, safeMarginMm: 1.5 });
  return [
    {
      id: "tpl-vestuario-40x25",
      name: "Vestuário Padrão (40×25 mm)",
      description: "Etiqueta compacta com marca, nome, tamanho, cor, preço e código de barras.",
      category: "Vestuário",
      width_mm: 40,
      height_mm: 25,
      paper_profile_id: "paper-roll-2col-40x25",
      is_favorite: 1,
      is_default: 1,
      settings_json: baseSettings,
      elements_json: JSON.stringify([
        { id: "el-1", type: "dynamic_text", name: "Loja", x: 1.5, y: 1.2, width: 22, height: 3.2, rotation: 0, locked: false, visible: true, zIndex: 1, variableKey: "company.name", text: "{{company.name}}", fontFamily: "Arial", fontSize: 6.5, fontWeight: "700", fontStyle: "normal", textAlign: "left", color: "#132030", backgroundColor: "transparent" },
        { id: "el-2", type: "size", name: "Tamanho", x: 25, y: 1.2, width: 13.5, height: 4.5, rotation: 0, locked: false, visible: true, zIndex: 2, variableKey: "product.size", text: "TAM: {{product.size}}", fontFamily: "Arial", fontSize: 7.5, fontWeight: "800", fontStyle: "normal", textAlign: "right", color: "#132030", backgroundColor: "transparent" },
        { id: "el-3", type: "dynamic_text", name: "Produto", x: 1.5, y: 4.8, width: 37, height: 4, rotation: 0, locked: false, visible: true, zIndex: 3, variableKey: "product.name", text: "{{product.name}}", fontFamily: "Arial", fontSize: 7.5, fontWeight: "700", fontStyle: "normal", textAlign: "left", color: "#111111", backgroundColor: "transparent" },
        { id: "el-4", type: "color", name: "Cor / Ref", x: 1.5, y: 8.8, width: 20, height: 3.2, rotation: 0, locked: false, visible: true, zIndex: 4, variableKey: "product.color", text: "{{product.color}}", fontFamily: "Arial", fontSize: 6, fontWeight: "400", fontStyle: "normal", textAlign: "left", color: "#475569", backgroundColor: "transparent" },
        { id: "el-5", type: "price", name: "Preço", x: 20, y: 8.3, width: 18.5, height: 5, rotation: 0, locked: false, visible: true, zIndex: 5, variableKey: "product.price", text: "{{product.price}}", format: "currency", fontFamily: "Arial", fontSize: 9.5, fontWeight: "800", fontStyle: "normal", textAlign: "right", color: "#111111", backgroundColor: "transparent" },
        { id: "el-6", type: "barcode", name: "Código de Barras", x: 1.5, y: 13.2, width: 37, height: 10.5, rotation: 0, locked: false, visible: true, zIndex: 6, variableKey: "product.barcode_or_sku", barcodeFormat: "CODE128", showBarcodeText: true, barcodeHeightMm: 7.5, barcodeMarginMm: 0.5, color: "#111111", backgroundColor: "#ffffff" }
      ])
    },
    {
      id: "tpl-hangtag-45x85",
      name: "Tag Suspensa Vestuário (45×85 mm)",
      description: "Etiqueta suspensa vertical com furo superior, logotipo, variação e código de barras.",
      category: "Etiquetas suspensas",
      width_mm: 45,
      height_mm: 85,
      paper_profile_id: "paper-hangtag-45x85",
      is_favorite: 1,
      is_default: 0,
      settings_json: baseSettings,
      elements_json: JSON.stringify([
        { id: "ht-1", type: "border", name: "Borda Tag", x: 2, y: 2, width: 41, height: 81, rotation: 0, locked: false, visible: true, zIndex: 1, strokeColor: "#cbd5e1", strokeWidth: 0.3, borderRadius: 2, backgroundColor: "transparent" },
        { id: "ht-2", type: "dynamic_text", name: "Marca/Loja", x: 4, y: 12, width: 37, height: 6, rotation: 0, locked: false, visible: true, zIndex: 2, variableKey: "company.name", text: "{{company.name}}", fontFamily: "Manrope", fontSize: 11, fontWeight: "800", fontStyle: "normal", textAlign: "center", color: "#182e49", backgroundColor: "transparent" },
        { id: "ht-3", type: "divider", name: "Divisória", x: 5, y: 20, width: 35, height: 0.4, rotation: 0, locked: false, visible: true, zIndex: 3, strokeColor: "#182e49", strokeWidth: 0.35 },
        { id: "ht-4", type: "dynamic_text", name: "Produto", x: 4, y: 23, width: 37, height: 10, rotation: 0, locked: false, visible: true, zIndex: 4, variableKey: "product.name", text: "{{product.name}}", fontFamily: "Arial", fontSize: 9, fontWeight: "700", fontStyle: "normal", textAlign: "center", color: "#111111", backgroundColor: "transparent" },
        { id: "ht-5", type: "reference", name: "Referência", x: 4, y: 34, width: 37, height: 4, rotation: 0, locked: false, visible: true, zIndex: 5, variableKey: "product.sku", text: "REF: {{product.sku}}", fontFamily: "Arial", fontSize: 7, fontWeight: "500", fontStyle: "normal", textAlign: "center", color: "#475569", backgroundColor: "transparent" },
        { id: "ht-6", type: "size", name: "Tamanho", x: 6, y: 40, width: 16, height: 9, rotation: 0, locked: false, visible: true, zIndex: 6, variableKey: "product.size", text: "{{product.size}}", fontFamily: "Arial", fontSize: 13, fontWeight: "800", fontStyle: "normal", textAlign: "center", color: "#182e49", backgroundColor: "#eaf1f8" },
        { id: "ht-7", type: "color", name: "Cor", x: 23, y: 40, width: 16, height: 9, rotation: 0, locked: false, visible: true, zIndex: 7, variableKey: "product.color", text: "{{product.color}}", fontFamily: "Arial", fontSize: 8, fontWeight: "600", fontStyle: "normal", textAlign: "center", color: "#132030", backgroundColor: "#f8fafc" },
        { id: "ht-8", type: "price", name: "Preço", x: 4, y: 53, width: 37, height: 9, rotation: 0, locked: false, visible: true, zIndex: 8, variableKey: "product.price", text: "{{product.price}}", format: "currency", fontFamily: "Arial", fontSize: 14, fontWeight: "800", fontStyle: "normal", textAlign: "center", color: "#111111", backgroundColor: "transparent" },
        { id: "ht-9", type: "barcode", name: "Código de Barras", x: 4, y: 65, width: 37, height: 15, rotation: 0, locked: false, visible: true, zIndex: 9, variableKey: "product.barcode_or_sku", barcodeFormat: "CODE128", showBarcodeText: true, barcodeHeightMm: 10.5, barcodeMarginMm: 0.5, color: "#111111", backgroundColor: "#ffffff" }
      ])
    },
    {
      id: "tpl-preco-50x30",
      name: "Preço & Gôndola (50×30 mm)",
      description: "Etiqueta de preço com destaque para valor e código de barras.",
      category: "Preço",
      width_mm: 50,
      height_mm: 30,
      paper_profile_id: "paper-roll-1col-50x30",
      is_favorite: 0,
      is_default: 0,
      settings_json: baseSettings,
      elements_json: JSON.stringify([
        { id: "pr-1", type: "dynamic_text", name: "Produto", x: 2, y: 2, width: 46, height: 5.5, rotation: 0, locked: false, visible: true, zIndex: 1, variableKey: "product.name", text: "{{product.name}}", fontFamily: "Arial", fontSize: 8.5, fontWeight: "700", fontStyle: "normal", textAlign: "left", color: "#111111", backgroundColor: "transparent" },
        { id: "pr-2", type: "price", name: "Preço", x: 2, y: 8.5, width: 46, height: 8.5, rotation: 0, locked: false, visible: true, zIndex: 2, variableKey: "product.price", text: "{{product.price}}", format: "currency", fontFamily: "Arial", fontSize: 15, fontWeight: "800", fontStyle: "normal", textAlign: "left", color: "#182e49", backgroundColor: "transparent" },
        { id: "pr-3", type: "barcode", name: "Código de Barras", x: 2, y: 17.5, width: 46, height: 10.5, rotation: 0, locked: false, visible: true, zIndex: 3, variableKey: "product.barcode_or_sku", barcodeFormat: "CODE128", showBarcodeText: true, barcodeHeightMm: 7.5, barcodeMarginMm: 0.5, color: "#111111", backgroundColor: "#ffffff" }
      ])
    },
    {
      id: "tpl-promocao-50x30",
      name: "Promoção Destaque (50×30 mm)",
      description: "Etiqueta promocional com faixa de oferta, preço anterior e preço promocional.",
      category: "Promoção",
      width_mm: 50,
      height_mm: 30,
      paper_profile_id: "paper-roll-1col-50x30",
      is_favorite: 0,
      is_default: 0,
      settings_json: baseSettings,
      elements_json: JSON.stringify([
        { id: "pm-1", type: "rect", name: "Faixa Oferta", x: 0, y: 0, width: 50, height: 6, rotation: 0, locked: false, visible: true, zIndex: 1, backgroundColor: "#b53440", strokeColor: "#b53440", strokeWidth: 0 },
        { id: "pm-2", type: "text", name: "Título", x: 2, y: 1, width: 46, height: 4, rotation: 0, locked: false, visible: true, zIndex: 2, text: "OFERTA ESPECIAL", fontFamily: "Arial", fontSize: 8, fontWeight: "800", fontStyle: "normal", textAlign: "center", color: "#ffffff", backgroundColor: "transparent" },
        { id: "pm-3", type: "dynamic_text", name: "Produto", x: 2, y: 7, width: 46, height: 4.5, rotation: 0, locked: false, visible: true, zIndex: 3, variableKey: "product.name", text: "{{product.name}}", fontFamily: "Arial", fontSize: 8, fontWeight: "700", fontStyle: "normal", textAlign: "left", color: "#111111", backgroundColor: "transparent" },
        { id: "pm-4", type: "promo_price", name: "Preço Promo", x: 2, y: 12, width: 28, height: 7, rotation: 0, locked: false, visible: true, zIndex: 4, variableKey: "product.promo_price", text: "{{product.promo_price}}", format: "currency", fontFamily: "Arial", fontSize: 13, fontWeight: "800", fontStyle: "normal", textAlign: "left", color: "#b53440", backgroundColor: "transparent" },
        { id: "pm-5", type: "barcode", name: "Código", x: 2, y: 19.5, width: 46, height: 9, rotation: 0, locked: false, visible: true, zIndex: 5, variableKey: "product.barcode_or_sku", barcodeFormat: "CODE128", showBarcodeText: true, barcodeHeightMm: 6.5, barcodeMarginMm: 0.5, color: "#111111", backgroundColor: "#ffffff" }
      ])
    },
    {
      id: "tpl-supermercado-40x25",
      name: "Supermercado / Varejo (40×25 mm)",
      description: "Etiqueta para varejo alimentar com unidade, validade e código de barras.",
      category: "Supermercado",
      width_mm: 40,
      height_mm: 25,
      paper_profile_id: "paper-roll-2col-40x25",
      is_favorite: 0,
      is_default: 0,
      settings_json: baseSettings,
      elements_json: JSON.stringify([
        { id: "sm-1", type: "dynamic_text", name: "Produto", x: 1.5, y: 1.5, width: 37, height: 4.5, rotation: 0, locked: false, visible: true, zIndex: 1, variableKey: "product.name", text: "{{product.name}}", fontFamily: "Arial", fontSize: 7.5, fontWeight: "700", fontStyle: "normal", textAlign: "left", color: "#111111", backgroundColor: "transparent" },
        { id: "sm-2", type: "expiry", name: "Validade", x: 1.5, y: 6.5, width: 20, height: 3.5, rotation: 0, locked: false, visible: true, zIndex: 2, variableKey: "stock.expiry_date", text: "VAL: {{stock.expiry_date}}", fontFamily: "Arial", fontSize: 6, fontWeight: "600", fontStyle: "normal", textAlign: "left", color: "#475569", backgroundColor: "transparent" },
        { id: "sm-3", type: "price", name: "Preço", x: 20, y: 6, width: 18.5, height: 5.5, rotation: 0, locked: false, visible: true, zIndex: 3, variableKey: "product.price", text: "{{product.price}}", format: "currency", fontFamily: "Arial", fontSize: 10, fontWeight: "800", fontStyle: "normal", textAlign: "right", color: "#111111", backgroundColor: "transparent" },
        { id: "sm-4", type: "barcode", name: "Código", x: 1.5, y: 12.5, width: 37, height: 11, rotation: 0, locked: false, visible: true, zIndex: 4, variableKey: "product.barcode_or_sku", barcodeFormat: "CODE128", showBarcodeText: true, barcodeHeightMm: 8, barcodeMarginMm: 0.5, color: "#111111", backgroundColor: "#ffffff" }
      ])
    },
    {
      id: "tpl-barcode-33x22",
      name: "Código de Barras Compacto (33×22 mm)",
      description: "Etiqueta 3 colunas focada em SKU, preço e código de barras.",
      category: "Código de barras",
      width_mm: 33,
      height_mm: 22,
      paper_profile_id: "paper-roll-3col-33x22",
      is_favorite: 0,
      is_default: 0,
      settings_json: baseSettings,
      elements_json: JSON.stringify([
        { id: "bc-1", type: "dynamic_text", name: "Nome", x: 1.2, y: 1.2, width: 30.6, height: 3.8, rotation: 0, locked: false, visible: true, zIndex: 1, variableKey: "product.name", text: "{{product.name}}", fontFamily: "Arial", fontSize: 6.2, fontWeight: "700", fontStyle: "normal", textAlign: "left", color: "#111111", backgroundColor: "transparent" },
        { id: "bc-2", type: "price", name: "Preço", x: 1.2, y: 5.2, width: 30.6, height: 4.5, rotation: 0, locked: false, visible: true, zIndex: 2, variableKey: "product.price", text: "{{product.price}}", format: "currency", fontFamily: "Arial", fontSize: 8.5, fontWeight: "800", fontStyle: "normal", textAlign: "left", color: "#111111", backgroundColor: "transparent" },
        { id: "bc-3", type: "barcode", name: "Código", x: 1.2, y: 10.2, width: 30.6, height: 10.5, rotation: 0, locked: false, visible: true, zIndex: 3, variableKey: "product.barcode_or_sku", barcodeFormat: "CODE128", showBarcodeText: true, barcodeHeightMm: 7.5, barcodeMarginMm: 0.3, color: "#111111", backgroundColor: "#ffffff" }
      ])
    },
    {
      id: "tpl-validade-50x30",
      name: "Validade & Lote (50×30 mm)",
      description: "Controle de lote, data de recebimento e validade.",
      category: "Validade",
      width_mm: 50,
      height_mm: 30,
      paper_profile_id: "paper-roll-1col-50x30",
      is_favorite: 0,
      is_default: 0,
      settings_json: baseSettings,
      elements_json: JSON.stringify([
        { id: "vl-1", type: "dynamic_text", name: "Produto", x: 2, y: 2, width: 46, height: 5, rotation: 0, locked: false, visible: true, zIndex: 1, variableKey: "product.name", text: "{{product.name}}", fontFamily: "Arial", fontSize: 8.5, fontWeight: "700", fontStyle: "normal", textAlign: "left", color: "#111111", backgroundColor: "transparent" },
        { id: "vl-2", type: "dynamic_text", name: "Recebimento", x: 2, y: 8, width: 46, height: 4, rotation: 0, locked: false, visible: true, zIndex: 2, variableKey: "stock.received_date", text: "RECEB.: {{stock.received_date}}", fontFamily: "Arial", fontSize: 7, fontWeight: "500", fontStyle: "normal", textAlign: "left", color: "#475569", backgroundColor: "transparent" },
        { id: "vl-3", type: "expiry", name: "Validade", x: 2, y: 13, width: 46, height: 6, rotation: 0, locked: false, visible: true, zIndex: 3, variableKey: "stock.expiry_date", text: "VALIDADE: {{stock.expiry_date}}", fontFamily: "Arial", fontSize: 9.5, fontWeight: "800", fontStyle: "normal", textAlign: "left", color: "#b53440", backgroundColor: "transparent" },
        { id: "vl-4", type: "barcode", name: "SKU", x: 2, y: 19.5, width: 46, height: 9, rotation: 0, locked: false, visible: true, zIndex: 4, variableKey: "product.sku", barcodeFormat: "CODE128", showBarcodeText: true, barcodeHeightMm: 6.5, barcodeMarginMm: 0.5, color: "#111111", backgroundColor: "#ffffff" }
      ])
    },
    {
      id: "tpl-estoque-qr-50x30",
      name: "Identificação & Estoque QR (50×30 mm)",
      description: "Etiqueta com QR Code para inventário rápido, SKU e variação.",
      category: "Estoque",
      width_mm: 50,
      height_mm: 30,
      paper_profile_id: "paper-roll-1col-50x30",
      is_favorite: 0,
      is_default: 0,
      settings_json: baseSettings,
      elements_json: JSON.stringify([
        { id: "eq-1", type: "qrcode", name: "QR Code SKU", x: 2, y: 3, width: 22, height: 22, rotation: 0, locked: false, visible: true, zIndex: 1, variableKey: "product.sku", color: "#111111", backgroundColor: "#ffffff" },
        { id: "eq-2", type: "dynamic_text", name: "Produto", x: 26, y: 3, width: 22, height: 7, rotation: 0, locked: false, visible: true, zIndex: 2, variableKey: "product.name", text: "{{product.name}}", fontFamily: "Arial", fontSize: 7.5, fontWeight: "700", fontStyle: "normal", textAlign: "left", color: "#111111", backgroundColor: "transparent" },
        { id: "eq-3", type: "reference", name: "SKU", x: 26, y: 11, width: 22, height: 4, rotation: 0, locked: false, visible: true, zIndex: 3, variableKey: "product.sku", text: "SKU: {{product.sku}}", fontFamily: "Arial", fontSize: 6.5, fontWeight: "600", fontStyle: "normal", textAlign: "left", color: "#475569", backgroundColor: "transparent" },
        { id: "eq-4", type: "size", name: "Tam/Cor", x: 26, y: 16, width: 22, height: 4, rotation: 0, locked: false, visible: true, zIndex: 4, variableKey: "product.size", text: "{{product.size}} · {{product.color}}", fontFamily: "Arial", fontSize: 6.5, fontWeight: "700", fontStyle: "normal", textAlign: "left", color: "#182e49", backgroundColor: "transparent" },
        { id: "eq-5", type: "price", name: "Preço", x: 26, y: 21, width: 22, height: 6, rotation: 0, locked: false, visible: true, zIndex: 5, variableKey: "product.price", text: "{{product.price}}", format: "currency", fontFamily: "Arial", fontSize: 9.5, fontWeight: "800", fontStyle: "normal", textAlign: "left", color: "#111111", backgroundColor: "transparent" }
      ])
    }
  ];
}
