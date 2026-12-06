import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bell, Check, CheckCircle2, Clock, Copy, Download, FileImage, History,
  Layers, LayoutGrid, Package, Plus, Printer, RefreshCw, Ruler, Search,
  Settings2, Sparkles, Star, Tag, Trash2, Upload, X
} from "lucide-react";
import type { Product, StoreSettings } from "../types";
import type {
  LabelAutomationRuleRecord, LabelCanvasSettings, LabelElement, LabelNotificationRecord,
  LabelPaperProfileRecord, LabelPendingItemRecord, LabelPrintJobRecord,
  LabelPrinterProfileRecord, LabelTemplateRecord
} from "./types";
import { LabelDesigner } from "./LabelDesigner";
import { renderPrintDocumentHtml, renderSingleLabelHtml } from "./renderer";
import { analyzeReferenceLabelImage } from "./imageAssist";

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
  userRole: "admin" | "operator";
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

  const [templates, setTemplates] = useState<LabelTemplateRecord[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState<string>("");
  const [paperProfiles, setPaperProfiles] = useState<LabelPaperProfileRecord[]>([]);
  const [printerProfiles, setPrinterProfiles] = useState<LabelPrinterProfileRecord[]>([]);
  const [systemPrinters, setSystemPrinters] = useState<Array<{ name: string; displayName: string; isDefault: boolean }>>([]);
  const [pendingItems, setPendingItems] = useState<LabelPendingItemRecord[]>([]);
  const [notifications, setNotifications] = useState<LabelNotificationRecord[]>([]);
  const [automation, setAutomation] = useState<LabelAutomationRuleRecord | null>(null);
  const [printJobs, setPrintJobs] = useState<LabelPrintJobRecord[]>([]);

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
  const [paperForm, setPaperForm] = useState<Partial<LabelPaperProfileRecord>>({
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
  });

  // Printer profile form
  const [printerForm, setPrinterForm] = useState<Partial<LabelPrinterProfileRecord>>({
    name: "Impressora Térmica Padrão",
    device_name: "",
    printer_type: "label",
    dpi: 203,
    copies_default: 1,
    orientation: "portrait",
    scale_percent: 100,
    offset_x_mm: 0,
    offset_y_mm: 0,
    silent_print: 0
  });

  const refreshAll = useCallback(async () => {
    try {
      const [tpls, papers, printers, pend, notifs, auto, jobs] = await Promise.all([
        window.smkon.labelsListTemplates(),
        window.smkon.labelsListPaperProfiles(),
        window.smkon.labelsListPrinterProfiles(),
        window.smkon.labelsListPendingItems({ status: "all" }),
        window.smkon.labelsListNotifications(false),
        window.smkon.labelsGetAutomationRules(),
        window.smkon.labelsListPrintJobs(150)
      ]);
      setTemplates(tpls);
      setPaperProfiles(papers);
      setPrinterProfiles(printers);
      setPendingItems(pend);
      setNotifications(notifs);
      setAutomation(auto);
      setPrintJobs(jobs);

      const pendingCount = pend.filter((i: LabelPendingItemRecord) => i.status === "pending" || i.status === "outdated_price").length;
      onPendingCountChange?.(pendingCount);

      if (!activeTemplateId && tpls.length) {
        const def = tpls.find((t: LabelTemplateRecord) => t.is_default) || tpls[0];
        setActiveTemplateId(def.id);
        setSelectedPrintTplId(def.id);
      }
      if (!selectedPaperId && papers.length) {
        const defP = papers.find((p: LabelPaperProfileRecord) => p.is_default) || papers[0];
        setSelectedPaperId(defP.id);
      }
      if (userRole === "admin") {
        window.smkon.listPrinters().then((sys) => {
          setSystemPrinters(sys);
          if (!selectedPrinterName && sys.length) {
            const defSys = sys.find((s) => s.isDefault) || sys[0];
            setSelectedPrinterName(defSys.name);
          }
        }).catch(() => {});
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Erro ao carregar módulo de etiquetas.");
    } finally {
      setLoading(false);
    }
  }, [activeTemplateId, selectedPaperId, selectedPrinterName, userRole, onNotify, onPendingCountChange]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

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
    exportPdfOnly = false
  ) => {
    if (!printTemplate || !activePaper) {
      onNotify("Selecione um modelo e um formato de papel.");
      return;
    }
    if (!itemsToPrint.length) {
      onNotify("Selecione ao menos um item para imprimir.");
      return;
    }
    const elements: LabelElement[] = JSON.parse(printTemplate.elements_json || "[]");
    const settings: LabelCanvasSettings = JSON.parse(printTemplate.settings_json || "{}");
    const renderedItems = itemsToPrint.map((it) => ({
      quantity: it.quantity,
      ctx: { product: it.product, store, userRole }
    }));
    const printerProf = printerProfiles.find((p) => p.device_name === selectedPrinterName) || printerProfiles.find((p) => p.is_default);

    const doc = await renderPrintDocumentHtml({
      elements,
      widthMm: printTemplate.width_mm,
      heightMm: printTemplate.height_mm,
      settings,
      paper: activePaper,
      items: renderedItems,
      offsetXMm: printerProf?.offset_x_mm || 0,
      offsetYMm: printerProf?.offset_y_mm || 0,
      scalePercent: printerProf?.scale_percent || 100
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
      templateId: printTemplate.id,
      templateName: printTemplate.name,
      paperProfileId: activePaper.id,
      printerProfileId: printerProf?.id || null,
      printerName: selectedPrinterName || printerProf?.device_name || "",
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
        pendingItemId: it.pendingItemId || null
      }))
    });

    const res = await window.smkon.labelsPrintHtml({
      jobId: job.id,
      html: doc.html,
      pageWidthMm: doc.pageWidthMm,
      pageHeightMm: doc.pageHeightMm,
      printerName: selectedPrinterName || printerProf?.device_name || "",
      silent: Boolean(printerProf?.silent_print && (selectedPrinterName || printerProf?.device_name)),
      copies: 1
    });

    await refreshAll();
    if (res.success) {
      onNotify(`Impressão concluída (${job.total_labels} etiquetas).`);
      setSelectedPendingIds([]);
    } else {
      onNotify(res.error || "Impressão cancelada ou falhou.");
    }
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

  return (
    <section className="content lbl-module">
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
              <div className="stat-head"><span>ETIQUETAS PENDENTES</span><Bell size={18} /></div>
              <b>{totalPendingLabels}</b>
              <small>Aguardando impressão</small>
            </div>
            <div className="stat-card">
              <div className="stat-head"><span>MODELOS DISPONÍVEIS</span><Layers size={18} /></div>
              <b>{templates.length}</b>
              <small>Templates editáveis</small>
            </div>
            <div className="stat-card">
              <div className="stat-head"><span>FORMATOS / BOBINAS</span><Ruler size={18} /></div>
              <b>{paperProfiles.length}</b>
              <small>Perfis físicos configurados</small>
            </div>
            <div className="stat-card">
              <div className="stat-head"><span>TRABALHOS RECENTES</span><Printer size={18} /></div>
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
                        onClick={async () => {
                          if (!window.confirm("Ignorar esta pendência de etiquetas?")) return;
                          await window.smkon.labelsUpdateNotificationStatus(n.id, "ignored");
                          await refreshAll();
                          onNotify("Pendência ignorada.");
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
                {userRole === "admin" && (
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
                      {userRole === "admin" && (
                        <>
                          <button type="button" className="icon-btn" title="Favorito" onClick={() => handleSaveTemplate({ id: t.id, name: t.name, is_favorite: t.is_favorite ? 0 : 1 })}>
                            <Star size={14} fill={t.is_favorite ? "#eab308" : "none"} />
                          </button>
                          <button type="button" className="icon-btn" title="Definir padrão" onClick={() => handleSaveTemplate({ id: t.id, name: t.name, is_default: 1 })}>
                            <CheckCircle2 size={14} color={t.is_default ? "#117a51" : undefined} />
                          </button>
                          <button type="button" className="icon-btn" title="Duplicar" onClick={async () => { await window.smkon.labelsDuplicateTemplate(t.id); await refreshAll(); }}>
                            <Copy size={14} />
                          </button>
                          {!t.is_default && (
                            <button type="button" className="icon-btn" title="Excluir" onClick={async () => { if (window.confirm(`Excluir "${t.name}"?`)) { await window.smkon.labelsDeleteTemplate(t.id); await refreshAll(); } }}>
                              <Trash2 size={14} />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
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
                            value={item.quantity_to_print}
                            onChange={async (e) => {
                              const q = Math.max(1, Number(e.target.value) || 1);
                              await window.smkon.labelsUpdatePendingItem(item.id, { quantity_to_print: q });
                              await refreshAll();
                            }}
                          />
                        </td>
                        <td><span className={`pill ${item.status === "printed" ? "pill-ok" : "pill-warn"}`}>{item.status}</span></td>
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
                            onClick={async () => {
                              if (!window.confirm("Ignorar esta pendência?")) return;
                              await window.smkon.labelsUpdatePendingItem(item.id, { status: "ignored" });
                              await refreshAll();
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
          </div>
        </div>
      )}

      {tab === "print_center" && (
        <div className="panel" style={{ padding: 18 }}>
          <div className="panel-head">
            <div><h3>Central de Impressão & Calibração</h3><p>Configure impressoras térmicas, de etiquetas ou comuns e ajuste o deslocamento físico.</p></div>
            <button
              type="button"
              className="secondary"
              onClick={async () => {
                const paper = activePaper || paperProfiles[0];
                const res = await window.smkon.labelsPrintCalibrationTest({
                  pageWidthMm: paper.page_width_mm,
                  pageHeightMm: paper.page_height_mm,
                  labelWidthMm: paper.label_width_mm,
                  labelHeightMm: paper.label_height_mm,
                  offsetXMm: printerForm.offset_x_mm || 0,
                  offsetYMm: printerForm.offset_y_mm || 0,
                  scalePercent: printerForm.scale_percent || 100,
                  printerName: printerForm.device_name || selectedPrinterName,
                  silent: Boolean(printerForm.silent_print)
                });
                onNotify(res.success ? "Página de teste enviada." : res.error || "Teste não confirmado.");
              }}
            >
              <Printer size={15} /> Imprimir Teste de Calibração
            </button>
          </div>

          <div className="lbl-form-grid">
            <label>Nome do perfil<input value={printerForm.name || ""} onChange={(e) => setPrinterForm((f) => ({ ...f, name: e.target.value }))} /></label>
            <label>Impressora do sistema
              <select value={printerForm.device_name || ""} onChange={(e) => setPrinterForm((f) => ({ ...f, device_name: e.target.value }))}>
                <option value="">Padrão do sistema (diálogo)</option>
                {systemPrinters.map((p) => <option key={p.name} value={p.name}>{p.displayName || p.name}</option>)}
              </select>
            </label>
            <label>Tipo de impressora
              <select value={printerForm.printer_type || "label"} onChange={(e) => setPrinterForm((f) => ({ ...f, printer_type: e.target.value as any }))}>
                <option value="label">Etiquetas (Térmica / Transferência)</option>
                <option value="thermal">Térmica Cupom</option>
                <option value="standard">Comum (Laser / Jato de tinta A4)</option>
              </select>
            </label>
            <label>DPI<input type="number" min={72} max={1200} value={printerForm.dpi || 203} onChange={(e) => setPrinterForm((f) => ({ ...f, dpi: Number(e.target.value) }))} /></label>
            <label>Deslocamento X (mm)<input type="number" step={0.5} value={printerForm.offset_x_mm || 0} onChange={(e) => setPrinterForm((f) => ({ ...f, offset_x_mm: Number(e.target.value) }))} /></label>
            <label>Deslocamento Y (mm)<input type="number" step={0.5} value={printerForm.offset_y_mm || 0} onChange={(e) => setPrinterForm((f) => ({ ...f, offset_y_mm: Number(e.target.value) }))} /></label>
            <label>Escala (%)<input type="number" min={50} max={150} value={printerForm.scale_percent || 100} onChange={(e) => setPrinterForm((f) => ({ ...f, scale_percent: Number(e.target.value) }))} /></label>
            <label className="lbl-check-inline" style={{ alignSelf: "end" }}>
              <input type="checkbox" checked={Boolean(printerForm.silent_print)} onChange={(e) => setPrinterForm((f) => ({ ...f, silent_print: e.target.checked ? 1 : 0 }))} /> Impressão direta silenciosa
            </label>
          </div>
          {userRole === "admin" && (
            <button
              type="button"
              className="primary"
              style={{ marginTop: 14 }}
              onClick={async () => {
                await window.smkon.labelsSavePrinterProfile(printerForm);
                await refreshAll();
                onNotify("Perfil de impressora salvo.");
              }}
            >
              <Check size={15} /> Salvar Perfil de Impressora
            </button>
          )}
        </div>
      )}

      {tab === "papers" && (
        <div className="panel" style={{ padding: 18 }}>
          <div className="panel-head">
            <div><h3>Formatos de Etiquetas, Bobinas e Folhas</h3><p>Aproveitamento calculado do material: <b>{paperUtilization}%</b></p></div>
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
          {userRole === "admin" && (
            <button
              type="button"
              className="primary"
              style={{ marginTop: 12 }}
              onClick={async () => {
                try {
                  await window.smkon.labelsSavePaperProfile(paperForm);
                  await refreshAll();
                  onNotify("Formato salvo com sucesso.");
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : "Erro ao salvar formato.");
                }
              }}
            >
              Salvar Formato
            </button>
          )}
          <div className="table-wrap" style={{ marginTop: 16 }}>
            <table>
              <thead><tr><th>FORMATO</th><th>PÁGINA (mm)</th><th>ETIQUETA (mm)</th><th>GRADE</th><th>AÇÕES</th></tr></thead>
              <tbody>
                {paperProfiles.map((p) => (
                  <tr key={p.id}>
                    <td className="strong">{p.name} {p.is_default ? <span className="pill pill-ok">Padrão</span> : null}</td>
                    <td>{p.page_width_mm}×{p.page_height_mm}</td>
                    <td>{p.label_width_mm}×{p.label_height_mm}</td>
                    <td>{p.columns}×{p.rows}</td>
                    <td>
                      <button type="button" className="table-action" onClick={() => setPaperForm(p)}>Editar</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
                    <td><span className={`pill ${j.status === "completed" ? "pill-ok" : j.status === "failed" ? "pill-warn" : ""}`}>{j.status}</span></td>
                    <td>
                      <button
                        type="button"
                        className="table-action"
                        onClick={async () => {
                          const jobItems = await window.smkon.labelsGetPrintJobItems(j.id);
                          const items = jobItems
                            .map((ji: any) => ({ product: products.find((p) => p.id === ji.product_id)!, quantity: ji.quantity }))
                            .filter((x: any) => Boolean(x.product));
                          await executeBatchOrPendingPrint(items, true, false);
                        }}
                      >
                        Reimprimir
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
