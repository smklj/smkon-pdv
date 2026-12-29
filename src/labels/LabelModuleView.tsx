import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell, Check, CheckCircle2, Clock, Copy, Download, FileImage, History,
  Layers, LayoutGrid, Package, Plus, Printer, RefreshCw, Ruler, Search,
  Settings2, Sparkles, Star, Tag, Trash2, Upload, X
} from "lucide-react";
import type { Product, StoreSettings } from "../types";
import type {
  LabelAutomationRuleRecord, LabelCalibrationRecord, LabelCanvasSettings, LabelElement, LabelNotificationRecord,
  LabelPaperProfileRecord, LabelPendingItemRecord, LabelPrintJobRecord,
  LabelPrinterProfileRecord, LabelTemplateRecord
} from "./types";
import { LabelDesigner } from "./LabelDesigner";
import { renderPrintDocumentHtml, renderSingleLabelHtml } from "./renderer";
import { analyzeReferenceLabelImage } from "./imageAssist";
import { ConfirmModal } from "../components/ConfirmModal";

const PENDING_STATUS_LABELS: Record<string, string> = {
  pending: "Pendente",
  postponed: "Adiada",
  printed: "Impressa",
  ignored: "Ignorada",
  cancelled: "Cancelada",
  failed: "Falha",
  outdated_price: "Preço desatualizado"
};

const JOB_STATUS_LABELS: Record<string, string> = {
  pending: "Pendente",
  sent: "Enviada",
  completed: "Concluída",
  cancelled: "Cancelada",
  failed: "Falha"
};

const PRINTER_TYPE_LABELS: Record<string, string> = {
  thermal: "Térmica cupom",
  label: "Etiquetas (térmica/transferência)",
  standard: "Comum (laser/jato)"
};

function pendingStatusLabel(status: string): string {
  return PENDING_STATUS_LABELS[status] || status;
}

function pendingStatusPillClass(status: string): string {
  if (status === "printed") return "pill-ok";
  if (status === "failed" || status === "outdated_price") return "pill-warn";
  return "";
}

function jobStatusLabel(status: string): string {
  return JOB_STATUS_LABELS[status] || status;
}

function jobStatusPillClass(status: string): string {
  if (status === "completed") return "pill-ok";
  if (status === "failed") return "pill-warn";
  return "";
}

const NOTIFICATION_STATUS_LABELS: Record<string, string> = {
  unread: "Não lida",
  read: "Lida",
  postponed: "Adiada",
  ignored: "Ignorada",
  resolved: "Resolvida"
};

const PAPER_KIND_LABELS: Record<string, string> = {
  roll_1col: "Bobina 1 coluna",
  roll_2col: "Bobina 2 colunas",
  roll_multi: "Bobina múltiplas colunas",
  roll_continuous: "Bobina contínua",
  sheet_a4: "Folha A4",
  sheet_a5: "Folha A5",
  sheet_letter: "Folha Carta",
  hangtag: "Etiqueta suspensa",
  card: "Cartão",
  custom: "Personalizado"
};

function printerTypeLabel(type: string): string {
  return PRINTER_TYPE_LABELS[type] || type || "—";
}

function paperKindLabel(kind: string): string {
  return PAPER_KIND_LABELS[kind] || kind || "—";
}

function notificationStatusLabel(status: string): string {
  return NOTIFICATION_STATUS_LABELS[status] || status;
}

function createDefaultCalibrationForm(printer?: LabelPrinterProfileRecord | null): CalibrationFormState {
  const scale = (printer?.scale_percent ?? 100) / 100;
  return {
    offset_x_mm: printer?.offset_x_mm ?? 0,
    offset_y_mm: printer?.offset_y_mm ?? 0,
    scale_x: scale || 1,
    scale_y: scale || 1,
    darkness: printer?.density ?? 8,
    notes: ""
  };
}

function findCalibration(
  calibrations: LabelCalibrationRecord[],
  printerProfileId: string | null | undefined,
  paperProfileId: string | null | undefined
): LabelCalibrationRecord | undefined {
  if (!printerProfileId) return undefined;
  const specific = calibrations.find(
    (c) => c.printer_profile_id === printerProfileId && (c.paper_profile_id || "") === (paperProfileId || "")
  );
  if (specific) return specific;
  if (paperProfileId) {
    return calibrations.find((c) => c.printer_profile_id === printerProfileId && !c.paper_profile_id);
  }
  return undefined;
}

function productFromJobItem(ji: any): Product {
  return {
    id: String(ji.product_id || ""),
    name: String(ji.product_name || ji.sku || "Produto"),
    sku: String(ji.sku || ""),
    barcode: ji.barcode ?? null,
    category: "Geral",
    size: ji.size ?? null,
    color: ji.color ?? null,
    price: Number(ji.unit_price) || 0,
    cost: 0,
    stock: 0,
    active: 1
  };
}

interface RawPrintApi {
  labelsPrintRaw?: (payload: {
    protocol: "zpl" | "tspl" | "tspl2";
    widthMm: number;
    heightMm: number;
    dpi?: number;
    gapMm?: number;
    printerName: string;
    storeName: string;
    productName: string;
    priceText: string;
    barcode: string;
    sku: string;
    copies?: number;
  }) => Promise<{ success: boolean; error?: string }>;
}

function createDefaultPaperForm(): Partial<LabelPaperProfileRecord> {
  return {
    name: "",
    kind: "roll_2col",
    page_width_mm: 86,
    page_height_mm: 29,
    label_width_mm: 40,
    label_height_mm: 25,
    columns: 2,
    rows: 1,
    margin_top_mm: 2,
    margin_right_mm: 2,
    margin_bottom_mm: 2,
    margin_left_mm: 2,
    gap_x_mm: 2,
    gap_y_mm: 2,
    safe_margin_mm: 1.5,
    orientation: "landscape",
    feed_direction: "top_to_bottom",
    start_position: 1,
    hole_enabled: 0,
    hole_x_mm: 20,
    hole_y_mm: 5,
    hole_diameter_mm: 4
  };
}

function createDefaultPrinterForm(): Partial<LabelPrinterProfileRecord> {
  return {
    name: "Impressora Térmica Padrão",
    device_name: "",
    printer_type: "label",
    dpi: 203,
    copies_default: 1,
    orientation: "portrait",
    paper_profile_id: null,
    scale_percent: 100,
    offset_x_mm: 0,
    offset_y_mm: 0,
    silent_print: 0,
    is_default: 0
  };
}

interface CalibrationFormState {
  offset_x_mm: number;
  offset_y_mm: number;
  scale_x: number;
  scale_y: number;
  darkness: number;
  notes: string;
}

interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
}

export type LabelSubTab =
  | "overview"
  | "designer"
  | "templates"
  | "reproduce"
  | "pending"
  | "batch"
  | "print_center"
  | "papers"
  | "automations"
  | "history";

interface Props {
  products: Product[];
  store: StoreSettings | null;
  userRole: "admin" | "manager" | "operator";
  initialTab?: LabelSubTab;
  onNotify: (msg: string) => void;
  onPendingCountChange?: (count: number) => void;
}

