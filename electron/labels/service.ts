import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import type {
  LabelAutomationRule,
  LabelCalibration,
  LabelNotification,
  LabelPaperProfile,
  LabelPendingItem,
  LabelPrintJob,
  LabelPrintJobItem,
  LabelPrinterProfile,
  LabelStockEventInput,
  LabelTemplate,
  LabelTemplateVersion,
  PendingStatus
} from "./types";

type OperatorInfo = { id: string; name: string; role: "admin" | "manager" | "operator" };

export function createLabelService(db: Database.Database) {
  // Recover any interrupted print jobs left in 'pending' or 'sent' state from an unexpected shutdown
  const recoverInterruptedJobs = () => {
    const stale = db
      .prepare("SELECT id FROM label_print_jobs WHERE status IN ('pending','sent') AND datetime(created_at) < datetime('now', '-5 minutes')")
      .all() as Array<{ id: string }>;
    if (stale.length > 0) {
      db.prepare(
        "UPDATE label_print_jobs SET status='failed', error_message='Operação interrompida antes da confirmação.' WHERE status IN ('pending','sent') AND datetime(created_at) < datetime('now', '-5 minutes')"
      ).run();
    }
    return stale.length;
  };

  recoverInterruptedJobs();

  const getAutomationRules = (): LabelAutomationRule => {
    return db.prepare("SELECT * FROM label_automation_rules WHERE id='default'").get() as LabelAutomationRule;
  };

  const saveAutomationRules = (input: Partial<LabelAutomationRule>) => {
    const current = getAutomationRules();
    const quantityMode = ["per_unit", "per_variant", "custom", "category_rule"].includes(String(input.quantity_mode))
      ? input.quantity_mode!
      : current.quantity_mode;
    const replenishmentMode = ["always_per_unit", "only_new_or_unlabeled", "ask"].includes(String(input.replenishment_mode))
      ? input.replenishment_mode!
      : current.replenishment_mode;
    const newVariantMode = ["auto_pending", "ignore"].includes(String(input.new_variant_mode))
      ? input.new_variant_mode!
      : current.new_variant_mode;
    const priceChangeMode = ["flag_outdated", "ignore"].includes(String(input.price_change_mode))
      ? input.price_change_mode!
      : current.price_change_mode;

    const categoryRulesJson =
      typeof input.category_rules_json === "string"
        ? (() => {
            try {
              const parsed = JSON.parse(input.category_rules_json);
              return JSON.stringify(parsed && typeof parsed === "object" ? parsed : {});
            } catch {
              return current.category_rules_json;
            }
          })()
        : current.category_rules_json;

    db.prepare(`
      UPDATE label_automation_rules SET
        auto_generate_pending = ?,
        notifications_enabled = ?,
        quantity_mode = ?,
        custom_quantity = ?,
        replenishment_mode = ?,
        new_variant_mode = ?,
        price_change_mode = ?,
        default_template_id = ?,
        default_printer_profile_id = ?,
        default_priority = ?,
        category_rules_json = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = 'default'
    `).run(
      input.auto_generate_pending !== undefined ? (input.auto_generate_pending ? 1 : 0) : current.auto_generate_pending,
      input.notifications_enabled !== undefined ? (input.notifications_enabled ? 1 : 0) : current.notifications_enabled,
      quantityMode,
      Math.max(1, Math.min(10000, Math.round(Number(input.custom_quantity ?? current.custom_quantity) || 1))),
      replenishmentMode,
      newVariantMode,
      priceChangeMode,
      input.default_template_id !== undefined ? input.default_template_id || null : current.default_template_id,
      input.default_printer_profile_id !== undefined ? input.default_printer_profile_id || null : current.default_printer_profile_id,
      Math.max(1, Math.min(10, Math.round(Number(input.default_priority ?? current.default_priority) || 5))),
      categoryRulesJson
    );
    return getAutomationRules();
  };

  // --- Paper Profiles ---
  const listPaperProfiles = () =>
    db.prepare("SELECT * FROM label_paper_profiles ORDER BY is_default DESC, name ASC").all() as LabelPaperProfile[];

  const savePaperProfile = (input: Partial<LabelPaperProfile>) => {
    const name = String(input.name || "").trim();
    if (!name) throw new Error("Informe o nome do formato de etiqueta/bobina.");
    const pageW = Number(input.page_width_mm);
    const pageH = Number(input.page_height_mm);
    const labelW = Number(input.label_width_mm);
    const labelH = Number(input.label_height_mm);
    const cols = Math.max(1, Math.round(Number(input.columns ?? 1)));
    const rows = Math.max(1, Math.round(Number(input.rows ?? 1)));
    if (![pageW, pageH, labelW, labelH].every((n) => Number.isFinite(n) && n > 0)) {
      throw new Error("Informe dimensões físicas válidas em milímetros (> 0).");
    }
    const mTop = Math.max(0, Number(input.margin_top_mm ?? 2));
    const mRight = Math.max(0, Number(input.margin_right_mm ?? 2));
    const mBottom = Math.max(0, Number(input.margin_bottom_mm ?? 2));
    const mLeft = Math.max(0, Number(input.margin_left_mm ?? 2));
    const gapX = Math.max(0, Number(input.gap_x_mm ?? 2));
    const gapY = Math.max(0, Number(input.gap_y_mm ?? 2));

    const requiredW = mLeft + mRight + cols * labelW + Math.max(0, cols - 1) * gapX;
    const requiredH = mTop + mBottom + rows * labelH + Math.max(0, rows - 1) * gapY;
    if (requiredW > pageW + 0.5 || requiredH > pageH + 0.5) {
      throw new Error(
        `Sobreposição ou estouro de página: o conjunto ocupa ${requiredW.toFixed(1)}×${requiredH.toFixed(1)} mm, maior que a página ${pageW.toFixed(1)}×${pageH.toFixed(1)} mm.`
      );
    }

    const id = input.id?.trim() || randomUUID();
    const existing = db.prepare("SELECT id FROM label_paper_profiles WHERE id=?").get(id);
    const tx = db.transaction(() => {
      if (input.is_default) {
        db.prepare("UPDATE label_paper_profiles SET is_default=0").run();
      }
      const data = {
        id,
        name: name.slice(0, 120),
        kind: input.kind || "custom",
        page_width_mm: pageW,
        page_height_mm: pageH,
        label_width_mm: labelW,
        label_height_mm: labelH,
        columns: cols,
        rows: rows,
        margin_top_mm: mTop,
        margin_right_mm: mRight,
        margin_bottom_mm: mBottom,
        margin_left_mm: mLeft,
        gap_x_mm: gapX,
        gap_y_mm: gapY,
        safe_margin_mm: Math.max(0, Number(input.safe_margin_mm ?? 1.5)),
        orientation: input.orientation === "landscape" ? "landscape" : "portrait",
        feed_direction: input.feed_direction || "top_to_bottom",
        start_position: Math.max(1, Math.min(cols * rows, Math.round(Number(input.start_position ?? 1)))),
        hole_enabled: input.hole_enabled ? 1 : 0,
        hole_x_mm: Math.max(0, Number(input.hole_x_mm ?? 0)),
        hole_y_mm: Math.max(0, Number(input.hole_y_mm ?? 0)),
        hole_diameter_mm: Math.max(1, Number(input.hole_diameter_mm ?? 4)),
        cut_area_margin_mm: Math.max(0, Number(input.cut_area_margin_mm ?? 0)),
        is_default: input.is_default ? 1 : 0
      };
      if (existing) {
        db.prepare(`
          UPDATE label_paper_profiles SET
            name=@name, kind=@kind, page_width_mm=@page_width_mm, page_height_mm=@page_height_mm,
            label_width_mm=@label_width_mm, label_height_mm=@label_height_mm, columns=@columns, rows=@rows,
            margin_top_mm=@margin_top_mm, margin_right_mm=@margin_right_mm, margin_bottom_mm=@margin_bottom_mm,
            margin_left_mm=@margin_left_mm, gap_x_mm=@gap_x_mm, gap_y_mm=@gap_y_mm, safe_margin_mm=@safe_margin_mm,
            orientation=@orientation, feed_direction=@feed_direction, start_position=@start_position,
            hole_enabled=@hole_enabled, hole_x_mm=@hole_x_mm, hole_y_mm=@hole_y_mm,
            hole_diameter_mm=@hole_diameter_mm, cut_area_margin_mm=@cut_area_margin_mm, is_default=@is_default,
            updated_at=CURRENT_TIMESTAMP
          WHERE id=@id
        `).run(data);
      } else {
        db.prepare(`
          INSERT INTO label_paper_profiles (
            id, name, kind, unit, page_width_mm, page_height_mm, label_width_mm, label_height_mm,
            columns, rows, margin_top_mm, margin_right_mm, margin_bottom_mm, margin_left_mm,
            gap_x_mm, gap_y_mm, safe_margin_mm, orientation, feed_direction, start_position,
            hole_enabled, hole_x_mm, hole_y_mm, hole_diameter_mm, cut_area_margin_mm, is_default
          ) VALUES (
            @id, @name, @kind, 'mm', @page_width_mm, @page_height_mm, @label_width_mm, @label_height_mm,
            @columns, @rows, @margin_top_mm, @margin_right_mm, @margin_bottom_mm, @margin_left_mm,
            @gap_x_mm, @gap_y_mm, @safe_margin_mm, @orientation, @feed_direction, @start_position,
            @hole_enabled, @hole_x_mm, @hole_y_mm, @hole_diameter_mm, @cut_area_margin_mm, @is_default
          )
        `).run(data);
      }
    });
    tx();
    return db.prepare("SELECT * FROM label_paper_profiles WHERE id=?").get(id) as LabelPaperProfile;
  };

  const deletePaperProfile = (id: string) => {
    const profile = db.prepare("SELECT * FROM label_paper_profiles WHERE id=?").get(id) as LabelPaperProfile | undefined;
    if (!profile) throw new Error("Formato não encontrado.");
    if (profile.is_default) throw new Error("Não é possível excluir o formato padrão. Defina outro padrão primeiro.");
    db.prepare("DELETE FROM label_paper_profiles WHERE id=?").run(id);
    return { success: true };
  };

  // --- Templates & Versions ---
  const listTemplates = () =>
    db.prepare("SELECT * FROM label_templates ORDER BY is_default DESC, is_favorite DESC, datetime(updated_at) DESC").all() as LabelTemplate[];

  const getTemplateVersions = (templateId: string) =>
    db.prepare("SELECT * FROM label_template_versions WHERE template_id=? ORDER BY version_number DESC LIMIT 30").all(templateId) as LabelTemplateVersion[];

  const saveTemplate = (
    input: Partial<LabelTemplate> & { createVersion?: boolean; changeNote?: string },
    operator?: OperatorInfo
  ) => {
    const name = String(input.name || "").trim();
    if (!name) throw new Error("Informe o nome do modelo de etiqueta.");
    const widthMm = Number(input.width_mm ?? 40);
    const heightMm = Number(input.height_mm ?? 25);
    if (!Number.isFinite(widthMm) || widthMm <= 0 || !Number.isFinite(heightMm) || heightMm <= 0) {
      throw new Error("Dimensões do modelo devem ser maiores que zero.");
    }
    let elementsJson = "[]";
    if (typeof input.elements_json === "string") {
      const parsed = JSON.parse(input.elements_json);
      if (!Array.isArray(parsed)) throw new Error("Estrutura de elementos inválida.");
      elementsJson = JSON.stringify(parsed);
    }
    let settingsJson = "{}";
    if (typeof input.settings_json === "string") {
      const parsed = JSON.parse(input.settings_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        settingsJson = JSON.stringify(parsed);
      }
    }

    const id = input.id?.trim() || randomUUID();
    const existing = db.prepare("SELECT * FROM label_templates WHERE id=?").get(id) as LabelTemplate | undefined;

    const tx = db.transaction(() => {
      if (input.is_default) {
        db.prepare("UPDATE label_templates SET is_default=0").run();
      }
      if (existing) {
        const nextVersion = input.createVersion ? existing.current_version + 1 : existing.current_version;
        db.prepare(`
          UPDATE label_templates SET
            name=?, description=?, category=?, width_mm=?, height_mm=?, paper_profile_id=?,
            elements_json=?, settings_json=?, is_favorite=?, is_default=?, current_version=?,
            updated_at=CURRENT_TIMESTAMP
          WHERE id=?
        `).run(
          name.slice(0, 120),
          input.description ?? existing.description,
          String(input.category || existing.category || "Produtos").slice(0, 60),
          widthMm,
          heightMm,
          input.paper_profile_id !== undefined ? input.paper_profile_id || null : existing.paper_profile_id,
          input.elements_json !== undefined ? elementsJson : existing.elements_json,
          input.settings_json !== undefined ? settingsJson : existing.settings_json,
          input.is_favorite !== undefined ? (input.is_favorite ? 1 : 0) : existing.is_favorite,
          input.is_default !== undefined ? (input.is_default ? 1 : 0) : existing.is_default,
          nextVersion,
          id
        );
        if (input.createVersion) {
          db.prepare(`
            INSERT INTO label_template_versions (id, template_id, version_number, name, width_mm, height_mm, elements_json, settings_json, change_note, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            randomUUID(),
            id,
            nextVersion,
            name.slice(0, 120),
            widthMm,
            heightMm,
            input.elements_json !== undefined ? elementsJson : existing.elements_json,
            input.settings_json !== undefined ? settingsJson : existing.settings_json,
            input.changeNote || "Atualização de modelo",
            operator?.name || "Operador"
          );
        }
      } else {
        db.prepare(`
          INSERT INTO label_templates (
            id, name, description, category, width_mm, height_mm, paper_profile_id,
            elements_json, settings_json, is_favorite, is_default, is_system, current_version, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?)
        `).run(
          id,
          name.slice(0, 120),
          input.description || null,
          String(input.category || "Produtos").slice(0, 60),
          widthMm,
          heightMm,
          input.paper_profile_id || null,
          elementsJson,
          settingsJson,
          input.is_favorite ? 1 : 0,
          input.is_default ? 1 : 0,
          operator?.name || "Operador"
        );
        db.prepare(`
          INSERT INTO label_template_versions (id, template_id, version_number, name, width_mm, height_mm, elements_json, settings_json, change_note, created_by)
          VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          randomUUID(),
          id,
          name.slice(0, 120),
          widthMm,
          heightMm,
          elementsJson,
          settingsJson,
          input.changeNote || "Criação do modelo",
          operator?.name || "Operador"
        );
      }
    });
    tx();
    return db.prepare("SELECT * FROM label_templates WHERE id=?").get(id) as LabelTemplate;
  };

  const duplicateTemplate = (id: string, operator?: OperatorInfo) => {
    const source = db.prepare("SELECT * FROM label_templates WHERE id=?").get(id) as LabelTemplate | undefined;
    if (!source) throw new Error("Modelo não encontrado.");
    return saveTemplate(
      {
        name: `${source.name} (Cópia)`,
        description: source.description,
        category: source.category,
        width_mm: source.width_mm,
        height_mm: source.height_mm,
        paper_profile_id: source.paper_profile_id,
        elements_json: source.elements_json,
        settings_json: source.settings_json,
        is_favorite: 0,
        is_default: 0,
        changeNote: `Duplicado de "${source.name}"`
      },
      operator
    );
  };

  const deleteTemplate = (id: string) => {
    const tpl = db.prepare("SELECT * FROM label_templates WHERE id=?").get(id) as LabelTemplate | undefined;
    if (!tpl) throw new Error("Modelo não encontrado.");
    if (tpl.is_default) throw new Error("Defina outro modelo como padrão antes de excluir este.");
    db.prepare("DELETE FROM label_templates WHERE id=?").run(id);
    return { success: true };
  };

  const importTemplatePayload = (rawJson: string, operator?: OperatorInfo) => {
    let parsed: any;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      throw new Error("Arquivo de modelo inválido (JSON malformado).");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Formato de modelo incompatível.");
    }
    // Validate strictly — never evaluate or execute any script fields
    const name = String(parsed.name || "Modelo Importado").trim().slice(0, 120);
    const widthMm = Number(parsed.width_mm);
    const heightMm = Number(parsed.height_mm);
    if (!Number.isFinite(widthMm) || widthMm <= 0 || widthMm > 500 || !Number.isFinite(heightMm) || heightMm <= 0 || heightMm > 500) {
      throw new Error("Dimensões do modelo importado são inválidas.");
    }
    const elements = Array.isArray(parsed.elements)
      ? parsed.elements
      : typeof parsed.elements_json === "string"
        ? JSON.parse(parsed.elements_json)
        : null;
    if (!Array.isArray(elements)) {
      throw new Error("O modelo importado não contém elementos válidos.");
    }
    const sanitizedElements = elements.map((el: any, idx: number) => ({
      id: typeof el.id === "string" ? el.id.slice(0, 64) : `imp-${idx + 1}`,
      type: typeof el.type === "string" ? el.type.slice(0, 32) : "text",
      name: typeof el.name === "string" ? el.name.slice(0, 80) : `Elemento ${idx + 1}`,
      x: Number(el.x) || 0,
      y: Number(el.y) || 0,
      width: Math.max(0.5, Number(el.width) || 10),
      height: Math.max(0.2, Number(el.height) || 5),
      rotation: Number(el.rotation) || 0,
      locked: Boolean(el.locked),
      visible: el.visible !== false,
      zIndex: Number(el.zIndex) || idx + 1,
      text: typeof el.text === "string" ? el.text.slice(0, 2000) : undefined,
      variableKey: typeof el.variableKey === "string" ? el.variableKey.slice(0, 80) : undefined,
      format: typeof el.format === "string" ? el.format.slice(0, 40) : undefined,
      fontFamily: typeof el.fontFamily === "string" ? el.fontFamily.slice(0, 60) : "Arial",
      fontSize: Number(el.fontSize) || 8,
      fontWeight: typeof el.fontWeight === "string" ? el.fontWeight : "400",
      fontStyle: typeof el.fontStyle === "string" ? el.fontStyle : "normal",
      textAlign: typeof el.textAlign === "string" ? el.textAlign : "left",
      color: typeof el.color === "string" ? el.color.slice(0, 32) : "#111111",
      backgroundColor: typeof el.backgroundColor === "string" ? el.backgroundColor.slice(0, 32) : "transparent",
      strokeColor: typeof el.strokeColor === "string" ? el.strokeColor.slice(0, 32) : undefined,
      strokeWidth: Number.isFinite(Number(el.strokeWidth)) ? Number(el.strokeWidth) : undefined,
      borderRadius: Number.isFinite(Number(el.borderRadius)) ? Number(el.borderRadius) : undefined,
      opacity: Number.isFinite(Number(el.opacity)) ? Number(el.opacity) : 1,
      barcodeFormat: typeof el.barcodeFormat === "string" ? el.barcodeFormat : undefined,
      showBarcodeText: el.showBarcodeText !== false,
      barcodeHeightMm: Number.isFinite(Number(el.barcodeHeightMm)) ? Number(el.barcodeHeightMm) : undefined,
      barcodeMarginMm: Number.isFinite(Number(el.barcodeMarginMm)) ? Number(el.barcodeMarginMm) : undefined,
      imageDataUrl: typeof el.imageDataUrl === "string" && el.imageDataUrl.startsWith("data:image/") ? el.imageDataUrl : undefined,
      groupId: typeof el.groupId === "string" ? el.groupId.slice(0, 64) : undefined
    }));
    const settings = parsed.settings && typeof parsed.settings === "object" ? parsed.settings : {};
    return saveTemplate(
      {
        name,
        description: typeof parsed.description === "string" ? parsed.description.slice(0, 300) : "Importado de arquivo",
        category: typeof parsed.category === "string" ? parsed.category.slice(0, 60) : "Personalizados",
        width_mm: widthMm,
        height_mm: heightMm,
        elements_json: JSON.stringify(sanitizedElements),
        settings_json: JSON.stringify(settings),
        changeNote: "Importado de arquivo JSON"
      },
      operator
    );
  };

  // --- Printer Profiles & Calibrations ---
  const listPrinterProfiles = () =>
    db.prepare("SELECT * FROM label_printer_profiles ORDER BY is_default DESC, name ASC").all() as LabelPrinterProfile[];

  const savePrinterProfile = (input: Partial<LabelPrinterProfile>) => {
    const name = String(input.name || "").trim();
    if (!name) throw new Error("Informe o nome do perfil de impressora.");
    const id = input.id?.trim() || randomUUID();
    const existing = db.prepare("SELECT id FROM label_printer_profiles WHERE id=?").get(id);
    const tx = db.transaction(() => {
      if (input.is_default) db.prepare("UPDATE label_printer_profiles SET is_default=0").run();
      const data = {
        id,
        name: name.slice(0, 120),
        device_name: String(input.device_name || "").slice(0, 250),
        printer_type: ["thermal", "label", "standard"].includes(String(input.printer_type)) ? input.printer_type! : "label",
        dpi: Math.max(72, Math.min(1200, Math.round(Number(input.dpi ?? 203)))),
        copies_default: Math.max(1, Math.min(1000, Math.round(Number(input.copies_default ?? 1)))),
        orientation: input.orientation === "landscape" ? "landscape" : "portrait",
        paper_profile_id: input.paper_profile_id || null,
        speed: input.speed !== undefined && input.speed !== null ? Number(input.speed) : null,
        density: input.density !== undefined && input.density !== null ? Number(input.density) : null,
        scale_percent: Math.max(25, Math.min(200, Number(input.scale_percent ?? 100))),
        offset_x_mm: Number(input.offset_x_mm ?? 0) || 0,
        offset_y_mm: Number(input.offset_y_mm ?? 0) || 0,
        margin_top_mm: Math.max(0, Number(input.margin_top_mm ?? 0) || 0),
        margin_left_mm: Math.max(0, Number(input.margin_left_mm ?? 0) || 0),
        silent_print: input.silent_print ? 1 : 0,
        is_default: input.is_default ? 1 : 0
      };
      if (existing) {
        db.prepare(`
          UPDATE label_printer_profiles SET
            name=@name, device_name=@device_name, printer_type=@printer_type, dpi=@dpi,
            copies_default=@copies_default, orientation=@orientation, paper_profile_id=@paper_profile_id,
            speed=@speed, density=@density, scale_percent=@scale_percent, offset_x_mm=@offset_x_mm,
            offset_y_mm=@offset_y_mm, margin_top_mm=@margin_top_mm, margin_left_mm=@margin_left_mm,
            silent_print=@silent_print, is_default=@is_default, updated_at=CURRENT_TIMESTAMP
          WHERE id=@id
        `).run(data);
      } else {
        db.prepare(`
          INSERT INTO label_printer_profiles (
            id, name, device_name, printer_type, dpi, copies_default, orientation, paper_profile_id,
            speed, density, scale_percent, offset_x_mm, offset_y_mm, margin_top_mm, margin_left_mm,
            silent_print, is_default
          ) VALUES (
            @id, @name, @device_name, @printer_type, @dpi, @copies_default, @orientation, @paper_profile_id,
            @speed, @density, @scale_percent, @offset_x_mm, @offset_y_mm, @margin_top_mm, @margin_left_mm,
            @silent_print, @is_default
          )
        `).run(data);
      }
    });
    tx();
    return db.prepare("SELECT * FROM label_printer_profiles WHERE id=?").get(id) as LabelPrinterProfile;
  };

  const deletePrinterProfile = (id: string) => {
    const profile = db.prepare("SELECT * FROM label_printer_profiles WHERE id=?").get(id) as LabelPrinterProfile | undefined;
    if (!profile) throw new Error("Perfil de impressora não encontrado.");
    if (profile.is_default) throw new Error("Não é possível excluir o perfil padrão. Defina outro perfil como padrão primeiro.");
    db.prepare("DELETE FROM label_printer_profiles WHERE id=?").run(id);
    return { success: true };
  };

  const listCalibrations = () =>
    db.prepare("SELECT * FROM label_calibrations ORDER BY datetime(updated_at) DESC").all() as LabelCalibration[];

  const saveCalibration = (input: Partial<LabelCalibration>, operator?: OperatorInfo) => {
    if (!input.printer_profile_id) throw new Error("Selecione um perfil de impressora.");
    const printerExists = db.prepare("SELECT id FROM label_printer_profiles WHERE id=?").get(input.printer_profile_id);
    if (!printerExists) throw new Error("Perfil de impressora não encontrado.");
    const paperProfileId = input.paper_profile_id || null;
    // Upsert determinístico: um registro por (impressora, formato), atualizando também quando o id não é enviado.
    const existingById = input.id?.trim()
      ? (db.prepare("SELECT id FROM label_calibrations WHERE id=?").get(input.id.trim()) as { id: string } | undefined)
      : undefined;
    const existingByPair = existingById
      ? undefined
      : (db
          .prepare("SELECT id FROM label_calibrations WHERE printer_profile_id=? AND COALESCE(paper_profile_id,'') = COALESCE(?, '')")
          .get(input.printer_profile_id, paperProfileId) as { id: string } | undefined);
    const id = existingById?.id || existingByPair?.id || randomUUID();
    const values = [
      paperProfileId,
      Number(input.offset_x_mm ?? 0) || 0,
      Number(input.offset_y_mm ?? 0) || 0,
      Math.max(0.5, Math.min(2, Number(input.scale_x ?? 1) || 1)),
      Math.max(0.5, Math.min(2, Number(input.scale_y ?? 1) || 1)),
      Math.max(1, Math.min(15, Math.round(Number(input.darkness ?? 8) || 8))),
      input.notes || null,
      operator?.name || null
    ] as const;
    if (existingById || existingByPair) {
      db.prepare(`
        UPDATE label_calibrations SET
          paper_profile_id=?, offset_x_mm=?, offset_y_mm=?, scale_x=?, scale_y=?, darkness=?, notes=?, updated_by=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=?
      `).run(...values, id);
    } else {
      db.prepare(`
        INSERT INTO label_calibrations (id, printer_profile_id, paper_profile_id, offset_x_mm, offset_y_mm, scale_x, scale_y, darkness, notes, updated_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, input.printer_profile_id, ...values);
    }
    return db.prepare("SELECT * FROM label_calibrations WHERE id=?").get(id) as LabelCalibration;
  };

  // --- Stock Events & Smart Automation ---
  const resolveTemplateForCategory = (category: string, rules: LabelAutomationRule): string | null => {
    try {
      const catRules = JSON.parse(rules.category_rules_json || "{}");
      if (catRules && catRules[category]?.templateId) return catRules[category].templateId;
    } catch {
      // ignore invalid JSON
    }
    if (rules.default_template_id) return rules.default_template_id;
    const def = db.prepare("SELECT id FROM label_templates WHERE is_default=1 LIMIT 1").get() as { id: string } | undefined;
    return def?.id || null;
  };

  const calculateQuantityToPrint = (
    product: any,
    event: LabelStockEventInput,
    rules: LabelAutomationRule
  ): number => {
    const qtyReceived = Math.max(1, Math.round(Number(event.quantityReceived ?? 1)));
    let mode = rules.quantity_mode;
    let customQty = rules.custom_quantity;

    try {
      const catRules = JSON.parse(rules.category_rules_json || "{}");
      if (catRules && catRules[product.category]) {
        if (catRules[product.category].quantityMode) mode = catRules[product.category].quantityMode;
        if (catRules[product.category].customQuantity) customQty = Number(catRules[product.category].customQuantity) || customQty;
      }
    } catch {
      // ignore
    }

    if (event.eventType === "PRODUCT_PRICE_UPDATED") {
      // For price updates, default to current stock (at least 1)
      return Math.max(1, Math.round(Number(product.stock || 1)));
    }
    if (mode === "per_variant") return 1;
    if (mode === "custom") return Math.max(1, Math.round(customQty));
    return qtyReceived;
  };

  const upsertSourceNotification = (
    sourceType: string,
    sourceId: string,
    eventKey: string,
    title: string,
    rules: LabelAutomationRule
  ) => {
    if (!rules.notifications_enabled) return;
    const agg = db
      .prepare(
        "SELECT COALESCE(SUM(quantity_to_print), 0) AS total_labels, COUNT(*) AS products_count FROM label_pending_items WHERE source_type=? AND source_id=? AND status IN ('pending','outdated_price')"
      )
      .get(sourceType, sourceId) as { total_labels: number; products_count: number };
    if (agg.total_labels <= 0) return;

    const notifKey = `${sourceType}:${sourceId}`;
    const existing = db.prepare("SELECT id FROM label_notifications WHERE event_key=?").get(notifKey) as { id: string } | undefined;
    const message = `${title} Existem ${agg.total_labels} etiqueta(s) pendente(s) de impressão (${agg.products_count} item(ns)).`;

    if (existing) {
      db.prepare(
        "UPDATE label_notifications SET title=?, message=?, total_labels=?, products_count=?, status='unread', updated_at=CURRENT_TIMESTAMP WHERE id=?"
      ).run(title, message, agg.total_labels, agg.products_count, existing.id);
    } else {
      db.prepare(`
        INSERT INTO label_notifications (id, event_key, source_type, source_id, title, message, total_labels, products_count, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unread')
      `).run(randomUUID(), notifKey, sourceType, sourceId, title, message, agg.total_labels, agg.products_count);
    }
  };

  const processStockEvent = (event: LabelStockEventInput) => {
    const rules = getAutomationRules();
    if (!rules.auto_generate_pending) return { created: false, skippedReason: "automation_disabled" };

    const eventKey = `${event.eventType}:${event.sourceType}:${event.sourceId}:${event.productId}`;
    const alreadyLinked = db.prepare("SELECT id, pending_item_id FROM label_stock_event_links WHERE event_key=?").get(eventKey) as
      | { id: string; pending_item_id: string | null }
      | undefined;
    if (alreadyLinked) {
      return { created: false, idempotentHit: true, pendingItemId: alreadyLinked.pending_item_id };
    }

    const product = db.prepare("SELECT * FROM products WHERE id=?").get(event.productId) as any;
    if (!product || product.active !== 1) return { created: false, skippedReason: "product_inactive_or_missing" };

    // Check price update rules
    if (event.eventType === "PRODUCT_PRICE_UPDATED") {
      if (rules.price_change_mode === "ignore") return { created: false, skippedReason: "price_change_ignored" };
      // Check if product was ever printed before
      const printedBefore = db
        .prepare("SELECT COUNT(*) AS c FROM label_print_job_items WHERE product_id=?")
        .get(product.id) as { c: number };
      if (printedBefore.c === 0) {
        return { created: false, skippedReason: "no_previous_labels_printed" };
      }
    }

    // Check replenishment rules for stock increases on existing products
    if (event.eventType === "STOCK_QUANTITY_INCREASED" || event.eventType === "STOCK_ENTRY_CONFIRMED") {
      const hasPrintedOrPending = db
        .prepare(
          "SELECT (SELECT COUNT(*) FROM label_print_job_items WHERE product_id=?) + (SELECT COUNT(*) FROM label_pending_items WHERE product_id=? AND status='pending') AS c"
        )
        .get(product.id, product.id) as { c: number };
      if (rules.replenishment_mode === "only_new_or_unlabeled" && hasPrintedOrPending.c > 0) {
        return { created: false, skippedReason: "already_labeled_replenishment_rule" };
      }
    }

    if (
      (event.eventType === "PRODUCT_VARIANT_CREATED" || event.eventType === "PRODUCT_VARIANT_UPDATED") &&
      rules.new_variant_mode === "ignore"
    ) {
      return { created: false, skippedReason: "new_variant_ignored" };
    }

    const qtyReceived = Math.max(0, Number(event.quantityReceived ?? (product.stock || 1)));
    const qtyToPrint = calculateQuantityToPrint(product, event, rules);
    const templateId = resolveTemplateForCategory(product.category || "Geral", rules);
    const pendingStatus: PendingStatus = event.eventType === "PRODUCT_PRICE_UPDATED" ? "outdated_price" : "pending";
    const variantKey = [product.size, product.color].filter(Boolean).join(" / ") || null;

    const reasonMap: Record<string, string> = {
      PRODUCT_CREATED: "Novo produto cadastrado",
      PRODUCT_VARIANT_CREATED: "Nova variação cadastrada",
      STOCK_ENTRY_CREATED: "Entrada de estoque registrada",
      STOCK_ENTRY_CONFIRMED: event.reason || "Nova mercadoria recebida",
      STOCK_QUANTITY_INCREASED: event.reason || "Reposição de estoque",
      PRODUCT_PRICE_UPDATED: `Preço alterado (${Number(event.oldPrice ?? 0).toFixed(2)} → ${Number(event.newPrice ?? product.price).toFixed(2)})`,
      PRODUCT_BARCODE_UPDATED: "Código de barras atualizado",
      PRODUCT_VARIANT_UPDATED: "Variação atualizada"
    };

    const pendingId = randomUUID();
    db.prepare(`
      INSERT INTO label_pending_items (
        id, product_id, product_name, sku, barcode, reference, category, size, color, variant_key,
        quantity_received, quantity_to_print, reason, event_type, source_type, source_id, event_key,
        template_id, status, priority, user_id, user_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      pendingId,
      product.id,
      product.name,
      product.sku,
      product.barcode || null,
      product.reference || null,
      product.category || "Geral",
      product.size || null,
      product.color || null,
      variantKey,
      qtyReceived,
      qtyToPrint,
      event.reason || reasonMap[event.eventType] || "Pendência automática",
      event.eventType,
      event.sourceType,
      event.sourceId,
      eventKey,
      templateId,
      pendingStatus,
      rules.default_priority,
      event.userId || null,
      event.userName || null
    );

    db.prepare(`
      INSERT INTO label_stock_event_links (id, event_key, event_type, source_type, source_id, product_id, pending_item_id, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      eventKey,
      event.eventType,
      event.sourceType,
      event.sourceId,
      product.id,
      pendingId,
      JSON.stringify({ qtyReceived, qtyToPrint, oldPrice: event.oldPrice, newPrice: event.newPrice })
    );

    const notifTitle =
      event.eventType === "STOCK_ENTRY_CONFIRMED"
        ? "Nova mercadoria recebida."
        : event.eventType === "PRODUCT_PRICE_UPDATED"
          ? "Preço atualizado — etiquetas desatualizadas."
          : event.eventType === "PRODUCT_CREATED"
            ? "Novo produto cadastrado."
            : "Nova movimentação de estoque.";

    upsertSourceNotification(event.sourceType, event.sourceId, eventKey, notifTitle, rules);
    return { created: true, pendingItemId: pendingId, quantityToPrint: qtyToPrint };
  };

  const cancelSourcePendingItems = (sourceType: string, sourceId: string) => {
    db.prepare(
      "UPDATE label_pending_items SET status='cancelled', resolved_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE source_type=? AND source_id=? AND status IN ('pending','postponed')"
    ).run(sourceType, sourceId);
    db.prepare(
      "UPDATE label_notifications SET status='resolved', updated_at=CURRENT_TIMESTAMP WHERE source_type=? AND source_id=? AND status IN ('unread','read','postponed')"
    ).run(sourceType, sourceId);
    return { success: true };
  };

  // --- Pending Center ---
  const listPendingItems = (filters?: {
    status?: string;
    search?: string;
    category?: string;
    size?: string;
    color?: string;
    fromDate?: string;
    toDate?: string;
    user?: string;
  }) => {
    const clauses: string[] = ["1=1"];
    const params: any[] = [];
    if (filters?.status && filters.status !== "all") {
      clauses.push("status = ?");
      params.push(filters.status);
    }
    if (filters?.category && filters.category !== "all") {
      clauses.push("category = ?");
      params.push(filters.category);
    }
    if (filters?.size && filters.size !== "all") {
      clauses.push("size = ?");
      params.push(filters.size);
    }
    if (filters?.color && filters.color !== "all") {
      clauses.push("color = ?");
      params.push(filters.color);
    }
    if (filters?.fromDate) {
      clauses.push("date(created_at) >= date(?)");
      params.push(filters.fromDate);
    }
    if (filters?.toDate) {
      clauses.push("date(created_at) <= date(?)");
      params.push(filters.toDate);
    }
    if (filters?.user) {
      clauses.push("LOWER(COALESCE(user_name,'')) LIKE ?");
      params.push(`%${filters.user.toLowerCase()}%`);
    }
    if (filters?.search?.trim()) {
      const term = `%${filters.search.trim().toLowerCase()}%`;
      clauses.push("(LOWER(product_name) LIKE ? OR LOWER(sku) LIKE ? OR LOWER(COALESCE(barcode,'')) LIKE ? OR LOWER(COALESCE(reference,'')) LIKE ?)");
      params.push(term, term, term, term);
    }
    return db
      .prepare(`SELECT * FROM label_pending_items WHERE ${clauses.join(" AND ")} ORDER BY priority ASC, datetime(created_at) DESC LIMIT 500`)
      .all(...params) as LabelPendingItem[];
  };

  const updatePendingItem = (
    id: string,
    patch: { status?: PendingStatus; quantity_to_print?: number; template_id?: string | null; postponed_until?: string | null }
  ) => {
    const item = db.prepare("SELECT * FROM label_pending_items WHERE id=?").get(id) as LabelPendingItem | undefined;
    if (!item) throw new Error("Item pendente não encontrado.");
    const nextStatus = patch.status || item.status;
    const nextQty =
      patch.quantity_to_print !== undefined
        ? Math.max(1, Math.min(10000, Math.round(Number(patch.quantity_to_print))))
        : item.quantity_to_print;
    const resolvedAt = ["printed", "ignored", "cancelled"].includes(nextStatus) ? new Date().toISOString() : null;
    db.prepare(`
      UPDATE label_pending_items SET
        status=?, quantity_to_print=?, template_id=?, postponed_until=?, resolved_at=COALESCE(?, resolved_at), updated_at=CURRENT_TIMESTAMP
      WHERE id=?
    `).run(
      nextStatus,
      nextQty,
      patch.template_id !== undefined ? patch.template_id : item.template_id,
      patch.postponed_until !== undefined ? patch.postponed_until : item.postponed_until,
      resolvedAt,
      id
    );
    if (["printed", "ignored", "cancelled"].includes(nextStatus)) {
      const remaining = (
        db
          .prepare("SELECT COUNT(*) AS c FROM label_pending_items WHERE source_type=? AND source_id=? AND status IN ('pending','outdated_price')")
          .get(item.source_type, item.source_id) as { c: number }
      ).c;
      if (remaining === 0) {
        db.prepare("UPDATE label_notifications SET status='resolved', updated_at=CURRENT_TIMESTAMP WHERE source_type=? AND source_id=?").run(
          item.source_type,
          item.source_id
        );
      }
    }
    return db.prepare("SELECT * FROM label_pending_items WHERE id=?").get(id) as LabelPendingItem;
  };

  // --- Notifications ---
  const listNotifications = (includeResolved = false) => {
    const sql = includeResolved
      ? "SELECT * FROM label_notifications ORDER BY datetime(created_at) DESC LIMIT 100"
      : "SELECT * FROM label_notifications WHERE status IN ('unread','read','postponed') ORDER BY datetime(created_at) DESC LIMIT 50";
    return db.prepare(sql).all() as LabelNotification[];
  };

  const updateNotificationStatus = (id: string, status: LabelNotification["status"]) => {
    const notif = db.prepare("SELECT * FROM label_notifications WHERE id=?").get(id) as LabelNotification | undefined;
    if (!notif) throw new Error("Notificação não encontrada.");
    const tx = db.transaction(() => {
      db.prepare("UPDATE label_notifications SET status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(status, id);
      if (status === "ignored") {
        db.prepare(
          "UPDATE label_pending_items SET status='ignored', resolved_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE source_type=? AND source_id=? AND status IN ('pending','postponed','outdated_price')"
        ).run(notif.source_type, notif.source_id);
      } else if (status === "postponed") {
        db.prepare(
          "UPDATE label_pending_items SET status='postponed', updated_at=CURRENT_TIMESTAMP WHERE source_type=? AND source_id=? AND status='pending'"
        ).run(notif.source_type, notif.source_id);
      }
    });
    tx();
    return db.prepare("SELECT * FROM label_notifications WHERE id=?").get(id) as LabelNotification;
  };

  // --- Print Jobs & History ---
  const createPrintJob = (
    input: {
      templateId: string | null;
      templateName: string;
      paperProfileId: string | null;
      printerProfileId: string | null;
      printerName: string;
      copies?: number;
      isReprint?: boolean;
      stockMovementId?: string | null;
      purchaseId?: string | null;
      items: Array<{
        productId: string;
        productName: string;
        sku: string;
        barcode?: string | null;
        size?: string | null;
        color?: string | null;
        quantity: number;
        unitPrice: number;
        pendingItemId?: string | null;
      }>;
    },
    operator?: OperatorInfo
  ) => {
    if (!input.items?.length) throw new Error("Nenhum item selecionado para impressão.");
    const jobId = randomUUID();
    const copies = Math.max(1, Math.min(500, Math.round(Number(input.copies ?? 1))));
    const totalLabels = input.items.reduce((sum, it) => sum + Math.max(1, Math.round(it.quantity)), 0) * copies;

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO label_print_jobs (
          id, template_id, template_name, paper_profile_id, printer_profile_id, printer_name,
          status, is_reprint, total_labels, copies, stock_movement_id, purchase_id, operator_id, operator_name
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)
      `).run(
        jobId,
        input.templateId || null,
        input.templateName || "Modelo Padrão",
        input.paperProfileId || null,
        input.printerProfileId || null,
        input.printerName || "",
        input.isReprint ? 1 : 0,
        totalLabels,
        copies,
        input.stockMovementId || null,
        input.purchaseId || null,
        operator?.id || null,
        operator?.name || null
      );

      const insertItem = db.prepare(`
        INSERT INTO label_print_job_items (
          id, job_id, product_id, product_name, sku, barcode, size, color, quantity, unit_price, pending_item_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const it of input.items) {
        insertItem.run(
          randomUUID(),
          jobId,
          it.productId,
          it.productName,
          it.sku,
          it.barcode || null,
          it.size || null,
          it.color || null,
          Math.max(1, Math.round(it.quantity)),
          Number(it.unitPrice || 0),
          it.pendingItemId || null
        );
      }
    });
    tx();
    return db.prepare("SELECT * FROM label_print_jobs WHERE id=?").get(jobId) as LabelPrintJob;
  };

  const updatePrintJobStatus = (
    jobId: string,
    status: LabelPrintJob["status"],
    errorMessage?: string | null
  ) => {
    const job = db.prepare("SELECT * FROM label_print_jobs WHERE id=?").get(jobId) as LabelPrintJob | undefined;
    if (!job) throw new Error("Trabalho de impressão não encontrado.");
    const tx = db.transaction(() => {
      const completedAt = status === "completed" ? new Date().toISOString() : null;
      db.prepare("UPDATE label_print_jobs SET status=?, error_message=?, completed_at=COALESCE(?, completed_at) WHERE id=?").run(
        status,
        errorMessage || null,
        completedAt,
        jobId
      );

      const jobItems = db.prepare("SELECT * FROM label_print_job_items WHERE job_id=?").all(jobId) as LabelPrintJobItem[];
      for (const ji of jobItems) {
        if (!ji.pending_item_id) continue;
        if (status === "completed") {
          updatePendingItem(ji.pending_item_id, { status: "printed" });
        } else if (status === "failed") {
          updatePendingItem(ji.pending_item_id, { status: "failed" });
        } else if (status === "cancelled") {
          updatePendingItem(ji.pending_item_id, { status: "cancelled" });
        }
      }
    });
    tx();
    return db.prepare("SELECT * FROM label_print_jobs WHERE id=?").get(jobId) as LabelPrintJob;
  };

  const listPrintJobs = (limit = 150) =>
    db.prepare("SELECT * FROM label_print_jobs ORDER BY datetime(created_at) DESC LIMIT ?").all(Math.min(500, limit)) as LabelPrintJob[];

  const getPrintJobItems = (jobId: string) =>
    db.prepare("SELECT * FROM label_print_job_items WHERE job_id=? ORDER BY rowid ASC").all(jobId) as LabelPrintJobItem[];

  return {
    getAutomationRules,
    saveAutomationRules,
    listPaperProfiles,
    savePaperProfile,
    deletePaperProfile,
    listTemplates,
    getTemplateVersions,
    saveTemplate,
    duplicateTemplate,
    deleteTemplate,
    importTemplatePayload,
    listPrinterProfiles,
    savePrinterProfile,
    deletePrinterProfile,
    listCalibrations,
    saveCalibration,
    processStockEvent,
    cancelSourcePendingItems,
    listPendingItems,
    updatePendingItem,
    listNotifications,
    updateNotificationStatus,
    createPrintJob,
    updatePrintJobStatus,
    listPrintJobs,
    getPrintJobItems
  };
}
