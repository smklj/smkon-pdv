import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Copy, Download, Eye, EyeOff,
  FileImage, Grid, Group, Layers, Lock, Printer, Redo2, RotateCw, Save, Sparkles,
  Trash2, Undo2, Ungroup, Unlock, ZoomIn, ZoomOut
} from "lucide-react";
import type { Product, StoreSettings } from "../types";
import type {
  BarcodeFormatType, LabelCanvasSettings, LabelElement, LabelElementType,
  LabelPaperProfileRecord, LabelTemplateRecord
} from "./types";
import { LABEL_VARIABLES, interpolateLabelText } from "./variables";
import { renderBarcodeSvgString, renderQrSvgString } from "./barcodeRenderer";
import { exportSingleLabelPngDataUrl, exportSingleLabelSvg, renderPrintDocumentHtml } from "./renderer";
import { analyzeReferenceLabelImage } from "./imageAssist";

const PX_PER_MM = 3.7795275591;
const DRAFT_HISTORY_LIMIT = 49;
const TYPING_COALESCE_MS = 900;

const DEFAULT_CANVAS_SETTINGS: LabelCanvasSettings = {
  backgroundColor: "#ffffff",
  gridMm: 1,
  snapToGrid: true,
  snapToElements: true,
  safeMarginMm: 1.5
};

const FONT_FAMILIES = [
  "Arial",
  "Helvetica",
  "Verdana",
  "Tahoma",
  "Trebuchet MS",
  "Georgia",
  "Times New Roman",
  "Courier New",
  "Manrope"
];

interface Props {
  template: LabelTemplateRecord;
  products: Product[];
  store: StoreSettings | null;
  paperProfiles: LabelPaperProfileRecord[];
  userRole: "admin" | "manager" | "operator";
  onSaveTemplate: (tpl: Partial<LabelTemplateRecord> & { createVersion?: boolean; changeNote?: string }) => Promise<LabelTemplateRecord>;
  onNotify: (msg: string) => void;
  onJobCreated?: () => void;
}

interface LabelDraft {
  name: string;
  category: string;
  widthMm: number;
  heightMm: number;
  paperProfileId: string;
  elements: LabelElement[];
  settings: LabelCanvasSettings;
  savedAt: number;
}

function draftStorageKey(templateId: string): string {
  return `smkon_label_draft_${templateId}`;
}

function buildTemplateSignature(data: {
  name: string;
  category: string;
  widthMm: number;
  heightMm: number;
  paperProfileId: string;
  elements: LabelElement[];
  settings: LabelCanvasSettings;
}): string {
  return JSON.stringify(data);
}