export function LabelModuleView({
  products,
  store,
  userRole,
  initialTab = "overview",
  onNotify,
  onPendingCountChange
}: Props) {
  const [tab, setTab] = useState<LabelSubTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reprintingJobId, setReprintingJobId] = useState<string | null>(null);

  const [templates, setTemplates] = useState<LabelTemplateRecord[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState<string>("");
  const [paperProfiles, setPaperProfiles] = useState<LabelPaperProfileRecord[]>([]);
  const [printerProfiles, setPrinterProfiles] = useState<LabelPrinterProfileRecord[]>([]);
  const [systemPrinters, setSystemPrinters] = useState<Array<{ name: string; displayName: string; isDefault: boolean }>>([]);
  const [pendingItems, setPendingItems] = useState<LabelPendingItemRecord[]>([]);
  const [notifications, setNotifications] = useState<LabelNotificationRecord[]>([]);
  const [automation, setAutomation] = useState<LabelAutomationRuleRecord | null>(null);
  const [printJobs, setPrintJobs] = useState<LabelPrintJobRecord[]>([]);
  const [calibrations, setCalibrations] = useState<LabelCalibrationRecord[]>([]);

  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const onPendingCountRef = useRef(onPendingCountChange);
  onPendingCountRef.current = onPendingCountChange;

  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);
  const requestConfirm = useCallback((req: ConfirmRequest) => setConfirmRequest(req), []);

  // Filters & Selection
  const [tplSearch, setTplSearch] = useState("");
  const [tplCategory, setTplCategory] = useState("Todas");
  const [pendingStatus, setPendingStatus] = useState<string>("pending");
  const [pendingSearch, setPendingSearch] = useState("");
  const [pendingCat, setPendingCat] = useState("all");
  const [pendingSize, setPendingSize] = useState("all");
  const [selectedPendingIds, setSelectedPendingIds] = useState<string[]>([]);
  const [selectedPrintTplId, setSelectedPrintTplId] = useState<string>("");
  const [selectedPaperId, setSelectedPaperId] = useState<string>("");
  const [selectedPrinterName, setSelectedPrinterName] = useState<string>("");
  const [previewHtml, setPreviewHtml] = useState<string>("");

  // Batch printing state
  const [batchSearch, setBatchSearch] = useState("");
  const [batchQtyMap, setBatchQtyMap] = useState<Record<string, number>>({});

  // Image reproduction state
  const [reproDataUrl, setReproDataUrl] = useState<string>("");
  const [reproName, setReproName] = useState("Etiqueta Reconstruída");
  const [reproWidthMm, setReproWidthMm] = useState(40);
  const [reproHeightMm, setReproHeightMm] = useState(25);
  const [reproOpacity, setReproOpacity] = useState(0.5);

  // Paper form state
  const [paperForm, setPaperForm] = useState<Partial<LabelPaperProfileRecord>>(createDefaultPaperForm);

  // Printer profile form
  const [printerForm, setPrinterForm] = useState<Partial<LabelPrinterProfileRecord>>(createDefaultPrinterForm);

  // Calibration form state (per printer profile + paper profile)
  const [calPrinterId, setCalPrinterId] = useState("");
  const [calPaperId, setCalPaperId] = useState("");
  const [calForm, setCalForm] = useState<CalibrationFormState>(() => createDefaultCalibrationForm(null));

  // Direct ZPL/TSPL printing state
  const [rawProtocol, setRawProtocol] = useState<"zpl" | "tspl" | "tspl2">("zpl");
  const [rawProductId, setRawProductId] = useState("");
  const [rawCopies, setRawCopies] = useState(1);

  // Debounced quantity_to_print drafts (avoid one IPC per keystroke)
  const [qtyDraft, setQtyDraft] = useState<Record<string, string>>({});
  const qtyTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // Selection refs keep refreshAll stable (no refetch loop when selection changes)
  const activeTemplateIdRef = useRef(activeTemplateId);
  activeTemplateIdRef.current = activeTemplateId;
  const selectedPaperIdRef = useRef(selectedPaperId);
  selectedPaperIdRef.current = selectedPaperId;
  const selectedPrinterNameRef = useRef(selectedPrinterName);
  selectedPrinterNameRef.current = selectedPrinterName;

  const refreshAll = useCallback(async () => {
    try {
      const [tpls, papers, printers, pend, notifs, auto, jobs, cals] = await Promise.all([
        window.smkon.labelsListTemplates(),
        window.smkon.labelsListPaperProfiles(),
        window.smkon.labelsListPrinterProfiles(),
        window.smkon.labelsListPendingItems({ status: "all" }),
        window.smkon.labelsListNotifications(false),
        window.smkon.labelsGetAutomationRules(),
        window.smkon.labelsListPrintJobs(150),
        window.smkon.labelsListCalibrations()
      ]);
      setTemplates(tpls);
      setPaperProfiles(papers);
      setPrinterProfiles(printers);
      setPendingItems(pend);
      setNotifications(notifs);
      setAutomation(auto);
      setPrintJobs(jobs);
      setCalibrations(cals);
      setError(null);

      const pendingCount = pend.filter((i: LabelPendingItemRecord) => i.status === "pending" || i.status === "outdated_price").length;
      onPendingCountRef.current?.(pendingCount);

      if (!activeTemplateIdRef.current && tpls.length) {
        const def = tpls.find((t: LabelTemplateRecord) => t.is_default) || tpls[0];
        setActiveTemplateId(def.id);
        setSelectedPrintTplId(def.id);
      }
      if (!selectedPaperIdRef.current && papers.length) {
        const defP = papers.find((p: LabelPaperProfileRecord) => p.is_default) || papers[0];
        setSelectedPaperId(defP.id);
      }
      if (userRole === "admin" || userRole === "manager") {
        window.smkon.listPrinters().then((sys) => {
          setSystemPrinters(sys);
          if (!selectedPrinterNameRef.current && sys.length) {
            const defSys = sys.find((s) => s.isDefault) || sys[0];
            setSelectedPrinterName(defSys.name);
          }
        }).catch(() => {});
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro ao carregar módulo de etiquetas.";
      setError(message);
      onNotifyRef.current?.(message);
    } finally {
      setLoading(false);
    }
  }, [userRole]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  // Default calibration printer when profiles load.
  useEffect(() => {
    if (!printerProfiles.length) {
      if (calPrinterId) setCalPrinterId("");
      return;
    }
    if (!calPrinterId || !printerProfiles.some((p) => p.id === calPrinterId)) {
      const def = printerProfiles.find((p) => p.is_default) || printerProfiles[0];
      setCalPrinterId(def.id);
    }
  }, [printerProfiles, calPrinterId]);

  useEffect(() => {
    if (calPaperId && !paperProfiles.some((p) => p.id === calPaperId)) {
      setCalPaperId("");
    }
  }, [paperProfiles, calPaperId]);

  const selectedCalibration = useMemo(
    () => findCalibration(calibrations, calPrinterId, calPaperId),
    [calibrations, calPrinterId, calPaperId]
  );

  // Load calibration fields whenever the selected pair (or its stored record) changes.
  useEffect(() => {
    if (!calPrinterId) {
      setCalForm(createDefaultCalibrationForm(null));
      return;
    }
    if (selectedCalibration) {
      setCalForm({
        offset_x_mm: selectedCalibration.offset_x_mm,
        offset_y_mm: selectedCalibration.offset_y_mm,
        scale_x: selectedCalibration.scale_x,
        scale_y: selectedCalibration.scale_y,
        darkness: selectedCalibration.darkness,
        notes: selectedCalibration.notes || ""
      });
      return;
    }
    const printer = printerProfiles.find((p) => p.id === calPrinterId) || null;
    setCalForm(createDefaultCalibrationForm(printer));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calPrinterId, calPaperId, selectedCalibration?.id, selectedCalibration?.updated_at]);

  useEffect(() => {
    const timers = qtyTimersRef.current;
    return () => {
      Object.values(timers).forEach((t) => clearTimeout(t));
    };
  }, []);

  const canManage = userRole === "admin" || userRole === "manager";
  const isAdmin = userRole === "admin";
  const rawPrintApi = (window.smkon as unknown as RawPrintApi).labelsPrintRaw;
  const printerDeleteApi = (window.smkon as unknown as {
    labelsDeletePrinterProfile?: (id: string) => Promise<{ success: boolean }>;
  }).labelsDeletePrinterProfile;

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === activeTemplateId) || templates[0] || null,
    [templates, activeTemplateId]
  );

  const printTemplate = useMemo(
    () => templates.find((t) => t.id === selectedPrintTplId) || activeTemplate,
    [templates, selectedPrintTplId, activeTemplate]
  );

  const activePaper = useMemo(
    () => paperProfiles.find((p) => p.id === selectedPaperId) || paperProfiles[0] || null,
    [paperProfiles, selectedPaperId]
  );

  const filteredPending = useMemo(() => {
    return pendingItems.filter((item) => {
      if (pendingStatus !== "all" && item.status !== pendingStatus) return false;
      if (pendingCat !== "all" && item.category !== pendingCat) return false;
      if (pendingSize !== "all" && (item.size || "") !== pendingSize) return false;
      if (pendingSearch.trim()) {
        const q = pendingSearch.toLowerCase();
        if (!`${item.product_name} ${item.sku} ${item.barcode || ""} ${item.reference || ""}`.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [pendingItems, pendingStatus, pendingCat, pendingSize, pendingSearch]);

  const totalPendingLabels = useMemo(
    () => pendingItems.filter((i) => i.status === "pending" || i.status === "outdated_price").reduce((s, i) => s + i.quantity_to_print, 0),
    [pendingItems]
  );

  const handleSaveTemplate = async (input: Partial<LabelTemplateRecord> & { createVersion?: boolean; changeNote?: string }) => {
    const saved = await window.smkon.labelsSaveTemplate(input);
    await refreshAll();
    setActiveTemplateId(saved.id);
    return saved;
  };

  const executeBatchOrPendingPrint = async (
    itemsToPrint: Array<{ product: Product; quantity: number; pendingItemId?: string | null }>,
    isReprint = false,
    exportPdfOnly = false,
    overrides?: {
      template?: LabelTemplateRecord;
      paper?: LabelPaperProfileRecord;
      printerProfile?: LabelPrinterProfileRecord | null;
      printerName?: string;
    }
  ) => {
    const tpl = overrides?.template || printTemplate;
    const paper = overrides?.paper || activePaper;
    if (!tpl || !paper) {
      onNotify("Selecione um modelo e um formato de papel.");
      return;
    }
    if (!itemsToPrint.length) {
      onNotify("Selecione ao menos um item para imprimir.");
      return;
    }
    try {
      const elements: LabelElement[] = JSON.parse(tpl.elements_json || "[]");
      const settings: LabelCanvasSettings = JSON.parse(tpl.settings_json || "{}");
      const renderedItems = itemsToPrint.map((it) => ({
        quantity: it.quantity,
        ctx: { product: it.product, store, userRole }
      }));
      const printerProf =
        overrides && "printerProfile" in overrides
          ? overrides.printerProfile ?? null
          : printerProfiles.find((p) => p.device_name === selectedPrinterName) ||
            printerProfiles.find((p) => p.is_default) ||
            null;
      const effectivePrinterName = overrides?.printerName !== undefined
        ? overrides.printerName
        : (selectedPrinterName || printerProf?.device_name || "");

      // Calibração fina por impressora + formato (offset somado ao perfil, escala multiplicada).
      const calibration = findCalibration(calibrations, printerProf?.id, paper.id);
      const baseScale = Math.max(1, Number(printerProf?.scale_percent) || 100);
      const offsetXMm = (Number(printerProf?.offset_x_mm) || 0) + (Number(calibration?.offset_x_mm) || 0);
      const offsetYMm = (Number(printerProf?.offset_y_mm) || 0) + (Number(calibration?.offset_y_mm) || 0);
      const scaleXPercent = baseScale * (Number(calibration?.scale_x) || 1);
      const scaleYPercent = baseScale * (Number(calibration?.scale_y) || 1);

      const doc = await renderPrintDocumentHtml({
        elements,
        widthMm: tpl.width_mm,
        heightMm: tpl.height_mm,
        settings,
        paper,
        items: renderedItems,
        offsetXMm,
        offsetYMm,
        scalePercent: baseScale,
        scaleXPercent,
        scaleYPercent
      });

      if (exportPdfOnly) {
        const pdfRes = await window.smkon.labelsExportPdf({
          html: doc.html,
          pageWidthMm: doc.pageWidthMm,
          pageHeightMm: doc.pageHeightMm
        });
        if (!pdfRes.canceled) onNotify(`PDF salvo em ${pdfRes.filePath}`);
        return;
      }

      const job = await window.smkon.labelsCreatePrintJob({
        templateId: tpl.id,
        templateName: tpl.name,
        paperProfileId: paper.id,
        printerProfileId: printerProf?.id || null,
        printerName: effectivePrinterName,
        copies: 1,
        isReprint,
        items: itemsToPrint.map((it) => ({
          productId: it.product.id,
          productName: it.product.name,
          sku: it.product.sku,
          barcode: it.product.barcode,
          size: it.product.size,
          color: it.product.color,
          quantity: it.quantity,
          unitPrice: it.product.price,
          pendingItemId: isReprint ? null : (it.pendingItemId || null)
        }))
      });

      const res = await window.smkon.labelsPrintHtml({
        jobId: job.id,
        html: doc.html,
        pageWidthMm: doc.pageWidthMm,
        pageHeightMm: doc.pageHeightMm,
        printerName: effectivePrinterName,
        silent: Boolean(printerProf?.silent_print && effectivePrinterName),
        copies: 1
      });

      await refreshAll();
      if (res.success) {
        onNotify(`Impressão concluída (${job.total_labels} etiquetas).`);
        setSelectedPendingIds([]);
      } else {
        onNotify(res.error || "Impressão cancelada ou falhou.");
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Falha ao processar a impressão.");
    }
  };

  const commitPendingQuantity = useCallback(async (itemId: string, raw: string) => {
    const q = Math.max(1, Math.min(5000, Math.round(Number(raw) || 1)));
    setQtyDraft((prev) => {
      if (!(itemId in prev)) return prev;
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
    try {
      const updated = await window.smkon.labelsUpdatePendingItem(itemId, { quantity_to_print: q });
      setPendingItems((prev) => prev.map((it) => (it.id === itemId ? (updated as LabelPendingItemRecord) : it)));
    } catch (err) {
      onNotifyRef.current?.(err instanceof Error ? err.message : "Erro ao atualizar quantidade de etiquetas.");
    }
  }, []);

  const handleQtyDraftChange = (itemId: string, value: string) => {
    setQtyDraft((prev) => ({ ...prev, [itemId]: value }));
    const timers = qtyTimersRef.current;
    if (timers[itemId]) clearTimeout(timers[itemId]);
    timers[itemId] = setTimeout(() => {
      delete timers[itemId];
      void commitPendingQuantity(itemId, value);
    }, 600);
  };

  const flushQtyDraft = (itemId: string) => {
    const timers = qtyTimersRef.current;
    if (timers[itemId]) {
      clearTimeout(timers[itemId]);
      delete timers[itemId];
    }
    const draft = qtyDraft[itemId];
    if (draft !== undefined) void commitPendingQuantity(itemId, draft);
  };

  const handlePreviewPendingOrBatch = async (product: Product) => {
    if (!printTemplate) return;
    const elements: LabelElement[] = JSON.parse(printTemplate.elements_json || "[]");
    const settings: LabelCanvasSettings = JSON.parse(printTemplate.settings_json || "{}");
    const html = await renderSingleLabelHtml(elements, printTemplate.width_mm, printTemplate.height_mm, settings, {
      product,
      store,
      userRole,
      seq: 1
    });
    setPreviewHtml(html);
  };

  const handlePrintSelectedPending = async (exportPdfOnly = false) => {
    const targets = filteredPending.filter((p) => selectedPendingIds.includes(p.id));
    if (!targets.length) {
      onNotify("Selecione uma ou mais pendências na lista.");
      return;
    }
    const items = targets
      .map((t) => {
        const prod = products.find((p) => p.id === t.product_id);
        if (!prod) return null;
        return { product: prod, quantity: t.quantity_to_print, pendingItemId: t.id };
      })
      .filter(Boolean) as Array<{ product: Product; quantity: number; pendingItemId: string }>;
    await executeBatchOrPendingPrint(items, false, exportPdfOnly);
  };

  const handleStartRepro = async () => {
    if (!reproDataUrl) {
      onNotify("Importe uma imagem de etiqueta primeiro.");
      return;
    }
    const detected = await analyzeReferenceLabelImage(reproDataUrl, reproWidthMm, reproHeightMm);
    const settings: LabelCanvasSettings = {
      backgroundColor: "#ffffff",
      gridMm: 1,
      snapToGrid: true,
      snapToElements: true,
      safeMarginMm: 1.5,
      referenceImage: {
        dataUrl: reproDataUrl,
        opacity: reproOpacity,
        visible: true,
        locked: true,
        x: 0,
        y: 0,
        width: reproWidthMm,
        height: reproHeightMm
      }
    };
    const saved = await handleSaveTemplate({
      name: reproName || "Etiqueta Reconstruída",
      category: "Personalizados",
      width_mm: reproWidthMm,
      height_mm: reproHeightMm,
      elements_json: JSON.stringify(detected),
      settings_json: JSON.stringify(settings),
      changeNote: "Reconstrução por imagem"
    });
    setActiveTemplateId(saved.id);
    setTab("designer");
    onNotify("Etiqueta preparada no Designer com elementos editáveis sobre a imagem de referência.");
  };

  const handleReprintJob = async (job: LabelPrintJobRecord) => {
    if (reprintingJobId) return;
    setReprintingJobId(job.id);
    try {
      const jobItems = await window.smkon.labelsGetPrintJobItems(job.id);
      if (!jobItems.length) {
        onNotify("Este trabalho não possui itens para reimprimir.");
        return;
      }
      const originalTemplate = job.template_id ? templates.find((t) => t.id === job.template_id) : undefined;
      const originalPaper = job.paper_profile_id ? paperProfiles.find((p) => p.id === job.paper_profile_id) : undefined;
      if (job.template_id && !originalTemplate) {
        onNotify("Modelo original não encontrado; usando o modelo selecionado.");
      }
      if (job.paper_profile_id && !originalPaper) {
        onNotify("Formato original não encontrado; usando o formato selecionado.");
      }
      const originalPrinter = job.printer_profile_id
        ? printerProfiles.find((p) => p.id === job.printer_profile_id) || null
        : null;
      const items = jobItems.map((ji: any) => {
        const current = products.find((p) => p.id === ji.product_id);
        return {
          product: current || productFromJobItem(ji),
          quantity: Math.max(1, Number(ji.quantity) || 1),
          pendingItemId: null
        };
      });
      await executeBatchOrPendingPrint(items, true, false, {
        template: originalTemplate || printTemplate || undefined,
        paper: originalPaper || activePaper || undefined,
        printerProfile: originalPrinter,
        printerName: job.printer_name || originalPrinter?.device_name || ""
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao reimprimir trabalho.");
    } finally {
      setReprintingJobId(null);
    }
  };

  const handleSavePrinterProfile = async () => {
    try {
      const saved = await window.smkon.labelsSavePrinterProfile(printerForm);
      await refreshAll();
      if (saved && typeof saved === "object") {
        setPrinterForm(saved as LabelPrinterProfileRecord);
        if (saved.id) setCalPrinterId(saved.id);
      }
      onNotify("Perfil de impressora salvo.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao salvar perfil de impressora.");
    }
  };

  const handleSaveCalibration = async () => {
    if (!calPrinterId) {
      onNotify("Selecione um perfil de impressora para calibrar.");
      return;
    }
    try {
      await window.smkon.labelsSaveCalibration({
        id: selectedCalibration?.id,
        printer_profile_id: calPrinterId,
        paper_profile_id: calPaperId || null,
        offset_x_mm: Number(calForm.offset_x_mm) || 0,
        offset_y_mm: Number(calForm.offset_y_mm) || 0,
        scale_x: Math.max(0.5, Math.min(2, Number(calForm.scale_x) || 1)),
        scale_y: Math.max(0.5, Math.min(2, Number(calForm.scale_y) || 1)),
        darkness: Math.max(1, Math.min(15, Math.round(Number(calForm.darkness) || 8))),
        notes: calForm.notes.trim() || null
      });
      await refreshAll();
      onNotify("Calibração salva.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao salvar calibração.");
    }
  };

  const handlePrintCalibrationTest = async () => {
    const paper = activePaper || paperProfiles[0];
    if (!paper) {
      onNotify("Cadastre um formato de papel antes de testar a calibração.");
      return;
    }
    const profile =
      (printerForm.id ? printerProfiles.find((p) => p.id === printerForm.id) : null) ||
      printerProfiles.find((p) => p.id === calPrinterId) ||
      printerProfiles.find((p) => p.is_default) ||
      null;
    const testCal = findCalibration(calibrations, profile?.id || calPrinterId, paper.id);
    const baseScale = Number(profile?.scale_percent ?? printerForm.scale_percent ?? 100) || 100;
    const calScaleAvg = testCal ? (Number(testCal.scale_x) + Number(testCal.scale_y)) / 2 : 1;
    try {
      const res = await window.smkon.labelsPrintCalibrationTest({
        pageWidthMm: paper.page_width_mm,
        pageHeightMm: paper.page_height_mm,
        labelWidthMm: paper.label_width_mm,
        labelHeightMm: paper.label_height_mm,
        offsetXMm: (Number(profile?.offset_x_mm ?? printerForm.offset_x_mm) || 0) + (Number(testCal?.offset_x_mm) || 0),
        offsetYMm: (Number(profile?.offset_y_mm ?? printerForm.offset_y_mm) || 0) + (Number(testCal?.offset_y_mm) || 0),
        scalePercent: baseScale * calScaleAvg,
        printerName: printerForm.device_name || profile?.device_name || selectedPrinterName,
        silent: Boolean(profile?.silent_print ?? printerForm.silent_print)
      });
      onNotify(res.success ? "Página de teste enviada." : res.error || "Teste não confirmado.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao imprimir teste de calibração.");
    }
  };

  const handleRawPrint = async () => {
    if (!rawPrintApi) {
      onNotify("Impressão direta ZPL/TSPL indisponível: o processo principal ainda não expõe IPC de impressão RAW.");
      return;
    }
    const prod = products.find((p) => p.id === rawProductId) || products[0];
    if (!prod) {
      onNotify("Cadastre um produto para imprimir diretamente.");
      return;
    }
    const profile =
      (printerForm.id ? printerProfiles.find((p) => p.id === printerForm.id) : null) ||
      printerProfiles.find((p) => p.id === calPrinterId) ||
      printerProfiles.find((p) => p.is_default) ||
      null;
    const paper = activePaper || paperProfiles[0];
    const printerName = printerForm.device_name || profile?.device_name || selectedPrinterName;
    if (!printerName) {
      onNotify("Selecione uma impressora para impressão direta.");
      return;
    }
    try {
      const res = await rawPrintApi({
        protocol: rawProtocol,
        widthMm: paper?.label_width_mm || 40,
        heightMm: paper?.label_height_mm || 25,
        dpi: profile?.dpi === 300 ? 300 : 203,
        gapMm: paper?.gap_y_mm ?? 2,
        printerName,
        storeName: store?.store_name || "SMKON",
        productName: prod.name,
        priceText: Number(prod.price || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
        barcode: prod.barcode || prod.sku,
        sku: prod.sku,
        copies: Math.max(1, Math.min(500, Math.round(Number(rawCopies) || 1)))
      });
      onNotify(res.success ? "Etiqueta enviada para impressão direta." : res.error || "Falha na impressão direta.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro na impressão direta.");
    }
  };

  const paperUtilization = useMemo(() => {
    const pw = Number(paperForm.page_width_mm || 1);
    const ph = Number(paperForm.page_height_mm || 1);
    const lw = Number(paperForm.label_width_mm || 0);
    const lh = Number(paperForm.label_height_mm || 0);
    const cols = Math.max(1, Number(paperForm.columns || 1));
    const rows = Math.max(1, Number(paperForm.rows || 1));
    const totalArea = pw * ph;
    const usedArea = lw * lh * cols * rows;
    return totalArea > 0 ? Math.min(100, Math.round((usedArea / totalArea) * 1000) / 10) : 0;
  }, [paperForm]);

  const navTabs: Array<{ id: LabelSubTab; label: string; icon: any; badge?: number }> = [
    { id: "overview", label: "Visão geral", icon: LayoutGrid },
    { id: "designer", label: "Designer", icon: Sparkles },
    { id: "templates", label: "Meus modelos", icon: Layers },
    { id: "reproduce", label: "Reprodução por imagem", icon: FileImage },
    { id: "pending", label: "Etiquetas pendentes", icon: Bell, badge: totalPendingLabels },
    { id: "batch", label: "Impressão em lote", icon: Package },
    { id: "print_center", label: "Central de impressão", icon: Printer },
    { id: "papers", label: "Formatos e bobinas", icon: Ruler },
    { id: "automations", label: "Automações", icon: Settings2 },
    { id: "history", label: "Histórico", icon: History }
  ];

  if (loading) {
    return <div className="content"><div className="panel" style={{ padding: 24 }}>Carregando módulo de etiquetas...</div></div>;
  }

  if (error && !templates.length && !paperProfiles.length && !printerProfiles.length) {
    return (
      <div className="content">
        <div className="panel" style={{ padding: 24 }}>
          <h3>Não foi possível carregar o módulo de etiquetas</h3>
          <p className="lbl-muted">{error}</p>
          <button
            type="button"
            className="primary"
            style={{ marginTop: 12 }}
            onClick={() => {
              setLoading(true);
              setError(null);
              void refreshAll();
            }}
          >
            <RefreshCw size={15} /> Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  return (
    <section className="content lbl-module">
      {error && (
        <div className="panel" style={{ padding: "10px 14px", marginBottom: 12, borderColor: "var(--warning)" }}>
          <strong>Erro:</strong> {error}
        </div>
      )}
      <div className="lbl-subnav">
        {navTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`lbl-subnav-btn ${tab === t.id ? "active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            <t.icon size={15} />
            <span>{t.label}</span>
            {t.badge !== undefined && t.badge > 0 && <em className="lbl-badge">{t.badge}</em>}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="lbl-section">
          <div className="stats">
            <div className="stat-card">
              <div className="stat-icon"><Bell size={18} /></div>
              <span>ETIQUETAS PENDENTES</span>
              <b>{totalPendingLabels}</b>
              <small>Aguardando impressão</small>
            </div>
            <div className="stat-card">
              <div className="stat-icon"><Layers size={18} /></div>
              <span>MODELOS DISPONÍVEIS</span>
              <b>{templates.length}</b>
              <small>Templates editáveis</small>
            </div>
            <div className="stat-card">
              <div className="stat-icon"><Ruler size={18} /></div>
              <span>FORMATOS / BOBINAS</span>
              <b>{paperProfiles.length}</b>
              <small>Perfis físicos configurados</small>
            </div>
            <div className="stat-card">
              <div className="stat-icon"><Printer size={18} /></div>
              <span>TRABALHOS RECENTES</span>
              <b>{printJobs.filter((j) => j.status === "completed").length}</b>
              <small>Impressões concluídas</small>
            </div>
          </div>

          <div className="panel" style={{ padding: 18 }}>
            <div className="panel-head">
              <div>
                <h3>Notificações automáticas de estoque</h3>
                <p>Entradas de mercadorias, novos produtos e alterações de preço detectados automaticamente.</p>
              </div>
              <button type="button" className="secondary" onClick={() => setTab("pending")}>Abrir central de pendentes</button>
            </div>
            {notifications.length === 0 ? (
              <p className="lbl-muted">Nenhuma notificação pendente no momento.</p>
            ) : (
              <div className="lbl-notif-list">
                {notifications.map((n) => (
                  <div key={n.id} className="lbl-notif-card">
                    <div>
                      <strong>{n.title}</strong>
                      <p>{n.message}</p>
                    </div>
                    <div className="lbl-notif-actions">
                      <button type="button" className="primary sm" onClick={() => setTab("pending")}>Visualizar e Imprimir</button>
                      <button
                        type="button"
                        className="secondary sm"
                        onClick={async () => {
                          await window.smkon.labelsUpdateNotificationStatus(n.id, "postponed");
                          await refreshAll();
                          onNotify("Impressão adiada.");
                        }}
                      >
                        <Clock size={13} /> Adiar
                      </button>
                      <button
                        type="button"
                        className="secondary sm"
                        onClick={() => {
                          requestConfirm({
                            title: "Ignorar notificação",
                            message: "Ignorar esta pendência de etiquetas?",
                            confirmLabel: "Ignorar",
                            danger: true,
                            onConfirm: async () => {
                              await window.smkon.labelsUpdateNotificationStatus(n.id, "ignored");
                              await refreshAll();
                              onNotify("Pendência ignorada.");
                            }
                          });
                        }}
                      >
                        <X size={13} /> Ignorar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "designer" && activeTemplate && (
        <LabelDesigner
          template={activeTemplate}
          products={products}
          store={store}
          paperProfiles={paperProfiles}
          userRole={userRole}
          onSaveTemplate={handleSaveTemplate}
          onNotify={onNotify}
          onJobCreated={refreshAll}
        />
      )}

      {tab === "templates" && (
        <div className="lbl-section">
          <div className="panel" style={{ padding: 16 }}>
            <div className="panel-head">
              <div className="lbl-row-gap">
                <div className="searchbox compact"><Search size={16} /><input placeholder="Pesquisar modelo..." value={tplSearch} onChange={(e) => setTplSearch(e.target.value)} /></div>
                <select value={tplCategory} onChange={(e) => setTplCategory(e.target.value)}>
                  <option value="Todas">Todas as categorias</option>
                  {Array.from(new Set(templates.map((t) => t.category))).map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div className="lbl-row-gap">
                {canManage && (
                  <>
                    <button
                      type="button"
                      className="secondary"
                      onClick={async () => {
                        const res = await window.smkon.labelsImportTemplateFile();
                        if (!res.canceled) {
                          await refreshAll();
                          onNotify("Modelo importado com sucesso.");
                        }
                      }}
                    >
                      <Upload size={15} /> Importar JSON
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={async () => {
                        const created = await handleSaveTemplate({
                          name: "Novo Modelo Personalizado",
                          category: "Personalizados",
                          width_mm: 40,
                          height_mm: 25,
                          elements_json: "[]",
                          settings_json: JSON.stringify({ backgroundColor: "#ffffff", gridMm: 1, snapToGrid: true, snapToElements: true, safeMarginMm: 1.5 })
                        });
                        setActiveTemplateId(created.id);
                        setTab("designer");
                      }}
                    >
                      <Plus size={15} /> Novo modelo
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="lbl-template-grid">
              {templates
                .filter((t) => (tplCategory === "Todas" || t.category === tplCategory) && t.name.toLowerCase().includes(tplSearch.toLowerCase()))
                .map((t) => (
                  <div key={t.id} className={`lbl-tpl-card ${t.is_default ? "is-default" : ""}`}>
                    <div className="lbl-tpl-head">
                      <span className="pill">{t.category}</span>
                      <span className="lbl-muted">{t.width_mm}×{t.height_mm} mm · v{t.current_version}</span>
                    </div>
                    <h4>{t.name}</h4>
                    <p>{t.description || "Modelo editável no Designer."}</p>
                    <div className="lbl-tpl-actions">
                      <button type="button" className="primary sm" onClick={() => { setActiveTemplateId(t.id); setTab("designer"); }}>Abrir no Designer</button>
                      {canManage && (
                        <>
                          <button type="button" className="icon-btn" title="Favorito" onClick={() => handleSaveTemplate({ id: t.id, name: t.name, category: t.category, description: t.description || "", width_mm: t.width_mm, height_mm: t.height_mm, is_favorite: t.is_favorite ? 0 : 1 })}>
                            <Star size={14} fill={t.is_favorite ? "var(--warning)" : "none"} />
                          </button>
                          <button type="button" className="icon-btn" title="Definir padrão" onClick={() => handleSaveTemplate({ id: t.id, name: t.name, category: t.category, description: t.description || "", width_mm: t.width_mm, height_mm: t.height_mm, is_default: 1 })}>
                            <CheckCircle2 size={14} color={t.is_default ? "var(--success)" : undefined} />
                          </button>
                          <button type="button" className="icon-btn" title="Duplicar" onClick={async () => { await window.smkon.labelsDuplicateTemplate(t.id); await refreshAll(); }}>
                            <Copy size={14} />
                          </button>
                          {!t.is_default && (
                            <button
                              type="button"
                              className="icon-btn"
                              title="Excluir"
                              aria-label={`Excluir ${t.name}`}
                              onClick={() => requestConfirm({
                                title: "Excluir modelo",
                                message: `Excluir "${t.name}"? Esta ação não pode ser desfeita.`,
                                confirmLabel: "Excluir",
                                danger: true,
                                onConfirm: async () => {
                                  await window.smkon.labelsDeleteTemplate(t.id);
                                  await refreshAll();
                                }
                              })}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              {templates.filter((t) => (tplCategory === "Todas" || t.category === tplCategory) && t.name.toLowerCase().includes(tplSearch.toLowerCase())).length === 0 && (
                <p className="lbl-muted">Nenhum modelo encontrado. Ajuste a busca ou crie um novo modelo.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === "reproduce" && (
        <div className="panel" style={{ padding: 20 }}>
          <div className="panel-head">
            <div>
              <h3>Reprodução de Etiquetas por Imagem</h3>
              <p>Importe uma fotografia, PNG, JPG ou JPEG de uma etiqueta existente para reconstruí-la com elementos editáveis.</p>
            </div>
          </div>
          <div className="lbl-form-grid">
            <label>Nome do modelo reconstruído<input value={reproName} onChange={(e) => setReproName(e.target.value)} /></label>
            <label>Largura física real (mm)<input type="number" min={10} max={300} value={reproWidthMm} onChange={(e) => setReproWidthMm(Number(e.target.value))} /></label>
            <label>Altura física real (mm)<input type="number" min={10} max={300} value={reproHeightMm} onChange={(e) => setReproHeightMm(Number(e.target.value))} /></label>
            <label>Transparência da referência ({Math.round(reproOpacity * 100)}%)<input type="range" min={0.1} max={1} step={0.05} value={reproOpacity} onChange={(e) => setReproOpacity(Number(e.target.value))} /></label>
          </div>
          <div className="lbl-row-gap" style={{ marginTop: 14 }}>
            <button
              type="button"
              className="secondary"
              onClick={async () => {
                const res = await window.smkon.labelsImportImage();
                if (!res.canceled && res.dataUrl) setReproDataUrl(res.dataUrl);
              }}
            >
              <FileImage size={16} /> Importar Imagem (PNG / JPG / JPEG)
            </button>
            <button type="button" className="primary" disabled={!reproDataUrl} onClick={handleStartRepro}>
              <Sparkles size={16} /> Reconstruir e Abrir no Designer
            </button>
          </div>
          {reproDataUrl && (
            <div className="lbl-repro-preview">
              <img src={reproDataUrl} alt="Etiqueta de referência" style={{ opacity: reproOpacity }} />
            </div>
          )}
        </div>
      )}

      {tab === "pending" && (
        <div className="lbl-section">
          <div className="panel" style={{ padding: 16 }}>
            <div className="panel-head">
              <div>
                <h3>ETIQUETAS PENDENTES</h3>
                <p>Total pendente: <b>{totalPendingLabels}</b> etiquetas em {pendingItems.filter((i) => i.status === "pending" || i.status === "outdated_price").length} registro(s).</p>
              </div>
              <div className="lbl-row-gap">
                <select value={selectedPrintTplId} onChange={(e) => setSelectedPrintTplId(e.target.value)}>
                  {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <select value={selectedPaperId} onChange={(e) => setSelectedPaperId(e.target.value)}>
                  {paperProfiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <button type="button" className="secondary" onClick={() => handlePrintSelectedPending(true)}><Download size={15} /> PDF</button>
                <button type="button" className="primary" onClick={() => handlePrintSelectedPending(false)}><Printer size={15} /> Imprimir Selecionadas</button>
              </div>
            </div>

            <div className="lbl-filters-bar">
              <div className="searchbox compact"><Search size={15} /><input placeholder="Buscar produto, SKU, referência..." value={pendingSearch} onChange={(e) => setPendingSearch(e.target.value)} /></div>
              <select value={pendingStatus} onChange={(e) => setPendingStatus(e.target.value)}>
                <option value="pending">Pendentes</option>
                <option value="outdated_price">Preço desatualizado</option>
                <option value="postponed">Adiadas</option>
                <option value="printed">Impressas</option>
                <option value="ignored">Ignoradas</option>
                <option value="failed">Com falha</option>
                <option value="cancelled">Canceladas</option>
                <option value="all">Todas</option>
              </select>
              <select value={pendingCat} onChange={(e) => setPendingCat(e.target.value)}>
                <option value="all">Todas categorias</option>
                {Array.from(new Set(pendingItems.map((i) => i.category))).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={pendingSize} onChange={(e) => setPendingSize(e.target.value)}>
                <option value="all">Todos tamanhos</option>
                {Array.from(new Set(pendingItems.map((i) => i.size).filter(Boolean) as string[])).map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <button
                type="button"
                className="secondary sm"
                onClick={() => {
                  if (selectedPendingIds.length === filteredPending.length) setSelectedPendingIds([]);
                  else setSelectedPendingIds(filteredPending.map((p) => p.id));
                }}
              >
                {selectedPendingIds.length === filteredPending.length && filteredPending.length > 0 ? "Desmarcar todas" : "Selecionar todas"}
              </button>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 32 }}></th>
                    <th>PRODUTO / VARIAÇÃO</th>
                    <th>MOTIVO / ORIGEM</th>
                    <th>RECEBIDO</th>
                    <th>QTD. ETIQUETAS</th>
                    <th>STATUS</th>
                    <th>AÇÕES</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPending.map((item) => {
                    const checked = selectedPendingIds.includes(item.id);
                    const prod = products.find((p) => p.id === item.product_id);
                    return (
                      <tr key={item.id}>
                        <td>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setSelectedPendingIds((prev) =>
                                e.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id)
                              )
                            }
                          />
                        </td>
                        <td className="strong">
                          {item.product_name}
                          <small>{item.sku} {item.size ? `· Tam: ${item.size}` : ""} {item.color ? `· Cor: ${item.color}` : ""}</small>
                        </td>
                        <td>{item.reason}<small>{item.user_name || "Sistema"} · {new Date(item.created_at).toLocaleDateString("pt-BR")}</small></td>
                        <td>{item.quantity_received}</td>
                        <td>
                          <input
                            type="number"
                            min={1}
                            max={5000}
                            style={{ width: 68 }}
                            value={qtyDraft[item.id] ?? String(item.quantity_to_print)}
                            onChange={(e) => handleQtyDraftChange(item.id, e.target.value)}
                            onBlur={() => flushQtyDraft(item.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.currentTarget.blur();
                              }
                            }}
                          />
                        </td>
                        <td><span className={`pill ${pendingStatusPillClass(item.status)}`}>{pendingStatusLabel(item.status)}</span></td>
                        <td className="actions-cell">
                          {prod && (
                            <button type="button" className="table-action" onClick={() => handlePreviewPendingOrBatch(prod)}>Visualizar</button>
                          )}
                          <button
                            type="button"
                            className="table-action"
                            onClick={async () => {
                              await window.smkon.labelsUpdatePendingItem(item.id, { status: "postponed" });
                              await refreshAll();
                            }}
                          >
                            Adiar
                          </button>
                          <button
                            type="button"
                            className="table-action"
                            onClick={() => {
                              requestConfirm({
                                title: "Ignorar pendência",
                                message: "Ignorar esta pendência de etiqueta?",
                                confirmLabel: "Ignorar",
                                danger: true,
                                onConfirm: async () => {
                                  await window.smkon.labelsUpdatePendingItem(item.id, { status: "ignored" });
                                  await refreshAll();
                                }
                              });
                            }}
                          >
                            Ignorar
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredPending.length === 0 && <p className="lbl-muted" style={{ padding: 16 }}>Nenhuma etiqueta encontrada para os filtros selecionados.</p>}
            </div>
          </div>

          {previewHtml && (
            <div className="panel" style={{ padding: 16 }}>
              <div className="panel-head">
                <h4>Pré-visualização da etiqueta</h4>
                <button type="button" className="secondary sm" onClick={() => setPreviewHtml("")}>Fechar</button>
              </div>
              <div className="lbl-live-preview" dangerouslySetInnerHTML={{ __html: previewHtml }} />
            </div>
          )}
        </div>
      )}

      {tab === "batch" && (
        <div className="panel" style={{ padding: 16 }}>
          <div className="panel-head">
            <div>
              <h3>Impressão em Lote</h3>
              <p>Defina quantidades por produto e variação e imprima tudo em um único trabalho.</p>
            </div>
            <div className="lbl-row-gap">
              <select value={selectedPrintTplId} onChange={(e) => setSelectedPrintTplId(e.target.value)}>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <select value={selectedPaperId} onChange={(e) => setSelectedPaperId(e.target.value)}>
                {paperProfiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  const items = Object.entries(batchQtyMap)
                    .filter(([, q]) => q > 0)
                    .map(([pid, quantity]) => ({ product: products.find((p) => p.id === pid)!, quantity }))
                    .filter((x) => Boolean(x.product));
                  executeBatchOrPendingPrint(items, false, false);
                }}
              >
                <Printer size={15} /> Imprimir Lote ({Object.values(batchQtyMap).reduce((s, q) => s + (q || 0), 0)})
              </button>
            </div>
          </div>
          <div className="searchbox compact" style={{ marginBottom: 12 }}>
            <Search size={15} />
            <input placeholder="Filtrar produtos ou variações..." value={batchSearch} onChange={(e) => setBatchSearch(e.target.value)} />
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>PRODUTO</th><th>SKU / CÓDIGO</th><th>TAMANHO / COR</th><th>ESTOQUE</th><th>QTD. IMPRIMIR</th></tr></thead>
              <tbody>
                {products
                  .filter((p) => `${p.name} ${p.sku} ${p.barcode || ""} ${p.size || ""} ${p.color || ""}`.toLowerCase().includes(batchSearch.toLowerCase()))
                  .map((p) => (
                    <tr key={p.id}>
                      <td className="strong">{p.name}</td>
                      <td>{p.sku}<small>{p.barcode || "Sem código de barras"}</small></td>
                      <td>{[p.size, p.color].filter(Boolean).join(" · ") || "—"}</td>
                      <td>{p.stock}</td>
                      <td>
                        <div className="lbl-row-gap">
                          <input
                            type="number"
                            min={0}
                            max={5000}
                            style={{ width: 72 }}
                            value={batchQtyMap[p.id] ?? 0}
                            onChange={(e) => setBatchQtyMap((m) => ({ ...m, [p.id]: Math.max(0, Number(e.target.value) || 0) }))}
                          />
                          <button type="button" className="table-action" onClick={() => setBatchQtyMap((m) => ({ ...m, [p.id]: Math.max(1, Math.round(p.stock || 1)) }))}>
                            = Estoque
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {products.filter((p) => `${p.name} ${p.sku} ${p.barcode || ""} ${p.size || ""} ${p.color || ""}`.toLowerCase().includes(batchSearch.toLowerCase())).length === 0 && (
              <p className="lbl-muted">Nenhum produto encontrado para o filtro informado.</p>
            )}
          </div>
        </div>
      )}

      {tab === "print_center" && (
        <div className="lbl-section">
          <div className="panel" style={{ padding: 18 }}>
            <div className="panel-head">
              <div><h3>Central de Impressão & Calibração</h3><p>Configure impressoras térmicas, de etiquetas ou comuns e ajuste o deslocamento físico.</p></div>
              <button type="button" className="secondary" onClick={handlePrintCalibrationTest}>
                <Printer size={15} /> Imprimir Teste de Calibração
              </button>
            </div>

            <div className="lbl-row-gap" style={{ justifyContent: "space-between", marginBottom: 12 }}>
              <h4 style={{ margin: 0 }}>{printerForm.id ? `Editando: ${printerForm.name || "perfil"}` : "Novo perfil de impressora"}</h4>
              <button type="button" className="secondary sm" onClick={() => setPrinterForm(createDefaultPrinterForm())}>
                <Plus size={14} /> Novo perfil
              </button>
            </div>

            <div className="lbl-form-grid">
              <label>Nome do perfil<input value={printerForm.name || ""} onChange={(e) => setPrinterForm((f) => ({ ...f, name: e.target.value }))} /></label>
              <label>Impressora do sistema
                <select value={printerForm.device_name || ""} onChange={(e) => setPrinterForm((f) => ({ ...f, device_name: e.target.value }))}>
                  <option value="">Padrão do sistema (diálogo)</option>
                  {systemPrinters.map((p) => <option key={p.name} value={p.name}>{p.displayName || p.name}</option>)}
                  {printerForm.device_name && !systemPrinters.some((p) => p.name === printerForm.device_name) && (
                    <option value={printerForm.device_name}>{printerForm.device_name}</option>
                  )}
                </select>
              </label>
              <label>Tipo de impressora
                <select value={printerForm.printer_type || "label"} onChange={(e) => setPrinterForm((f) => ({ ...f, printer_type: e.target.value as LabelPrinterProfileRecord["printer_type"] }))}>
                  <option value="label">Etiquetas (Térmica / Transferência)</option>
                  <option value="thermal">Térmica Cupom</option>
                  <option value="standard">Comum (Laser / Jato de tinta A4)</option>
                </select>
              </label>
              <label>DPI<input type="number" min={72} max={1200} value={printerForm.dpi || 203} onChange={(e) => setPrinterForm((f) => ({ ...f, dpi: Number(e.target.value) }))} /></label>
              <label>Formato de papel padrão
                <select value={printerForm.paper_profile_id || ""} onChange={(e) => setPrinterForm((f) => ({ ...f, paper_profile_id: e.target.value || null }))}>
                  <option value="">Automático</option>
                  {paperProfiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label>Cópias padrão<input type="number" min={1} max={100} value={printerForm.copies_default || 1} onChange={(e) => setPrinterForm((f) => ({ ...f, copies_default: Math.max(1, Number(e.target.value) || 1) }))} /></label>
              <label>Deslocamento X (mm)<input type="number" step={0.5} value={printerForm.offset_x_mm || 0} onChange={(e) => setPrinterForm((f) => ({ ...f, offset_x_mm: Number(e.target.value) }))} /></label>
              <label>Deslocamento Y (mm)<input type="number" step={0.5} value={printerForm.offset_y_mm || 0} onChange={(e) => setPrinterForm((f) => ({ ...f, offset_y_mm: Number(e.target.value) }))} /></label>
              <label>Escala (%)<input type="number" min={50} max={150} value={printerForm.scale_percent || 100} onChange={(e) => setPrinterForm((f) => ({ ...f, scale_percent: Number(e.target.value) }))} /></label>
              <label className="lbl-check-inline" style={{ alignSelf: "end" }}>
                <input type="checkbox" checked={Boolean(printerForm.silent_print)} onChange={(e) => setPrinterForm((f) => ({ ...f, silent_print: e.target.checked ? 1 : 0 }))} /> Impressão direta silenciosa
              </label>
              <label className="lbl-check-inline" style={{ alignSelf: "end" }}>
                <input type="checkbox" checked={Boolean(printerForm.is_default)} onChange={(e) => setPrinterForm((f) => ({ ...f, is_default: e.target.checked ? 1 : 0 }))} /> Perfil padrão
              </label>
            </div>
            {canManage && (
              <button
                type="button"
                className="primary"
                style={{ marginTop: 14 }}
                onClick={handleSavePrinterProfile}
              >
                <Check size={15} /> Salvar Perfil de Impressora
              </button>
            )}
          </div>

          <div className="panel" style={{ padding: 18, marginTop: 14 }}>
            <div className="panel-head">
              <div><h4>Perfis de impressora cadastrados</h4><p>Selecione um perfil para editar, definir como padrão ou excluir.</p></div>
            </div>
            {printerProfiles.length === 0 ? (
              <p className="lbl-muted">Nenhum perfil de impressora cadastrado ainda.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>PERFIL</th><th>IMPRESSORA</th><th>TIPO</th><th>DPI</th><th>FORMATO</th><th>AÇÕES</th></tr></thead>
                  <tbody>
                    {printerProfiles.map((p) => {
                      const paperName = p.paper_profile_id ? paperProfiles.find((pp) => pp.id === p.paper_profile_id)?.name : null;
                      return (
                        <tr key={p.id}>
                          <td className="strong">{p.name} {p.is_default ? <span className="pill pill-ok">Padrão</span> : null}</td>
                          <td>{p.device_name || "—"}</td>
                          <td>{printerTypeLabel(p.printer_type)}</td>
                          <td>{p.dpi}</td>
                          <td>{paperName || "Automático"}</td>
                          <td className="actions-cell">
                            <button type="button" className="table-action" onClick={() => { setPrinterForm({ ...p }); setCalPrinterId(p.id); }}>Editar</button>
                            {canManage && !p.is_default && (
                              <button
                                type="button"
                                className="table-action"
                                onClick={async () => {
                                  try {
                                    await window.smkon.labelsSavePrinterProfile({ ...p, is_default: 1 });
                                    await refreshAll();
                                    onNotify("Perfil definido como padrão.");
                                  } catch (err) {
                                    onNotify(err instanceof Error ? err.message : "Erro ao definir perfil padrão.");
                                  }
                                }}
                              >
                                Definir padrão
                              </button>
                            )}
                            {canManage && !p.is_default && (
                              <button
                                type="button"
                                className="table-action"
                                disabled={!printerDeleteApi}
                                title={!printerDeleteApi ? "Exclusão indisponível: o processo principal ainda não expõe o canal IPC labels:printers:delete." : "Excluir perfil"}
                                onClick={() => requestConfirm({
                                  title: "Excluir perfil de impressora",
                                  message: `Excluir o perfil "${p.name}"? Esta ação não pode ser desfeita.`,
                                  confirmLabel: "Excluir",
                                  danger: true,
                                  onConfirm: async () => {
                                    if (!printerDeleteApi) return;
                                    try {
                                      await printerDeleteApi(p.id);
                                      if (printerForm.id === p.id) setPrinterForm(createDefaultPrinterForm());
                                      await refreshAll();
                                      onNotify("Perfil de impressora excluído.");
                                    } catch (err) {
                                      onNotify(err instanceof Error ? err.message : "Erro ao excluir perfil de impressora.");
                                    }
                                  }
                                })}
                              >
                                Excluir
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {!printerDeleteApi && (
              <p className="lbl-hint">
                A exclusão de perfis de impressora exige o canal IPC <code>labels:printers:delete</code> (já implementado em <code>deletePrinterProfile</code> no serviço) exposto em <code>preload.ts</code>, <code>main.ts</code> e <code>vite-env.d.ts</code>.
              </p>
            )}
          </div>

          <div className="panel" style={{ padding: 18, marginTop: 14 }}>
            <div className="panel-head">
              <div>
                <h4>Calibração fina (offset e escala)</h4>
                <p>Ajustes salvos por impressora e formato, aplicados na impressão e no teste de calibração.</p>
              </div>
            </div>
            {printerProfiles.length === 0 ? (
              <p className="lbl-muted">Cadastre um perfil de impressora para configurar a calibração.</p>
            ) : (
              <>
                <div className="lbl-form-grid">
                  <label>Perfil de impressora
                    <select value={calPrinterId} onChange={(e) => setCalPrinterId(e.target.value)}>
                      {printerProfiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                  <label>Formato de papel
                    <select value={calPaperId} onChange={(e) => setCalPaperId(e.target.value)}>
                      <option value="">Qualquer formato (padrão do perfil)</option>
                      {paperProfiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                  <label>Offset X (mm)<input type="number" step={0.5} value={calForm.offset_x_mm} onChange={(e) => setCalForm((f) => ({ ...f, offset_x_mm: Number(e.target.value) }))} /></label>
                  <label>Offset Y (mm)<input type="number" step={0.5} value={calForm.offset_y_mm} onChange={(e) => setCalForm((f) => ({ ...f, offset_y_mm: Number(e.target.value) }))} /></label>
                  <label>Escala X (%)<input type="number" min={50} max={200} step={0.5} value={Math.round(calForm.scale_x * 100)} onChange={(e) => setCalForm((f) => ({ ...f, scale_x: Math.max(0.5, Math.min(2, (Number(e.target.value) || 100) / 100)) }))} /></label>
                  <label>Escala Y (%)<input type="number" min={50} max={200} step={0.5} value={Math.round(calForm.scale_y * 100)} onChange={(e) => setCalForm((f) => ({ ...f, scale_y: Math.max(0.5, Math.min(2, (Number(e.target.value) || 100) / 100)) }))} /></label>
                  <label>Densidade (1–15)<input type="number" min={1} max={15} value={calForm.darkness} onChange={(e) => setCalForm((f) => ({ ...f, darkness: Math.max(1, Math.min(15, Math.round(Number(e.target.value) || 8))) }))} /></label>
                  <label>Observações<input value={calForm.notes} maxLength={200} onChange={(e) => setCalForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Ex.: bobina lote 12" /></label>
                </div>
                <div className="lbl-row-gap" style={{ marginTop: 12, alignItems: "center" }}>
                  {canManage && (
                    <button type="button" className="primary" onClick={handleSaveCalibration}>
                      <Check size={15} /> Salvar calibração
                    </button>
                  )}
                  <span className="lbl-muted">
                    {selectedCalibration
                      ? `Calibração salva${selectedCalibration.updated_by ? ` por ${selectedCalibration.updated_by}` : ""}.`
                      : "Sem calibração salva para esta combinação — usando os dados do perfil."}
                  </span>
                </div>
              </>
            )}
          </div>

          <div className="panel" style={{ padding: 18, marginTop: 14 }}>
            <div className="panel-head">
              <div><h4>Impressão direta (ZPL / TSPL / TSPL2)</h4><p>Envia comandos nativos para impressoras térmicas compatíveis.</p></div>
            </div>
            <div className="lbl-form-grid">
              <label>Protocolo
                <select value={rawProtocol} onChange={(e) => setRawProtocol(e.target.value as "zpl" | "tspl" | "tspl2")}>
                  <option value="zpl">ZPL II (Zebra / Elgin / Argox / Honeywell)</option>
                  <option value="tspl">TSPL (TSC / Elgin / Knup / Xprinter)</option>
                  <option value="tspl2">TSPL2</option>
                </select>
              </label>
              <label>Produto
                <select value={rawProductId || products[0]?.id || ""} onChange={(e) => setRawProductId(e.target.value)}>
                  {products.length === 0 && <option value="">Nenhum produto cadastrado</option>}
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}
                </select>
              </label>
              <label>Cópias<input type="number" min={1} max={500} value={rawCopies} onChange={(e) => setRawCopies(Math.max(1, Math.min(500, Math.round(Number(e.target.value) || 1))))} /></label>
            </div>
            <button
              type="button"
              className="secondary"
              style={{ marginTop: 12 }}
              disabled={!rawPrintApi}
              title={!rawPrintApi ? "Indisponível: o processo principal ainda não expõe o canal IPC de impressão RAW." : undefined}
              onClick={handleRawPrint}
            >
              <Printer size={15} /> Enviar etiqueta direta ({rawProtocol.toUpperCase()})
            </button>
            {!rawPrintApi && (
              <p className="lbl-hint">
                A impressão direta exige um canal IPC RAW (ZPL/TSPL) no processo principal, usando <code>buildZplLabelBuffer</code>/<code>buildTsplLabelBuffer</code> e <code>sendRawBytesToWindowsPrinter</code>. O botão será habilitado quando <code>window.smkon.labelsPrintRaw</code> existir.
              </p>
            )}
          </div>
        </div>
      )}

      {tab === "papers" && (
        <div className="panel" style={{ padding: 18 }}>
          <div className="panel-head">
            <div>
              <h3>Formatos de Etiquetas, Bobinas e Folhas</h3>
              <p>Aproveitamento calculado do material: <b>{paperUtilization}%</b> · {paperForm.id ? `Editando: ${paperForm.name || "formato"}` : "Novo formato"}</p>
            </div>
            {canManage && (
              <button type="button" className="secondary" onClick={() => setPaperForm(createDefaultPaperForm())}>
                <Plus size={15} /> Novo formato
              </button>
            )}
          </div>
          <div className="lbl-form-grid">
            <label>Nome<input value={paperForm.name || ""} onChange={(e) => setPaperForm((f) => ({ ...f, name: e.target.value }))} placeholder="Ex.: Bobina 2 Colunas 40x25" /></label>
            <label>Tipo
              <select value={paperForm.kind || "custom"} onChange={(e) => setPaperForm((f) => ({ ...f, kind: e.target.value }))}>
                <option value="roll_1col">Bobina 1 coluna</option>
                <option value="roll_2col">Bobina 2 colunas</option>
                <option value="roll_multi">Bobina múltiplas colunas</option>
                <option value="roll_continuous">Bobina contínua</option>
                <option value="sheet_a4">Folha A4</option>
                <option value="sheet_a5">Folha A5</option>
                <option value="sheet_letter">Folha Carta</option>
                <option value="hangtag">Etiqueta suspensa (Tag)</option>
                <option value="card">Cartão</option>
                <option value="custom">Personalizado</option>
              </select>
            </label>
            <label>Largura página (mm)<input type="number" step={0.5} value={paperForm.page_width_mm || 86} onChange={(e) => setPaperForm((f) => ({ ...f, page_width_mm: Number(e.target.value) }))} /></label>
            <label>Altura página (mm)<input type="number" step={0.5} value={paperForm.page_height_mm || 29} onChange={(e) => setPaperForm((f) => ({ ...f, page_height_mm: Number(e.target.value) }))} /></label>
            <label>Largura etiqueta (mm)<input type="number" step={0.5} value={paperForm.label_width_mm || 40} onChange={(e) => setPaperForm((f) => ({ ...f, label_width_mm: Number(e.target.value) }))} /></label>
            <label>Altura etiqueta (mm)<input type="number" step={0.5} value={paperForm.label_height_mm || 25} onChange={(e) => setPaperForm((f) => ({ ...f, label_height_mm: Number(e.target.value) }))} /></label>
            <label>Colunas<input type="number" min={1} value={paperForm.columns || 1} onChange={(e) => setPaperForm((f) => ({ ...f, columns: Number(e.target.value) }))} /></label>
            <label>Linhas<input type="number" min={1} value={paperForm.rows || 1} onChange={(e) => setPaperForm((f) => ({ ...f, rows: Number(e.target.value) }))} /></label>
            <label>Espaço H (mm)<input type="number" step={0.5} value={paperForm.gap_x_mm ?? 2} onChange={(e) => setPaperForm((f) => ({ ...f, gap_x_mm: Number(e.target.value) }))} /></label>
            <label>Espaço V (mm)<input type="number" step={0.5} value={paperForm.gap_y_mm ?? 2} onChange={(e) => setPaperForm((f) => ({ ...f, gap_y_mm: Number(e.target.value) }))} /></label>
          </div>
          {canManage && (
            <div className="lbl-row-gap" style={{ marginTop: 12 }}>
              <button
                type="button"
                className="primary"
                onClick={async () => {
                  try {
                    const saved = await window.smkon.labelsSavePaperProfile(paperForm);
                    await refreshAll();
                    if (saved && typeof saved === "object") setPaperForm(saved as LabelPaperProfileRecord);
                    onNotify("Formato salvo com sucesso.");
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : "Erro ao salvar formato.");
                  }
                }}
              >
                Salvar Formato
              </button>
              {paperForm.id && (
                <button type="button" className="secondary" onClick={() => setPaperForm(createDefaultPaperForm())}>
                  Cancelar edição
                </button>
              )}
            </div>
          )}
          <div className="table-wrap" style={{ marginTop: 16 }}>
            {paperProfiles.length === 0 ? (
              <p className="lbl-muted">Nenhum formato cadastrado. Use "Novo formato" para criar o primeiro.</p>
            ) : (
              <table>
                <thead><tr><th>FORMATO</th><th>PÁGINA (mm)</th><th>ETIQUETA (mm)</th><th>GRADE</th><th>AÇÕES</th></tr></thead>
                <tbody>
                  {paperProfiles.map((p) => (
                    <tr key={p.id}>
                      <td className="strong">{p.name} {p.is_default ? <span className="pill pill-ok">Padrão</span> : null}</td>
                      <td>{p.page_width_mm}×{p.page_height_mm}</td>
                      <td>{p.label_width_mm}×{p.label_height_mm}</td>
                      <td>{p.columns}×{p.rows}</td>
                      <td className="actions-cell">
                        <button type="button" className="table-action" onClick={() => setPaperForm({ ...p })}>Editar</button>
                        {canManage && !p.is_default && (
                          <button
                            type="button"
                            className="table-action"
                            onClick={async () => {
                              try {
                                await window.smkon.labelsSavePaperProfile({ ...p, is_default: 1 });
                                await refreshAll();
                                onNotify("Formato definido como padrão.");
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : "Erro ao definir formato padrão.");
                              }
                            }}
                          >
                            Definir padrão
                          </button>
                        )}
                        {isAdmin && !p.is_default && (
                          <button
                            type="button"
                            className="table-action"
                            onClick={() => requestConfirm({
                              title: "Excluir formato",
                              message: `Excluir o formato "${p.name}"? Esta ação não pode ser desfeita.`,
                              confirmLabel: "Excluir",
                              danger: true,
                              onConfirm: async () => {
                                try {
                                  await window.smkon.labelsDeletePaperProfile(p.id);
                                  if (paperForm.id === p.id) setPaperForm(createDefaultPaperForm());
                                  await refreshAll();
                                  onNotify("Formato excluído.");
                                } catch (err) {
                                  onNotify(err instanceof Error ? err.message : "Erro ao excluir formato.");
                                }
                              }
                            })}
                          >
                            Excluir
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === "automations" && automation && (
        <div className="panel" style={{ padding: 18 }}>
          <div className="panel-head">
            <div><h3>Regras de Automação de Estoque e Etiquetas</h3><p>Defina como o PDV reage ao cadastro de produtos, entradas de mercadorias e alterações de preço.</p></div>
          </div>
          <div className="lbl-form-grid">
            <label className="lbl-check-inline">
              <input type="checkbox" checked={Boolean(automation.auto_generate_pending)} onChange={(e) => setAutomation({ ...automation, auto_generate_pending: e.target.checked ? 1 : 0 })} /> Gerar pendências automaticamente
            </label>
            <label className="lbl-check-inline">
              <input type="checkbox" checked={Boolean(automation.notifications_enabled)} onChange={(e) => setAutomation({ ...automation, notifications_enabled: e.target.checked ? 1 : 0 })} /> Exibir notificações automáticas
            </label>
            <label>Quantidade padrão ao receber
              <select value={automation.quantity_mode} onChange={(e) => setAutomation({ ...automation, quantity_mode: e.target.value as any })}>
                <option value="per_unit">1 etiqueta por unidade recebida</option>
                <option value="per_variant">1 etiqueta por variação</option>
                <option value="custom">Quantidade fixa personalizada</option>
              </select>
            </label>
            <label>Comportamento em reposição
              <select value={automation.replenishment_mode} onChange={(e) => setAutomation({ ...automation, replenishment_mode: e.target.value as any })}>
                <option value="always_per_unit">Gerar novas etiquetas para toda reposição</option>
                <option value="only_new_or_unlabeled">Somente produtos novos / sem etiquetas</option>
              </select>
            </label>
            <label>Alteração de preço
              <select value={automation.price_change_mode} onChange={(e) => setAutomation({ ...automation, price_change_mode: e.target.value as any })}>
                <option value="flag_outdated">Sinalizar etiquetas desatualizadas</option>
                <option value="ignore">Ignorar alterações de preço</option>
              </select>
            </label>
            <label>Template padrão
              <select value={automation.default_template_id || ""} onChange={(e) => setAutomation({ ...automation, default_template_id: e.target.value || null })}>
                <option value="">Automático</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          </div>
          {userRole === "admin" && (
            <button
              type="button"
              className="primary"
              style={{ marginTop: 14 }}
              onClick={async () => {
                const saved = await window.smkon.labelsSaveAutomationRules(automation);
                setAutomation(saved);
                onNotify("Regras de automação salvas.");
              }}
            >
              Salvar Regras de Automação
            </button>
          )}
        </div>
      )}

      {tab === "history" && (
        <div className="panel" style={{ padding: 16 }}>
          <div className="panel-head">
            <div><h3>Histórico de Impressões</h3><p>Registro completo de trabalhos, reimpressões e falhas.</p></div>
            <button type="button" className="secondary" onClick={refreshAll}><RefreshCw size={14} /> Atualizar</button>
          </div>
          <div className="table-wrap">
            {printJobs.length === 0 ? (
              <p className="lbl-muted">Nenhum trabalho de impressão registrado ainda.</p>
            ) : (
              <table>
                <thead><tr><th>DATA/HORA</th><th>MODELO</th><th>TIPO</th><th>QTD.</th><th>OPERADOR</th><th>STATUS</th><th>AÇÕES</th></tr></thead>
                <tbody>
                  {printJobs.map((j) => (
                    <tr key={j.id}>
                      <td>{new Date(j.created_at).toLocaleString("pt-BR")}</td>
                      <td className="strong">{j.template_name}<small>{j.printer_name || "Impressora padrão"}</small></td>
                      <td>{j.is_reprint ? <span className="pill">Reimpressão</span> : "1ª Impressão"}</td>
                      <td>{j.total_labels}</td>
                      <td>{j.operator_name || "—"}</td>
                      <td><span className={`pill ${jobStatusPillClass(j.status)}`}>{jobStatusLabel(j.status)}</span>{j.error_message ? <small>{j.error_message}</small> : null}</td>
                      <td>
                        <button
                          type="button"
                          className="table-action"
                          disabled={reprintingJobId === j.id}
                          onClick={() => { void handleReprintJob(j); }}
                        >
                          {reprintingJobId === j.id ? "Reimprimindo..." : "Reimprimir"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {confirmRequest && (
        <ConfirmModal
          title={confirmRequest.title}
          message={confirmRequest.message}
          confirmLabel={confirmRequest.confirmLabel}
          danger={confirmRequest.danger}
          onCancel={() => setConfirmRequest(null)}
          onConfirm={() => {
            const req = confirmRequest;
            setConfirmRequest(null);
            void req.onConfirm();
          }}
        />
      )}
    </section>
  );
}