function readDraft(templateId: string): LabelDraft | null {
  try {
    const raw = localStorage.getItem(draftStorageKey(templateId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LabelDraft> | null;
    if (!parsed || !Array.isArray(parsed.elements) || typeof parsed.name !== "string") return null;
    const widthMm = Number(parsed.widthMm);
    const heightMm = Number(parsed.heightMm);
    if (!Number.isFinite(widthMm) || widthMm <= 0 || !Number.isFinite(heightMm) || heightMm <= 0) return null;
    return {
      name: parsed.name,
      category: typeof parsed.category === "string" ? parsed.category : "Produtos",
      widthMm,
      heightMm,
      paperProfileId: typeof parsed.paperProfileId === "string" ? parsed.paperProfileId : "",
      elements: parsed.elements,
      settings: parsed.settings && typeof parsed.settings === "object" ? parsed.settings : DEFAULT_CANVAS_SETTINGS,
      savedAt: Number(parsed.savedAt) || 0
    };
  } catch {
    return null;
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const TOOLBOX_ITEMS: Array<{ type: LabelElementType; label: string; group: string }> = [
  { type: "text", label: "Texto", group: "Texto" },
  { type: "dynamic_text", label: "Texto dinâmico", group: "Texto" },
  { type: "price", label: "Preço", group: "Comercial" },
  { type: "promo_price", label: "Preço promo", group: "Comercial" },
  { type: "size", label: "Tamanho", group: "Comercial" },
  { type: "color", label: "Cor", group: "Comercial" },
  { type: "reference", label: "Referência", group: "Comercial" },
  { type: "expiry", label: "Validade", group: "Comercial" },
  { type: "custom_field", label: "Campo custom", group: "Comercial" },
  { type: "barcode", label: "Cód. Barras", group: "Códigos" },
  { type: "qrcode", label: "QR Code", group: "Códigos" },
  { type: "image", label: "Imagem", group: "Mídia" },
  { type: "logo", label: "Logotipo", group: "Mídia" },
  { type: "line", label: "Linha", group: "Formas" },
  { type: "divider", label: "Divisória", group: "Formas" },
  { type: "rect", label: "Retângulo", group: "Formas" },
  { type: "border", label: "Borda", group: "Formas" },
  { type: "circle", label: "Círculo", group: "Formas" },
  { type: "ellipse", label: "Elipse", group: "Formas" }
];

function safeParseJson<T>(raw: string | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function QrPreview({ value, color, bg }: { value: string; color: string; bg: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let active = true;
    renderQrSvgString(value, color, bg).then((s) => {
      if (active) setSvg(s);
    });
    return () => {
      active = false;
    };
  }, [value, color, bg]);
  return <div className="lbl-qr-svg" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function LabelDesigner({
  template,
  products,
  store,
  paperProfiles,
  userRole,
  onSaveTemplate,
  onNotify,
  onJobCreated
}: Props) {
  const [name, setName] = useState(template.name);
  const [category, setCategory] = useState(template.category);
  const [widthMm, setWidthMm] = useState(template.width_mm);
  const [heightMm, setHeightMm] = useState(template.height_mm);
  const [paperProfileId, setPaperProfileId] = useState<string>(template.paper_profile_id || "");
  const [elements, setElements] = useState<LabelElement[]>(() => safeParseJson(template.elements_json, []));
  const [settings, setSettings] = useState<LabelCanvasSettings>(() =>
    safeParseJson(template.settings_json, DEFAULT_CANVAS_SETTINGS)
  );

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<LabelElement[]>([]);
  const [zoom, setZoom] = useState(2.8);
  const [showRulers, setShowRulers] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [previewProductId, setPreviewProductId] = useState<string>(products[0]?.id || "");
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [saving, setSaving] = useState(false);
  const [savedSignature, setSavedSignature] = useState("");
  const [restoredDraft, setRestoredDraft] = useState(false);

  // Undo / Redo — refs como fonte de verdade para não depender de setState aninhado (StrictMode-safe).
  const [history, setHistory] = useState<LabelElement[][]>([]);
  const [future, setFuture] = useState<LabelElement[][]>([]);
  const historyRef = useRef<LabelElement[][]>([]);
  const futureRef = useRef<LabelElement[][]>([]);
  const elementsRef = useRef<LabelElement[]>(elements);
  const lastEditRef = useRef<{ key: string; at: number } | null>(null);
  const zoomRef = useRef(zoom);
  const settingsRef = useRef(settings);
  zoomRef.current = zoom;
  settingsRef.current = settings;
  const dragState = useRef<{
    mode: "move" | "resize";
    elId: string;
    startX: number;
    startY: number;
    origPositions: Map<string, { x: number; y: number; width: number; height: number }>;
    targets: Array<{ x: number; y: number; width: number; height: number }>;
    historyRecorded: boolean;
  } | null>(null);

  const currentSignature = useMemo(
    () => buildTemplateSignature({ name, category, widthMm, heightMm, paperProfileId, elements, settings }),
    [name, category, widthMm, heightMm, paperProfileId, elements, settings]
  );
  const isDirty = savedSignature !== "" && currentSignature !== savedSignature;
  const dirtyRef = useRef(isDirty);
  dirtyRef.current = isDirty;

  const recordHistorySnapshot = useCallback((prev: LabelElement[], coalesceKey?: string) => {
    const now = Date.now();
    if (coalesceKey && lastEditRef.current && lastEditRef.current.key === coalesceKey && now - lastEditRef.current.at <= TYPING_COALESCE_MS) {
      // Digitação contínua no mesmo campo: mantém apenas um ponto de undo para a rajada.
      lastEditRef.current = { key: coalesceKey, at: now };
      if (futureRef.current.length) {
        futureRef.current = [];
        setFuture([]);
      }
      return;
    }
    lastEditRef.current = coalesceKey ? { key: coalesceKey, at: now } : null;
    historyRef.current = [...historyRef.current.slice(-DRAFT_HISTORY_LIMIT), prev];
    futureRef.current = [];
    setHistory(historyRef.current);
    setFuture([]);
  }, []);

  const commitElements = useCallback((
    updater: LabelElement[] | ((prev: LabelElement[]) => LabelElement[]),
    recordUndo = true,
    coalesceKey?: string
  ) => {
    const prev = elementsRef.current;
    const next = typeof updater === "function" ? updater(prev) : updater;
    if (next === prev) return;
    if (recordUndo) recordHistorySnapshot(prev, coalesceKey);
    elementsRef.current = next;
    setElements(next);
  }, [recordHistorySnapshot]);

  // Sync when switching templates (restaura rascunho local não salvo, se existir)
  useEffect(() => {
    const parsedEls = safeParseJson<LabelElement[]>(template.elements_json, []);
    const parsedSettings = safeParseJson<LabelCanvasSettings>(template.settings_json, DEFAULT_CANVAS_SETTINGS);
    const base = {
      name: template.name,
      category: template.category,
      widthMm: template.width_mm,
      heightMm: template.height_mm,
      paperProfileId: template.paper_profile_id || "",
      elements: parsedEls,
      settings: parsedSettings
    };
    const baseSig = buildTemplateSignature(base);
    const draft = readDraft(template.id);
    let initial = base;
    let restored = false;
    if (draft) {
      const draftState = {
        name: draft.name,
        category: draft.category,
        widthMm: draft.widthMm,
        heightMm: draft.heightMm,
        paperProfileId: draft.paperProfileId,
        elements: draft.elements,
        settings: draft.settings
      };
      if (buildTemplateSignature(draftState) !== baseSig) {
        initial = draftState;
        restored = true;
      } else {
        try { localStorage.removeItem(draftStorageKey(template.id)); } catch { /* ignora quota/privacidade */ }
      }
    }
    setName(initial.name);
    setCategory(initial.category);
    setWidthMm(initial.widthMm);
    setHeightMm(initial.heightMm);
    setPaperProfileId(initial.paperProfileId);
    setElements(initial.elements);
    elementsRef.current = initial.elements;
    setSettings(initial.settings);
    settingsRef.current = initial.settings;
    setSelectedIds([]);
    historyRef.current = [];
    futureRef.current = [];
    setHistory([]);
    setFuture([]);
    lastEditRef.current = null;
    dragState.current = null;
    setGuides({});
    setSavedSignature(baseSig);
    setRestoredDraft(restored);
    if (restored) onNotify("Rascunho não salvo restaurado.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template.id]);

  // Auto-save draft only when there are unsaved changes
  useEffect(() => {
    if (!isDirty) return;
    const t = setTimeout(() => {
      try {
        const draft: LabelDraft = { name, category, widthMm, heightMm, paperProfileId, elements, settings, savedAt: Date.now() };
        localStorage.setItem(draftStorageKey(template.id), JSON.stringify(draft));
      } catch {
        // ignore quota errors
      }
    }, 600);
    return () => clearTimeout(t);
  }, [template.id, isDirty, currentSignature, name, category, widthMm, heightMm, paperProfileId, elements, settings]);

  // Aviso ao fechar janela com alterações não salvas
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const previewProduct = useMemo(
    () => products.find((p) => p.id === previewProductId) || products[0] || {
      id: "sample",
      name: "Regata Lisa Algodão",
      sku: "REG-LISA-M",
      barcode: "7891234567895",
      category: "Vestuário",
      size: "M",
      color: "Preto",
      price: 59.9,
      cost: 25.0,
      stock: 15,
      unit: "UN"
    },
    [products, previewProductId]
  );

  const varCtx = useMemo(
    () => ({
      product: previewProduct,
      store,
      userRole,
      seq: 1
    }),
    [previewProduct, store, userRole]
  );

  const selectedElements = useMemo(() => elements.filter((e) => selectedIds.includes(e.id)), [elements, selectedIds]);
  const primaryEl = selectedElements.length === 1 ? selectedElements[0] : null;

  const undo = useCallback(() => {
    const h = historyRef.current;
    if (!h.length) return;
    const prev = h[h.length - 1];
    const current = elementsRef.current;
    historyRef.current = h.slice(0, -1);
    futureRef.current = [current, ...futureRef.current.slice(0, DRAFT_HISTORY_LIMIT)];
    lastEditRef.current = null;
    elementsRef.current = prev;
    setHistory(historyRef.current);
    setFuture(futureRef.current);
    setElements(prev);
  }, []);

  const redo = useCallback(() => {
    const f = futureRef.current;
    if (!f.length) return;
    const next = f[0];
    const current = elementsRef.current;
    futureRef.current = f.slice(1);
    historyRef.current = [...historyRef.current.slice(-DRAFT_HISTORY_LIMIT), current];
    lastEditRef.current = null;
    elementsRef.current = next;
    setHistory(historyRef.current);
    setFuture(futureRef.current);
    setElements(next);
  }, []);

  const addElement = async (type: LabelElementType) => {
    const id = `el-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const maxZ = elements.reduce((m, e) => Math.max(m, e.zIndex || 0), 0) + 1;
    let imageDataUrl: string | undefined;

    if (type === "image" || type === "logo") {
      const res = await window.smkon.labelsImportImage();
      if (res.canceled || !res.dataUrl) return;
      imageDataUrl = res.dataUrl;
    }

    const defaults: Record<LabelElementType, Partial<LabelElement>> = {
      text: { name: "Texto", width: 22, height: 5, text: "Texto livre", fontSize: 8, fontWeight: "500" },
      dynamic_text: { name: "Texto dinâmico", width: 28, height: 5, variableKey: "product.name", text: "{{product.name}}", fontSize: 8, fontWeight: "700" },
      price: { name: "Preço", width: 20, height: 6.5, variableKey: "product.price", text: "{{product.price}}", format: "currency", fontSize: 11, fontWeight: "800" },
      promo_price: { name: "Preço Promo", width: 20, height: 6.5, variableKey: "product.promo_price", text: "{{product.promo_price}}", format: "currency", fontSize: 11, fontWeight: "800", color: "#b53440" },
      size: { name: "Tamanho", width: 12, height: 5, variableKey: "product.size", text: "TAM: {{product.size}}", fontSize: 8, fontWeight: "800" },
      color: { name: "Cor", width: 15, height: 4.5, variableKey: "product.color", text: "{{product.color}}", fontSize: 7, fontWeight: "500" },
      reference: { name: "Referência", width: 22, height: 4.5, variableKey: "product.reference", text: "REF: {{product.reference}}", fontSize: 6.5 },
      expiry: { name: "Validade", width: 22, height: 4.5, variableKey: "stock.expiry_date", text: "VAL: {{stock.expiry_date}}", fontSize: 7, fontWeight: "700", color: "#b53440" },
      custom_field: { name: "Campo custom", width: 20, height: 4.5, customValue: "Personalizado", text: "Personalizado", fontSize: 7.5 },
      barcode: { name: "Código de Barras", width: Math.min(34, widthMm - 4), height: 11, variableKey: "product.barcode_or_sku", barcodeFormat: "CODE128", showBarcodeText: true, barcodeHeightMm: 8, barcodeMarginMm: 0.4, backgroundColor: "#ffffff" },
      qrcode: { name: "QR Code", width: 14, height: 14, variableKey: "product.sku", backgroundColor: "#ffffff" },
      image: { name: "Imagem", width: 14, height: 14, imageDataUrl },
      logo: { name: "Logotipo", width: 16, height: 10, imageDataUrl },
      line: { name: "Linha", width: 24, height: 0.6, strokeColor: "#111111", strokeWidth: 0.35 },
      divider: { name: "Divisória", width: Math.max(10, widthMm - 4), height: 0.5, strokeColor: "#182e49", strokeWidth: 0.3 },
      rect: { name: "Retângulo", width: 18, height: 10, backgroundColor: "#eaf1f8", strokeColor: "#182e49", strokeWidth: 0.3, borderRadius: 0 },
      border: { name: "Borda", width: Math.max(8, widthMm - 2), height: Math.max(8, heightMm - 2), x: 1, y: 1, backgroundColor: "transparent", strokeColor: "#111111", strokeWidth: 0.35, borderRadius: 1 },
      circle: { name: "Círculo", width: 10, height: 10, backgroundColor: "#eaf1f8", strokeColor: "#182e49", strokeWidth: 0.3 },
      ellipse: { name: "Elipse", width: 16, height: 9, backgroundColor: "#eaf1f8", strokeColor: "#182e49", strokeWidth: 0.3 }
    };

    const d = defaults[type] || {};
    const newEl: LabelElement = {
      id,
      type,
      name: d.name || type,
      x: d.x ?? 2,
      y: d.y ?? 2,
      width: d.width ?? 18,
      height: d.height ?? 6,
      rotation: 0,
      locked: false,
      visible: true,
      zIndex: maxZ,
      fontFamily: "Arial",
      fontSize: d.fontSize ?? 8,
      fontWeight: d.fontWeight ?? "400",
      fontStyle: "normal",
      textAlign: "left",
      color: d.color ?? "#111111",
      backgroundColor: d.backgroundColor ?? "transparent",
      opacity: 1,
      ...d
    };
    commitElements((prev) => [...prev, newEl]);
    setSelectedIds([id]);
  };

  const updateSelected = (patch: Partial<LabelElement>, recordUndo = true, editKey?: string) => {
    if (!selectedIds.length) return;
    const ids = selectedIds;
    commitElements(
      (prev) => prev.map((el) => (ids.includes(el.id) && !el.locked ? { ...el, ...patch } : el)),
      recordUndo,
      editKey
    );
  };

  const deleteSelected = useCallback(() => {
    if (!selectedIds.length) return;
    const ids = selectedIds;
    commitElements((prev) => prev.filter((e) => !ids.includes(e.id) || e.locked));
    setSelectedIds([]);
  }, [selectedIds, commitElements]);

  const duplicateSelected = useCallback(() => {
    if (!selectedIds.length) return;
    let maxZ = elementsRef.current.reduce((m, e) => Math.max(m, e.zIndex || 0), 0);
    const clones = elementsRef.current
      .filter((e) => selectedIds.includes(e.id))
      .map((e) => ({
        ...e,
        id: `el-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: `${e.name} (cópia)`,
        x: Math.round((e.x + 2) * 10) / 10,
        y: Math.round((e.y + 2) * 10) / 10,
        zIndex: ++maxZ,
        locked: false
      }));
    commitElements((prev) => [...prev, ...clones]);
    setSelectedIds(clones.map((c) => c.id));
  }, [selectedIds, commitElements]);

  const groupSelected = () => {
    if (selectedIds.length < 2) return;
    const gid = `grp-${Date.now()}`;
    const ids = selectedIds;
    commitElements((prev) => prev.map((e) => (ids.includes(e.id) ? { ...e, groupId: gid } : e)));
  };

  const ungroupSelected = () => {
    const gids = new Set(selectedElements.map((e) => e.groupId).filter(Boolean));
    if (!gids.size) return;
    commitElements((prev) => prev.map((e) => (e.groupId && gids.has(e.groupId) ? { ...e, groupId: undefined } : e)));
  };

  const alignSelected = (mode: "left" | "center" | "right" | "top" | "middle" | "bottom") => {
    if (!selectedIds.length) return;
    const ids = selectedIds;
    const margin = settings.safeMarginMm ?? 1.5;
    commitElements((prev) =>
      prev.map((el) => {
        if (!ids.includes(el.id) || el.locked) return el;
        if (mode === "left") return { ...el, x: margin };
        if (mode === "center") return { ...el, x: Math.round(((widthMm - el.width) / 2) * 10) / 10 };
        if (mode === "right") return { ...el, x: Math.round((widthMm - el.width - margin) * 10) / 10 };
        if (mode === "top") return { ...el, y: margin };
        if (mode === "middle") return { ...el, y: Math.round(((heightMm - el.height) / 2) * 10) / 10 };
        return { ...el, y: Math.round((heightMm - el.height - margin) * 10) / 10 };
      })
    );
  };

  const distributeSelected = (axis: "h" | "v") => {
    if (selectedElements.length < 3) return;
    const sorted = [...selectedElements].sort((a, b) => (axis === "h" ? a.x - b.x : a.y - b.y));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const span = axis === "h" ? last.x - first.x : last.y - first.y;
    const step = span / (sorted.length - 1);
    const posMap = new Map<string, number>();
    sorted.forEach((el, idx) => posMap.set(el.id, Math.round(((axis === "h" ? first.x : first.y) + step * idx) * 10) / 10));
    commitElements((prev) =>
      prev.map((el) => {
        if (!posMap.has(el.id) || el.locked) return el;
        return axis === "h" ? { ...el, x: posMap.get(el.id)! } : { ...el, y: posMap.get(el.id)! };
      })
    );
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        if (selectedElements.length) setClipboard(selectedElements);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
        if (clipboard.length) {
          e.preventDefault();
          let maxZ = elementsRef.current.reduce((m, el) => Math.max(m, el.zIndex || 0), 0);
          const pasted = clipboard.map((c) => ({
            ...c,
            id: `el-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            x: c.x + 2,
            y: c.y + 2,
            zIndex: ++maxZ,
            locked: false
          }));
          commitElements((prev) => [...prev, ...pasted]);
          setSelectedIds(pasted.map((p) => p.id));
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicateSelected();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelected();
      } else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) && selectedIds.length) {
        e.preventDefault();
        const step = e.shiftKey ? 2 : 0.5;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        const ids = selectedIds;
        commitElements((prev) =>
          prev.map((el) =>
            ids.includes(el.id) && !el.locked
              ? { ...el, x: Math.round((el.x + dx) * 10) / 10, y: Math.round((el.y + dy) * 10) / 10 }
              : el
          )
        );
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, selectedElements, clipboard, elements, selectedIds, commitElements, duplicateSelected, deleteSelected]);

  // Pointer drag & resize (listeners estáveis; leem zoom/settings via refs)
  const handleElementPointerDown = (e: React.PointerEvent, el: LabelElement, mode: "move" | "resize") => {
    e.stopPropagation();
    lastEditRef.current = null;
    const isMulti = e.shiftKey;
    let nextSel = selectedIds;
    if (!selectedIds.includes(el.id)) {
      if (el.groupId) {
        const groupIds = elementsRef.current.filter((x) => x.groupId === el.groupId).map((x) => x.id);
        nextSel = isMulti ? Array.from(new Set([...selectedIds, ...groupIds])) : groupIds;
      } else {
        nextSel = isMulti ? [...selectedIds, el.id] : [el.id];
      }
      setSelectedIds(nextSel);
    }
    if (el.locked) return;

    const origPositions = new Map<string, { x: number; y: number; width: number; height: number }>();
    const targets: Array<{ x: number; y: number; width: number; height: number }> = [];
    for (const item of elementsRef.current) {
      if (nextSel.includes(item.id) && !item.locked) {
        origPositions.set(item.id, { x: item.x, y: item.y, width: item.width, height: item.height });
      } else if (!item.locked && item.visible !== false) {
        targets.push({ x: item.x, y: item.y, width: item.width, height: item.height });
      }
    }
    dragState.current = {
      mode,
      elId: el.id,
      startX: e.clientX,
      startY: e.clientY,
      origPositions,
      targets,
      historyRecorded: false
    };
  };

  useEffect(() => {
    const snapMoveAxis = (
      start: number,
      size: number,
      targets: Array<{ x: number; y: number; width: number; height: number }>,
      axis: "x" | "y",
      threshold: number
    ): { value: number; guide?: number } => {
      const leadEdges = [start, start + size / 2, start + size];
      let bestDelta = 0;
      let bestScore = threshold;
      let guide: number | undefined;
      for (const t of targets) {
        const pos = axis === "x" ? t.x : t.y;
        const len = axis === "x" ? t.width : t.height;
        const targetEdges = [pos, pos + len / 2, pos + len];
        for (let i = 0; i < leadEdges.length; i++) {
          for (let j = 0; j < targetEdges.length; j++) {
            const diff = targetEdges[j] - leadEdges[i];
            if (Math.abs(diff) <= bestScore) {
              bestScore = Math.abs(diff);
              bestDelta = diff;
              guide = targetEdges[j];
            }
          }
        }
      }
      if (guide === undefined) return { value: start };
      return { value: start + bestDelta, guide };
    };

    const snapResizeAxis = (
      startPos: number,
      size: number,
      targets: Array<{ x: number; y: number; width: number; height: number }>,
      axis: "x" | "y",
      threshold: number
    ): { size: number; guide?: number } => {
      const end = startPos + size;
      let bestDelta = 0;
      let bestScore = threshold;
      let guide: number | undefined;
      for (const t of targets) {
        const pos = axis === "x" ? t.x : t.y;
        const len = axis === "x" ? t.width : t.height;
        for (const edge of [pos, pos + len / 2, pos + len]) {
          const diff = edge - end;
          if (Math.abs(diff) <= bestScore) {
            bestScore = Math.abs(diff);
            bestDelta = diff;
            guide = edge;
          }
        }
      }
      if (guide === undefined) return { size };
      return { size: size + bestDelta, guide };
    };

    const onMove = (e: PointerEvent) => {
      const st = dragState.current;
      if (!st) return;
      const zoomNow = zoomRef.current || 1;
      const settingsNow = settingsRef.current;
      const dxMm = (e.clientX - st.startX) / (PX_PER_MM * zoomNow);
      const dyMm = (e.clientY - st.startY) / (PX_PER_MM * zoomNow);
      const leaderOrig = st.origPositions.get(st.elId);
      if (!leaderOrig) return;

      if (!st.historyRecorded) {
        st.historyRecorded = true;
        recordHistorySnapshot(elementsRef.current, undefined);
      }

      let guideX: number | undefined;
      let guideY: number | undefined;
      const grid = Math.max(0.1, Number(settingsNow.gridMm) || 1);

      if (st.mode === "move") {
        let targetX = leaderOrig.x + dxMm;
        let targetY = leaderOrig.y + dyMm;
        if (settingsNow.snapToGrid) {
          targetX = Math.round(targetX / grid) * grid;
          targetY = Math.round(targetY / grid) * grid;
        }
        if (settingsNow.snapToElements && st.targets.length) {
          const snappedX = snapMoveAxis(targetX, leaderOrig.width, st.targets, "x", 0.7);
          targetX = snappedX.value;
          guideX = snappedX.guide;
          const snappedY = snapMoveAxis(targetY, leaderOrig.height, st.targets, "y", 0.7);
          targetY = snappedY.value;
          guideY = snappedY.guide;
        }
        // Aplica o mesmo deslocamento a todos os selecionados preservando alinhamento relativo.
        const deltaX = targetX - leaderOrig.x;
        const deltaY = targetY - leaderOrig.y;
        const next = elementsRef.current.map((el) => {
          const orig = st.origPositions.get(el.id);
          if (!orig || el.locked) return el;
          return { ...el, x: round2(orig.x + deltaX), y: round2(orig.y + deltaY) };
        });
        elementsRef.current = next;
        setElements(next);
      } else {
        let targetW = Math.max(1.5, leaderOrig.width + dxMm);
        let targetH = Math.max(0.4, leaderOrig.height + dyMm);
        if (settingsNow.snapToGrid) {
          targetW = Math.round(targetW / grid) * grid;
          targetH = Math.round(targetH / grid) * grid;
        }
        if (settingsNow.snapToElements && st.targets.length) {
          const snappedW = snapResizeAxis(leaderOrig.x, targetW, st.targets, "x", 0.7);
          targetW = snappedW.size;
          guideX = snappedW.guide;
          const snappedH = snapResizeAxis(leaderOrig.y, targetH, st.targets, "y", 0.7);
          targetH = snappedH.size;
          guideY = snappedH.guide;
        }
        targetW = Math.max(1.5, targetW);
        targetH = Math.max(0.4, targetH);
        const dw = targetW - leaderOrig.width;
        const dh = targetH - leaderOrig.height;
        // Mantém rotation e demais propriedades; redimensiona selecionados mantendo proporção dos deltas.
        const next = elementsRef.current.map((el) => {
          const orig = st.origPositions.get(el.id);
          if (!orig || el.locked) return el;
          return {
            ...el,
            width: Math.max(1.5, round2(orig.width + dw)),
            height: Math.max(0.4, round2(orig.height + dh))
          };
        });
        elementsRef.current = next;
        setElements(next);
      }
      setGuides((prev) => (prev.x === guideX && prev.y === guideY ? prev : { x: guideX, y: guideY }));
    };
    const onUp = () => {
      if (dragState.current) {
        dragState.current = null;
        setGuides({});
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [recordHistorySnapshot]);

  const handleSave = async (createVersion = false) => {
    setSaving(true);
    try {
      await onSaveTemplate({
        id: template.id,
        name,
        category,
        width_mm: widthMm,
        height_mm: heightMm,
        paper_profile_id: paperProfileId || null,
        elements_json: JSON.stringify(elements),
        settings_json: JSON.stringify(settings),
        createVersion,
        changeNote: createVersion ? "Versão salva pelo Designer" : undefined
      });
      try { localStorage.removeItem(draftStorageKey(template.id)); } catch { /* ignora */ }
      setSavedSignature(buildTemplateSignature({ name, category, widthMm, heightMm, paperProfileId, elements, settings }));
      setRestoredDraft(false);
      onNotify(createVersion ? "Nova versão do modelo salva." : "Modelo salvo com sucesso.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao salvar modelo.");
    } finally {
      setSaving(false);
    }
  };

  const handleDiscardDraft = () => {
    try { localStorage.removeItem(draftStorageKey(template.id)); } catch { /* ignora */ }
    const els = safeParseJson<LabelElement[]>(template.elements_json, []);
    const st = safeParseJson<LabelCanvasSettings>(template.settings_json, DEFAULT_CANVAS_SETTINGS);
    const base = {
      name: template.name,
      category: template.category,
      widthMm: template.width_mm,
      heightMm: template.height_mm,
      paperProfileId: template.paper_profile_id || ""
    };
    setName(base.name);
    setCategory(base.category);
    setWidthMm(base.widthMm);
    setHeightMm(base.heightMm);
    setPaperProfileId(base.paperProfileId);
    setElements(els);
    elementsRef.current = els;
    setSettings(st);
    settingsRef.current = st;
    historyRef.current = [];
    futureRef.current = [];
    setHistory([]);
    setFuture([]);
    lastEditRef.current = null;
    setSelectedIds([]);
    setSavedSignature(buildTemplateSignature({ ...base, elements: els, settings: st }));
    setRestoredDraft(false);
    onNotify("Rascunho descartado.");
  };

  const handleExport = async (kind: "pdf" | "svg" | "png" | "json") => {
    try {
      if (kind === "json") {
        const content = JSON.stringify({ name, category, width_mm: widthMm, height_mm: heightMm, elements, settings }, null, 2);
        const res = await window.smkon.labelsExportTemplateFile({ fileName: `${name.replace(/\s+/g, "-").toLowerCase()}.smkon-label.json`, content });
        if (!res.canceled) onNotify(`Modelo exportado: ${res.filePath}`);
        return;
      }
      if (kind === "svg") {
        const svg = await exportSingleLabelSvg(elements, widthMm, heightMm, settings, varCtx);
        const blob = new Blob([svg], { type: "image/svg+xml" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${name.replace(/\s+/g, "-").toLowerCase()}.svg`;
        a.click();
        onNotify("Arquivo SVG exportado.");
        return;
      }
      if (kind === "png") {
        const dataUrl = await exportSingleLabelPngDataUrl(elements, widthMm, heightMm, settings, varCtx, 300);
        const a = document.createElement("a");
        a.href = dataUrl;
        a.download = `${name.replace(/\s+/g, "-").toLowerCase()}.png`;
        a.click();
        onNotify("Imagem PNG (300 DPI) exportada.");
        return;
      }
      const paper = paperProfiles.find((p) => p.id === paperProfileId) || paperProfiles[0];
      const doc = await renderPrintDocumentHtml({
        elements,
        widthMm,
        heightMm,
        settings,
        paper,
        items: [{ ctx: varCtx, quantity: 1 }]
      });
      const res = await window.smkon.labelsExportPdf({
        html: doc.html,
        pageWidthMm: doc.pageWidthMm,
        pageHeightMm: doc.pageHeightMm,
        defaultFilename: `${name.replace(/\s+/g, "-").toLowerCase()}.pdf`
      });
      if (!res.canceled) onNotify(`PDF exportado: ${res.filePath}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Falha na exportação.");
    }
  };

  const handleQuickPrint = async () => {
    try {
      const paper = paperProfiles.find((p) => p.id === paperProfileId) || paperProfiles[0];
      const job = await window.smkon.labelsCreatePrintJob({
        templateId: template.id,
        templateName: name,
        paperProfileId: paper.id,
        printerProfileId: null,
        printerName: "",
        copies: 1,
        items: [
          {
            productId: previewProduct.id,
            productName: previewProduct.name,
            sku: previewProduct.sku,
            barcode: previewProduct.barcode,
            size: previewProduct.size,
            color: previewProduct.color,
            quantity: 1,
            unitPrice: previewProduct.price
          }
        ]
      });
      const doc = await renderPrintDocumentHtml({
        elements,
        widthMm,
        heightMm,
        settings,
        paper,
        items: [{ ctx: varCtx, quantity: 1 }]
      });
      const res = await window.smkon.labelsPrintHtml({
        jobId: job.id,
        html: doc.html,
        pageWidthMm: doc.pageWidthMm,
        pageHeightMm: doc.pageHeightMm,
        silent: false,
        copies: 1
      });
      onJobCreated?.();
      onNotify(res.success ? "Etiqueta enviada para impressão." : res.error || "Impressão não confirmada.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao imprimir.");
    }
  };

  const handleImportRefImage = async () => {
    const res = await window.smkon.labelsImportImage();
    if (res.canceled || !res.dataUrl) return;
    setSettings((s) => ({
      ...s,
      referenceImage: {
        dataUrl: res.dataUrl!,
        opacity: 0.45,
        visible: true,
        locked: true,
        x: 0,
        y: 0,
        width: widthMm,
        height: heightMm
      }
    }));
    onNotify("Imagem de referência carregada no fundo do canvas.");
  };

  const handleAssistReconstruct = async () => {
    if (!settings.referenceImage?.dataUrl) return;
    const detected = await analyzeReferenceLabelImage(settings.referenceImage.dataUrl, widthMm, heightMm);
    if (detected.length) {
      const maxZ = elementsRef.current.reduce((m, e) => Math.max(m, e.zIndex || 0), 0);
      const withZ = detected.map((el, idx) => ({ ...el, zIndex: maxZ + idx + 1 }));
      commitElements((prev) => [...prev, ...withZ]);
      onNotify(`${detected.length} elemento(s) editáveis gerados a partir da imagem.`);
    }
  };

  const canvasW = widthMm * PX_PER_MM * zoom;
  const canvasH = heightMm * PX_PER_MM * zoom;

  return (
    <div className="lbl-designer">
      {/* Top Toolbar */}
      <div className="lbl-toolbar">
        <div className="lbl-tb-group">
          <input className="lbl-name-input" value={name} onChange={(e) => setName(e.target.value)} title="Nome do modelo" />
          <div className="lbl-dim-inputs">
            <label>L (mm)<input type="number" min={10} max={300} step={0.5} value={widthMm} onChange={(e) => setWidthMm(Math.max(10, Number(e.target.value)))} /></label>
            <label>A (mm)<input type="number" min={10} max={300} step={0.5} value={heightMm} onChange={(e) => setHeightMm(Math.max(10, Number(e.target.value)))} /></label>
          </div>
        </div>
        <div className="lbl-tb-group">
          <button type="button" className="icon-btn" onClick={undo} disabled={!history.length} title="Desfazer (Ctrl+Z)"><Undo2 size={15} /></button>
          <button type="button" className="icon-btn" onClick={redo} disabled={!future.length} title="Refazer (Ctrl+Y)"><Redo2 size={15} /></button>
          <button type="button" className="icon-btn" onClick={duplicateSelected} disabled={!selectedIds.length} title="Duplicar (Ctrl+D)"><Copy size={15} /></button>
          <button type="button" className="icon-btn" onClick={deleteSelected} disabled={!selectedIds.length} title="Excluir (Del)"><Trash2 size={15} /></button>
          <span className="lbl-sep" />
          <button type="button" className="icon-btn" onClick={() => alignSelected("left")} disabled={!selectedIds.length} title="Alinhar à esquerda"><AlignLeft size={15} /></button>
          <button type="button" className="icon-btn" onClick={() => alignSelected("center")} disabled={!selectedIds.length} title="Centralizar horizontal"><AlignCenter size={15} /></button>
          <button type="button" className="icon-btn" onClick={() => alignSelected("right")} disabled={!selectedIds.length} title="Alinhar à direita"><AlignRight size={15} /></button>
          <button type="button" className="icon-btn" onClick={() => distributeSelected("h")} disabled={selectedElements.length < 3} title="Distribuir horizontalmente">⇄</button>
          <button type="button" className="icon-btn" onClick={() => distributeSelected("v")} disabled={selectedElements.length < 3} title="Distribuir verticalmente">⇅</button>
          <span className="lbl-sep" />
          <button type="button" className="icon-btn" onClick={groupSelected} disabled={selectedIds.length < 2} title="Agrupar"><Group size={15} /></button>
          <button type="button" className="icon-btn" onClick={ungroupSelected} disabled={!selectedElements.some((e) => e.groupId)} title="Desagrupar"><Ungroup size={15} /></button>
          <span className="lbl-sep" />
          <button type="button" className={`icon-btn ${showGrid ? "active" : ""}`} onClick={() => setShowGrid((v) => !v)} title="Grade"><Grid size={15} /></button>
          <button type="button" className="icon-btn" onClick={() => setZoom((z) => Math.max(0.8, Math.round((z - 0.3) * 10) / 10))} title="Diminuir zoom"><ZoomOut size={15} /></button>
          <span className="lbl-zoom-txt">{Math.round(zoom * 100)}%</span>
          <button type="button" className="icon-btn" onClick={() => setZoom((z) => Math.min(6, Math.round((z + 0.3) * 10) / 10))} title="Aumentar zoom"><ZoomIn size={15} /></button>
        </div>
        <div className="lbl-tb-group">
          <button type="button" className="secondary sm" onClick={handleImportRefImage} title="Importar imagem de referência"><FileImage size={14} /> Ref.</button>
          {settings.referenceImage && (
            <button type="button" className="secondary sm" onClick={handleAssistReconstruct} title="Detectar elementos automaticamente"><Sparkles size={14} /> Detectar</button>
          )}
          <button type="button" className="secondary sm" onClick={() => handleExport("pdf")} title="Exportar PDF"><Download size={14} /> PDF</button>
          <button type="button" className="secondary sm" onClick={() => handleExport("png")} title="Exportar PNG">PNG</button>
          <button type="button" className="secondary sm" onClick={() => handleExport("svg")} title="Exportar SVG">SVG</button>
          <button type="button" className="secondary sm" onClick={() => handleExport("json")} title="Exportar Modelo JSON">JSON</button>
          <button type="button" className="secondary sm" onClick={handleQuickPrint}><Printer size={14} /> Imprimir</button>
          {restoredDraft && (
            <button type="button" className="secondary sm" onClick={handleDiscardDraft} title="Descartar rascunho restaurado e voltar ao modelo salvo">
              Descartar rascunho
            </button>
          )}
          {(userRole === "admin" || userRole === "manager") && (
            <button type="button" className="primary sm" disabled={saving} onClick={() => handleSave(true)}>
              <Save size={14} /> {saving ? "Salvando..." : "Salvar"}
            </button>
          )}
        </div>
      </div>

      <div className="lbl-workspace">
        {/* Left Toolbox + Layers */}
        <aside className="lbl-left-pane">
          <div className="lbl-pane-section">
            <h4>Elementos</h4>
            <div className="lbl-toolbox-grid">
              {TOOLBOX_ITEMS.map((item) => (
                <button key={item.type} type="button" className="lbl-tool-btn" onClick={() => addElement(item.type)}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="lbl-pane-section">
            <h4><Layers size={13} /> Camadas ({elements.length})</h4>
            <div className="lbl-layers-list">
              {[...elements].sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0)).map((el) => (
                <div
                  key={el.id}
                  className={`lbl-layer-row ${selectedIds.includes(el.id) ? "selected" : ""}`}
                  onClick={() => setSelectedIds([el.id])}
                >
                  <span className="lbl-layer-name">{el.name}</span>
                  <div className="lbl-layer-actions">
                    <button type="button" onClick={(e) => { e.stopPropagation(); commitElements((prev) => prev.map((x) => x.id === el.id ? { ...x, visible: !x.visible } : x)); }} title="Visibilidade">
                      {el.visible === false ? <EyeOff size={12} /> : <Eye size={12} />}
                    </button>
                    <button type="button" onClick={(e) => { e.stopPropagation(); commitElements((prev) => prev.map((x) => x.id === el.id ? { ...x, locked: !x.locked } : x)); }} title="Bloquear">
                      {el.locked ? <Lock size={12} /> : <Unlock size={12} />}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </aside>

        {/* Center Canvas */}
        <div className="lbl-canvas-stage" onPointerDown={() => { lastEditRef.current = null; setSelectedIds([]); }}>
          <div className="lbl-preview-bar" onPointerDown={(e) => e.stopPropagation()}>
            <label>
              Produto de visualização:
              <select value={previewProductId} onChange={(e) => setPreviewProductId(e.target.value)}>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.size ? `(${p.size})` : ""} — {p.sku}
                  </option>
                ))}
              </select>
            </label>
            <label className="lbl-check-inline">
              <input type="checkbox" checked={showRulers} onChange={(e) => setShowRulers(e.target.checked)} /> Réguas
            </label>
            <label className="lbl-check-inline">
              <input type="checkbox" checked={settings.snapToGrid !== false} onChange={(e) => setSettings((s) => ({ ...s, snapToGrid: e.target.checked }))} /> Snap grade
            </label>
          </div>

          <div className="lbl-canvas-scroll">
            <div className="lbl-ruler-wrap" style={{ paddingLeft: showRulers ? 22 : 0, paddingTop: showRulers ? 22 : 0 }}>
              {showRulers && (
                <>
                  <div className="lbl-ruler-h" style={{ width: canvasW }}>
                    {Array.from({ length: Math.ceil(widthMm / 5) + 1 }, (_, i) => i * 5).map((mm) => (
                      <span key={mm} style={{ left: mm * PX_PER_MM * zoom }}>{mm}</span>
                    ))}
                  </div>
                  <div className="lbl-ruler-v" style={{ height: canvasH }}>
                    {Array.from({ length: Math.ceil(heightMm / 5) + 1 }, (_, i) => i * 5).map((mm) => (
                      <span key={mm} style={{ top: mm * PX_PER_MM * zoom }}>{mm}</span>
                    ))}
                  </div>
                </>
              )}

              <div
                className="lbl-canvas-surface"
                style={{
                  width: canvasW,
                  height: canvasH,
                  backgroundColor: settings.backgroundColor || "#ffffff",
                  backgroundImage: showGrid
                    ? `linear-gradient(to right, rgba(24,46,73,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(24,46,73,0.08) 1px, transparent 1px)`
                    : "none",
                  backgroundSize: `${(settings.gridMm || 1) * PX_PER_MM * zoom}px ${(settings.gridMm || 1) * PX_PER_MM * zoom}px`
                }}
              >
                {/* Safe Margin */}
                {(settings.safeMarginMm ?? 1.5) > 0 && (
                  <div
                    className="lbl-safe-margin"
                    style={{
                      left: (settings.safeMarginMm ?? 1.5) * PX_PER_MM * zoom,
                      top: (settings.safeMarginMm ?? 1.5) * PX_PER_MM * zoom,
                      right: (settings.safeMarginMm ?? 1.5) * PX_PER_MM * zoom,
                      bottom: (settings.safeMarginMm ?? 1.5) * PX_PER_MM * zoom
                    }}
                  />
                )}

                {/* Reference image layer */}
                {settings.referenceImage?.visible && (
                  <img
                    src={settings.referenceImage.dataUrl}
                    alt="Referência"
                    style={{
                      position: "absolute",
                      left: settings.referenceImage.x * PX_PER_MM * zoom,
                      top: settings.referenceImage.y * PX_PER_MM * zoom,
                      width: settings.referenceImage.width * PX_PER_MM * zoom,
                      height: settings.referenceImage.height * PX_PER_MM * zoom,
                      opacity: settings.referenceImage.opacity,
                      pointerEvents: "none",
                      objectFit: "contain"
                    }}
                  />
                )}

                {/* Snap alignment guides */}
                {guides.x !== undefined && <div className="lbl-guide-v" style={{ left: guides.x * PX_PER_MM * zoom }} />}
                {guides.y !== undefined && <div className="lbl-guide-h" style={{ top: guides.y * PX_PER_MM * zoom }} />}

                {/* Elements */}
                {[...elements]
                  .filter((e) => e.visible !== false)
                  .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
                  .map((el) => {
                    const isSel = selectedIds.includes(el.id);
                    const left = el.x * PX_PER_MM * zoom;
                    const top = el.y * PX_PER_MM * zoom;
                    const w = el.width * PX_PER_MM * zoom;
                    const h = el.height * PX_PER_MM * zoom;

                    let inner: React.ReactNode = null;
                    if (el.type === "line" || el.type === "divider") {
                      inner = <div style={{ width: "100%", height: Math.max(1, (el.strokeWidth ?? 0.3) * PX_PER_MM * zoom), background: el.strokeColor || "#111" }} />;
                    } else if (el.type === "rect" || el.type === "border") {
                      inner = (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            background: el.backgroundColor || "transparent",
                            border: `${Math.max(1, (el.strokeWidth ?? 0.3) * PX_PER_MM * zoom)}px solid ${el.strokeColor || "#111"}`,
                            borderRadius: (el.borderRadius || 0) * PX_PER_MM * zoom
                          }}
                        />
                      );
                    } else if (el.type === "circle" || el.type === "ellipse") {
                      inner = (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            background: el.backgroundColor || "transparent",
                            border: `${Math.max(1, (el.strokeWidth ?? 0.3) * PX_PER_MM * zoom)}px solid ${el.strokeColor || "#111"}`,
                            borderRadius: "50%"
                          }}
                        />
                      );
                    } else if (el.type === "image" || el.type === "logo") {
                      inner = el.imageDataUrl ? <img src={el.imageDataUrl} alt={el.name} style={{ width: "100%", height: "100%", objectFit: "contain" }} /> : null;
                    } else if (el.type === "barcode") {
                      const val = interpolateLabelText(el.text, el.variableKey || "product.barcode_or_sku", varCtx, "text");
                      const bc = renderBarcodeSvgString({
                        value: val,
                        format: el.barcodeFormat || "CODE128",
                        widthMm: el.width,
                        heightMm: el.barcodeHeightMm || Math.max(4, el.height - 2.5),
                        showText: el.showBarcodeText !== false,
                        color: el.color || "#111",
                        backgroundColor: el.backgroundColor || "#fff",
                        marginMm: el.barcodeMarginMm ?? 0.4
                      });
                      inner = bc.valid
                        ? <div className="lbl-bc-svg" dangerouslySetInnerHTML={{ __html: bc.svg }} />
                        : <div className="lbl-bc-err">{bc.error}</div>;
                    } else if (el.type === "qrcode") {
                      const val = interpolateLabelText(el.text, el.variableKey || "product.sku", varCtx, "text");
                      inner = <QrPreview value={val} color={el.color || "#111"} bg={el.backgroundColor || "#fff"} />;
                    } else {
                      const text = el.type === "custom_field" && el.customValue !== undefined
                        ? el.customValue
                        : interpolateLabelText(el.text, el.variableKey, varCtx, el.format);
                      const fontSizePx = ((el.fontSize || 8) * 1.3333) * zoom;
                      inner = (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            background: el.backgroundColor || "transparent",
                            color: el.color || "#111",
                            fontFamily: el.fontFamily || "Arial",
                            fontSize: `${fontSizePx}px`,
                            fontWeight: el.fontWeight || "400",
                            fontStyle: el.fontStyle || "normal",
                            textAlign: el.textAlign || "left",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: el.textAlign === "center" ? "center" : el.textAlign === "right" ? "flex-end" : "flex-start",
                            lineHeight: 1.1,
                            overflow: "hidden"
                          }}
                        >
                          <span>{text}</span>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={el.id}
                        className={`lbl-el ${isSel ? "selected" : ""} ${el.locked ? "locked" : ""}`}
                        style={{
                          left,
                          top,
                          width: w,
                          height: h,
                          transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
                          opacity: el.opacity ?? 1
                        }}
                        onPointerDown={(e) => handleElementPointerDown(e, el, "move")}
                      >
                        {inner}
                        {isSel && !el.locked && (
                          <div
                            className="lbl-resize-handle"
                            onPointerDown={(e) => handleElementPointerDown(e, el, "resize")}
                          />
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          </div>
        </div>

        {/* Right Inspector */}
        <aside className="lbl-right-pane">
          {settings.referenceImage && (
            <div className="lbl-prop-card">
              <h4>Imagem de Referência</h4>
              <label>
                Transparência ({Math.round(settings.referenceImage.opacity * 100)}%)
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={settings.referenceImage.opacity}
                  onChange={(e) =>
                    setSettings((s) => s.referenceImage ? { ...s, referenceImage: { ...s.referenceImage, opacity: Number(e.target.value) } } : s)
                  }
                />
              </label>
              <div className="lbl-prop-row">
                <button
                  type="button"
                  className="secondary sm"
                  onClick={() =>
                    setSettings((s) => s.referenceImage ? { ...s, referenceImage: { ...s.referenceImage, visible: !s.referenceImage.visible } } : s)
                  }
                >
                  {settings.referenceImage.visible ? "Ocultar" : "Mostrar"}
                </button>
                <button
                  type="button"
                  className="secondary sm"
                  onClick={() => setSettings((s) => ({ ...s, referenceImage: null }))}
                >
                  Remover
                </button>
              </div>
            </div>
          )}

          {primaryEl ? (
            <div className="lbl-prop-card">
              <h4>Propriedades · {primaryEl.name}</h4>
              <div className="lbl-prop-grid2">
                <label>X (mm)<input type="number" step={0.5} value={primaryEl.x} onChange={(e) => updateSelected({ x: Number(e.target.value) }, true, `${primaryEl.id}:x`)} /></label>
                <label>Y (mm)<input type="number" step={0.5} value={primaryEl.y} onChange={(e) => updateSelected({ y: Number(e.target.value) }, true, `${primaryEl.id}:y`)} /></label>
                <label>Larg. (mm)<input type="number" step={0.5} min={1} value={primaryEl.width} onChange={(e) => updateSelected({ width: Math.max(1, Number(e.target.value)) }, true, `${primaryEl.id}:width`)} /></label>
                <label>Alt. (mm)<input type="number" step={0.5} min={0.2} value={primaryEl.height} onChange={(e) => updateSelected({ height: Math.max(0.2, Number(e.target.value)) }, true, `${primaryEl.id}:height`)} /></label>
              </div>
              <div className="lbl-prop-grid2">
                <label><RotateCw size={11} /> Rotação (°)<input type="number" step={15} value={primaryEl.rotation || 0} onChange={(e) => updateSelected({ rotation: Number(e.target.value) }, true, `${primaryEl.id}:rotation`)} /></label>
                <label>Opacidade<input type="number" min={0.1} max={1} step={0.1} value={primaryEl.opacity ?? 1} onChange={(e) => updateSelected({ opacity: Number(e.target.value) }, true, `${primaryEl.id}:opacity`)} /></label>
              </div>

              {(primaryEl.type === "text" || primaryEl.type === "dynamic_text" || primaryEl.type === "price" || primaryEl.type === "promo_price" || primaryEl.type === "size" || primaryEl.type === "color" || primaryEl.type === "reference" || primaryEl.type === "expiry" || primaryEl.type === "custom_field") && (
                <>
                  <label>
                    Texto / Expressão
                    <input
                      type="text"
                      value={primaryEl.type === "custom_field" ? (primaryEl.customValue ?? primaryEl.text ?? "") : (primaryEl.text ?? "")}
                      onChange={(e) => updateSelected(primaryEl.type === "custom_field" ? { text: e.target.value, customValue: e.target.value } : { text: e.target.value }, true, `${primaryEl.id}:text`)}
                    />
                  </label>
                  <label>
                    Variável dinâmica
                    <select value={primaryEl.variableKey || ""} onChange={(e) => updateSelected({ variableKey: e.target.value || undefined, text: e.target.value ? `{{${e.target.value}}}` : primaryEl.text })}>
                      <option value="">— Texto fixo —</option>
                      {LABEL_VARIABLES.filter((v) => !v.adminOnly || userRole === "admin" || userRole === "manager").map((v) => (
                        <option key={v.key} value={v.key}>{v.group}: {v.label}</option>
                      ))}
                    </select>
                  </label>
                  <label>Família da fonte
                    <select value={primaryEl.fontFamily || "Arial"} onChange={(e) => updateSelected({ fontFamily: e.target.value })}>
                      {FONT_FAMILIES.map((f) => <option key={f} value={f}>{f}</option>)}
                    </select>
                  </label>
                  <div className="lbl-prop-grid2">
                    <label>Fonte (pt)<input type="number" min={4} max={72} step={0.5} value={primaryEl.fontSize || 8} onChange={(e) => updateSelected({ fontSize: Number(e.target.value) }, true, `${primaryEl.id}:fontSize`)} /></label>
                    <label>Peso
                      <select value={primaryEl.fontWeight || "400"} onChange={(e) => updateSelected({ fontWeight: e.target.value })}>
                        <option value="300">Leve</option>
                        <option value="400">Normal</option>
                        <option value="500">Médio</option>
                        <option value="600">Semi-negrito</option>
                        <option value="700">Negrito</option>
                        <option value="800">Extra</option>
                      </select>
                    </label>
                    <label>Estilo
                      <select value={primaryEl.fontStyle || "normal"} onChange={(e) => updateSelected({ fontStyle: e.target.value === "italic" ? "italic" : "normal" })}>
                        <option value="normal">Normal</option>
                        <option value="italic">Itálico</option>
                      </select>
                    </label>
                    <label>Alinhamento
                      <select value={primaryEl.textAlign || "left"} onChange={(e) => updateSelected({ textAlign: e.target.value as LabelElement["textAlign"] })}>
                        <option value="left">Esquerda</option>
                        <option value="center">Centro</option>
                        <option value="right">Direita</option>
                      </select>
                    </label>
                    <label>Cor<input type="color" value={primaryEl.color || "#111111"} onChange={(e) => updateSelected({ color: e.target.value })} /></label>
                  </div>
                </>
              )}

              {primaryEl.type === "qrcode" && (
                <>
                  <label>
                    Conteúdo do QR Code
                    <select value={primaryEl.variableKey || "product.sku"} onChange={(e) => updateSelected({ variableKey: e.target.value })}>
                      <option value="product.sku">SKU do produto</option>
                      <option value="product.barcode_or_sku">Código de barras ou SKU</option>
                      <option value="product.barcode">Código de barras</option>
                      <option value="product.reference">Referência</option>
                      <option value="product.name">Nome do produto</option>
                      <option value="general.internal_code">Código interno</option>
                    </select>
                  </label>
                  <div className="lbl-prop-grid2">
                    <label>Cor<input type="color" value={primaryEl.color || "#111111"} onChange={(e) => updateSelected({ color: e.target.value })} /></label>
                    <label>Fundo
                      <input
                        type="color"
                        value={primaryEl.backgroundColor && primaryEl.backgroundColor !== "transparent" ? primaryEl.backgroundColor : "#ffffff"}
                        onChange={(e) => updateSelected({ backgroundColor: e.target.value })}
                      />
                    </label>
                  </div>
                </>
              )}

              {(primaryEl.type === "image" || primaryEl.type === "logo") && (
                <>
                  {primaryEl.imageDataUrl ? (
                    <img
                      src={primaryEl.imageDataUrl}
                      alt={primaryEl.name}
                      style={{ maxWidth: "100%", maxHeight: 110, objectFit: "contain", border: "1px solid var(--line)", borderRadius: 6, padding: 4 }}
                    />
                  ) : (
                    <p className="lbl-hint">Nenhuma imagem selecionada.</p>
                  )}
                  <button
                    type="button"
                    className="secondary sm"
                    onClick={async () => {
                      const res = await window.smkon.labelsImportImage();
                      if (!res.canceled && res.dataUrl) updateSelected({ imageDataUrl: res.dataUrl });
                    }}
                  >
                    <FileImage size={13} /> {primaryEl.imageDataUrl ? "Alterar imagem" : "Escolher imagem"}
                  </button>
                </>
              )}

              {primaryEl.type === "barcode" && (
                <>
                  <label>
                    Formato do código
                    <select value={primaryEl.barcodeFormat || "CODE128"} onChange={(e) => updateSelected({ barcodeFormat: e.target.value as BarcodeFormatType })}>
                      <option value="CODE128">CODE 128</option>
                      <option value="EAN13">EAN-13</option>
                      <option value="EAN8">EAN-8</option>
                      <option value="UPC">UPC-A</option>
                      <option value="UPCE">UPC-E</option>
                      <option value="CODE39">CODE 39</option>
                      <option value="ITF">ITF</option>
                    </select>
                  </label>
                  <label>
                    Variável / Valor
                    <select value={primaryEl.variableKey || "product.barcode_or_sku"} onChange={(e) => updateSelected({ variableKey: e.target.value })}>
                      <option value="product.barcode_or_sku">Código de barras ou SKU</option>
                      <option value="product.barcode">Apenas Código de barras</option>
                      <option value="product.sku">Apenas SKU</option>
                      <option value="product.reference">Referência</option>
                    </select>
                  </label>
                  <label className="lbl-check-inline">
                    <input type="checkbox" checked={primaryEl.showBarcodeText !== false} onChange={(e) => updateSelected({ showBarcodeText: e.target.checked })} /> Exibir texto abaixo
                  </label>
                </>
              )}

              {(primaryEl.type === "rect" || primaryEl.type === "border" || primaryEl.type === "circle" || primaryEl.type === "ellipse" || primaryEl.type === "line" || primaryEl.type === "divider") && (
                <div className="lbl-prop-grid2">
                  <label>Contorno<input type="color" value={primaryEl.strokeColor || "#111111"} onChange={(e) => updateSelected({ strokeColor: e.target.value })} /></label>
                  <label>Fundo<input type="color" value={primaryEl.backgroundColor && primaryEl.backgroundColor !== "transparent" ? primaryEl.backgroundColor : "#ffffff"} onChange={(e) => updateSelected({ backgroundColor: e.target.value })} /></label>
                  <label>Espessura (mm)<input type="number" min={0.1} max={5} step={0.1} value={primaryEl.strokeWidth ?? 0.3} onChange={(e) => updateSelected({ strokeWidth: Number(e.target.value) })} /></label>
                  <label>Raio (mm)<input type="number" min={0} max={20} step={0.5} value={primaryEl.borderRadius ?? 0} onChange={(e) => updateSelected({ borderRadius: Number(e.target.value) })} /></label>
                </div>
              )}

              <div className="lbl-prop-row" style={{ marginTop: 8 }}>
                <button type="button" className="secondary sm" onClick={() => updateSelected({ zIndex: (primaryEl.zIndex || 1) + 1 })}><ArrowUp size={12} /> Frente</button>
                <button type="button" className="secondary sm" onClick={() => updateSelected({ zIndex: Math.max(0, (primaryEl.zIndex || 1) - 1) })}><ArrowDown size={12} /> Trás</button>
              </div>
            </div>
          ) : (
            <div className="lbl-prop-card">
              <h4>Canvas da Etiqueta</h4>
              <label>Categoria
                <select value={category} onChange={(e) => setCategory(e.target.value)}>
                  {["Vestuário", "Etiquetas suspensas", "Preço", "Promoção", "Supermercado", "Código de barras", "Validade", "Identificação", "Estoque", "Produtos", "Personalizados"].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>Formato / Bobina associado
                <select value={paperProfileId} onChange={(e) => setPaperProfileId(e.target.value)}>
                  <option value="">Automático</option>
                  {paperProfiles.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </label>
              <div className="lbl-prop-grid2">
                <label>Fundo<input type="color" value={settings.backgroundColor || "#ffffff"} onChange={(e) => setSettings((s) => ({ ...s, backgroundColor: e.target.value }))} /></label>
                <label>Grade (mm)<input type="number" min={0.5} max={10} step={0.5} value={settings.gridMm || 1} onChange={(e) => setSettings((s) => ({ ...s, gridMm: Number(e.target.value) }))} /></label>
              </div>
              <label>Margem de segurança (mm)
                <input type="number" min={0} max={10} step={0.5} value={settings.safeMarginMm ?? 1.5} onChange={(e) => setSettings((s) => ({ ...s, safeMarginMm: Number(e.target.value) }))} />
              </label>
              <p className="lbl-hint">Clique em um elemento da barra esquerda para adicioná-lo ao canvas e selecione-o para editar suas propriedades.</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
