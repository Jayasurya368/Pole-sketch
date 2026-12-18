/**
 * TNEB Pole Sketch Digitizer — Main Application Controller
 */
(function (global) {
  "use strict";

  const S = global.TnebSymbols;
  const AI = global.TnebAiDigitizer;
  const Sample = global.TnebSample;
  const Exporter = global.TnebExporter;

  if (global.pdfjsLib) {
    global.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  }

  const GRID_SIZE = 25;
  const SNAP_RADIUS = 20;
  const MAX_HISTORY = 40;

  const state = {
    canvas: null,
    mode: "select", // "select" | "wire" | "pan"
    gridVisible: true,
    sheetPresetKey: "A3_L",
    bgOpacity: 0.45,
    bgDataUrl: null,
    bgBounds: null,
    pdfDoc: null,
    pdfPageNum: 1,
    pdfTotalPages: 0,
    titleBlockVisible: true,
    titleBlockData: {
      substation: "110/11kV Substation",
      feeder: "11kV Rural Feeder",
      loadHp: "7.5 HP AGL",
      exltSpecs: "4W 7/2.59 ACSR",
      location: "O&M Section",
      drawnBy: "AE / O&M"
    },
    undoStack: [],
    redoStack: [],
    isRestoring: false,
    isPanning: false,
    spaceHeld: false,
    lastPanPt: null,
    wireDraftStart: null,
    wireDraftPreview: null,
    snapIndicator: null,
    placeOffsetCount: 0
  };

  /* -------------------- Toast Helper -------------------- */
  function showToast(message, type = "info", duration = 4200) {
    const container = document.getElementById("toastContainer");
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, duration);
  }

  /* -------------------- Sheet & Grid Rendering -------------------- */
  function getActivePreset() {
    return S.SHEET_PRESETS[state.sheetPresetKey] || S.SHEET_PRESETS.A3_L;
  }

  function rebuildSheetAndGrid() {
    const canvas = state.canvas;
    const preset = getActivePreset();

    // Remove existing sheet_bg and grid
    canvas.getObjects()
      .filter((o) => o.tnebRole === "sheet_bg" || o.tnebRole === "grid")
      .forEach((o) => canvas.remove(o));

    const sheetBg = new fabric.Rect({
      left: 0,
      top: 0,
      width: preset.width,
      height: preset.height,
      fill: "#ffffff",
      stroke: "#94a3b8",
      strokeWidth: 1.5,
      selectable: false,
      evented: false,
      excludeFromExport: false,
      shadow: new fabric.Shadow({ color: "rgba(15,23,42,0.16)", blur: 18, offsetX: 0, offsetY: 4 }),
      tnebRole: "sheet_bg"
    });
    canvas.add(sheetBg);
    canvas.sendToBack(sheetBg);

    if (state.gridVisible) {
      const gridLines = [];
      for (let x = GRID_SIZE; x < preset.width; x += GRID_SIZE) {
        const major = x % (GRID_SIZE * 4) === 0;
        gridLines.push(new fabric.Line([x, 0, x, preset.height], {
          stroke: major ? "#dbe3ee" : "#eef2f7",
          strokeWidth: major ? 1 : 0.7,
          selectable: false,
          evented: false
        }));
      }
      for (let y = GRID_SIZE; y < preset.height; y += GRID_SIZE) {
        const major = y % (GRID_SIZE * 4) === 0;
        gridLines.push(new fabric.Line([0, y, preset.width, y], {
          stroke: major ? "#dbe3ee" : "#eef2f7",
          strokeWidth: major ? 1 : 0.7,
          selectable: false,
          evented: false
        }));
      }
      const gridGroup = new fabric.Group(gridLines, {
        left: 0,
        top: 0,
        selectable: false,
        evented: false,
        tnebRole: "grid"
      });
      canvas.add(gridGroup);
    }

    ensureLayerOrder();
    canvas.requestRenderAll();
  }

  function ensureLayerOrder() {
    const canvas = state.canvas;
    const objs = canvas.getObjects();
    const sheet = objs.find((o) => o.tnebRole === "sheet_bg");
    const bg = objs.find((o) => o.tnebRole === "bg_sketch");
    const grid = objs.find((o) => o.tnebRole === "grid");

    if (sheet) canvas.sendToBack(sheet);
    if (bg) {
      canvas.sendToBack(bg);
      if (sheet) bg.moveTo(canvas.getObjects().indexOf(sheet) + 1);
    }
    if (grid) {
      const after = bg || sheet;
      if (after) grid.moveTo(canvas.getObjects().indexOf(after) + 1);
    }
    objs.forEach((o) => {
      if (o.tnebRole === "wire_label") o.bringToFront();
    });
  }

  function fitSheetToViewport() {
    const canvas = state.canvas;
    const preset = getActivePreset();
    const cw = canvas.getWidth();
    const ch = canvas.getHeight();
    if (!cw || !ch) return;

    const pad = 40;
    const zoom = Math.min((cw - pad) / preset.width, (ch - pad) / preset.height, 1.25);
    const panX = (cw - preset.width * zoom) / 2;
    const panY = (ch - preset.height * zoom) / 2;
    canvas.setViewportTransform([zoom, 0, 0, zoom, panX, panY]);
    updateZoomReadout();
    canvas.requestRenderAll();
  }

  function updateZoomReadout() {
    const z = Math.round(state.canvas.getZoom() * 100);
    document.getElementById("zoomLabel").textContent = `${z}%`;
  }

  /* -------------------- Title Block Management -------------------- */
  function renderTitleBlock(preservePosition = true) {
    const canvas = state.canvas;
    const preset = getActivePreset();
    const existing = canvas.getObjects().find((o) => o.tnebRole === "title_block");
    let pos = {};
    if (existing) {
      if (preservePosition) {
        pos = { left: existing.left, top: existing.top };
      }
      canvas.remove(existing);
    }

    if (!state.titleBlockVisible) {
      canvas.requestRenderAll();
      return;
    }

    const tb = S.createTitleBlock(preset.width, preset.height, {
      ...state.titleBlockData,
      ...pos
    });
    canvas.add(tb);
    ensureLayerOrder();
    canvas.requestRenderAll();
  }

  /* -------------------- Snapping & Wire Linkage -------------------- */
  function getSnapTargets(excludeLineId = null) {
    const targets = [];
    state.canvas.getObjects().forEach((o) => {
      if (o.tnebRole === "symbol" && o.tnebId !== excludeLineId) {
        const center = o.getCenterPoint();
        targets.push({ x: center.x, y: center.y, nodeId: o.tnebId });
      }
    });
    return targets;
  }

  function snapPoint(x, y, excludeLineId = null) {
    const targets = getSnapTargets(excludeLineId);
    let best = null;
    let bestD = SNAP_RADIUS / Math.max(0.5, state.canvas.getZoom());

    for (const t of targets) {
      const d = Math.hypot(t.x - x, t.y - y);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }

    if (best) {
      return { x: best.x, y: best.y, nodeId: best.nodeId, snappedToNode: true };
    }

    if (state.gridVisible) {
      return {
        x: Math.round(x / (GRID_SIZE / 2)) * (GRID_SIZE / 2),
        y: Math.round(y / (GRID_SIZE / 2)) * (GRID_SIZE / 2),
        nodeId: null,
        snappedToNode: false
      };
    }

    return { x, y, nodeId: null, snappedToNode: false };
  }

  function showSnapRing(x, y, visible) {
    const canvas = state.canvas;
    if (!visible) {
      if (state.snapIndicator) {
        canvas.remove(state.snapIndicator);
        state.snapIndicator = null;
      }
      return;
    }
    if (!state.snapIndicator) {
      state.snapIndicator = new fabric.Circle({
        left: x,
        top: y,
        radius: 13,
        originX: "center",
        originY: "center",
        fill: "rgba(29, 78, 216, 0.12)",
        stroke: "#1d4ed8",
        strokeWidth: 1.8,
        selectable: false,
        evented: false,
        tnebRole: "temp_overlay"
      });
      canvas.add(state.snapIndicator);
    } else {
      state.snapIndicator.set({ left: x, top: y });
    }
    state.snapIndicator.bringToFront();
  }

  /**
   * When a symbol/pole moves, update any attached wire_lines and their centered labels
   */
  function updateLinesAttachedToSymbol(symbolObj) {
    if (!symbolObj || symbolObj.tnebRole !== "symbol") return;
    const center = symbolObj.getCenterPoint();
    const id = symbolObj.tnebId;
    const canvas = state.canvas;

    canvas.getObjects().forEach((obj) => {
      if (obj.tnebRole !== "wire_line") return;
      const pts = S.getLineEndpoints(obj);
      let changed = false;
      let nx1 = pts.x1, ny1 = pts.y1, nx2 = pts.x2, ny2 = pts.y2;

      if (obj.startNodeId === id) {
        nx1 = center.x;
        ny1 = center.y;
        changed = true;
      }
      if (obj.endNodeId === id) {
        nx2 = center.x;
        ny2 = center.y;
        changed = true;
      }
      if (changed) {
        S.setLineEndpoints(obj, nx1, ny1, nx2, ny2);
        S.syncWireLabelPosition(canvas, obj);
      }
    });
  }

  /* -------------------- Undo / Redo History -------------------- */
  function serializeDigitizedObjects() {
    const objs = state.canvas.getObjects().filter(
      (o) =>
        o.tnebRole &&
        o.tnebRole !== "sheet_bg" &&
        o.tnebRole !== "grid" &&
        o.tnebRole !== "bg_sketch" &&
        o.tnebRole !== "temp_overlay"
    );
    return JSON.stringify(objs.map((o) => o.toObject(S.TNEB_CUSTOM_PROPS)));
  }

  function pushHistory() {
    if (state.isRestoring || !state.canvas) return;
    const snapshot = serializeDigitizedObjects();
    if (state.undoStack.length && state.undoStack[state.undoStack.length - 1] === snapshot) {
      return;
    }
    state.undoStack.push(snapshot);
    if (state.undoStack.length > MAX_HISTORY) {
      state.undoStack.shift();
    }
    state.redoStack = [];
    updateHistoryButtons();
    updateStatusCounts();
  }

  function restoreFromSnapshot(snapshotJson) {
    const canvas = state.canvas;
    state.isRestoring = true;
    try {
      const parsed = JSON.parse(snapshotJson);
      // Remove current digitized objects
      canvas.getObjects()
        .filter(
          (o) =>
            o.tnebRole !== "sheet_bg" &&
            o.tnebRole !== "grid" &&
            o.tnebRole !== "bg_sketch"
        )
        .forEach((o) => canvas.remove(o));

      fabric.util.enlivenObjects(parsed, (enlivened) => {
        enlivened.forEach((obj) => {
          if (obj.tnebRole === "wire_line") {
            S.attachWireLineControls(obj);
          }
          canvas.add(obj);
        });
        ensureLayerOrder();
        canvas.discardActiveObject();
        canvas.requestRenderAll();
        syncPropertiesPanel();
        updateStatusCounts();
        state.isRestoring = false;
      });
    } catch (err) {
      console.error("Failed to restore snapshot:", err);
      state.isRestoring = false;
    }
  }

  function undo() {
    if (state.undoStack.length <= 1) return;
    const current = state.undoStack.pop();
    state.redoStack.push(current);
    const prev = state.undoStack[state.undoStack.length - 1];
    restoreFromSnapshot(prev);
    updateHistoryButtons();
  }

  function redo() {
    if (!state.redoStack.length) return;
    const next = state.redoStack.pop();
    state.undoStack.push(next);
    restoreFromSnapshot(next);
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    document.getElementById("undoBtn").disabled = state.undoStack.length <= 1;
    document.getElementById("redoBtn").disabled = state.redoStack.length === 0;
  }

  function updateStatusCounts() {
    const count = state.canvas.getObjects().filter(
      (o) =>
        o.tnebRole &&
        o.tnebRole !== "sheet_bg" &&
        o.tnebRole !== "grid" &&
        o.tnebRole !== "bg_sketch" &&
        o.tnebRole !== "temp_overlay"
    ).length;
    document.getElementById("statusCounts").textContent = `${count} objects`;
  }

  /* -------------------- Background PDF & Image Loader -------------------- */
  function setBackgroundImageDataUrl(dataUrl) {
    const canvas = state.canvas;
    const preset = getActivePreset();
    state.bgDataUrl = dataUrl;

    fabric.Image.fromURL(dataUrl, (img) => {
      // Remove old bg_sketch
      canvas.getObjects()
        .filter((o) => o.tnebRole === "bg_sketch")
        .forEach((o) => canvas.remove(o));

      const pad = 20;
      const maxW = preset.width - pad * 2;
      const maxH = preset.height - pad * 2;
      const scale = Math.min(maxW / img.width, maxH / img.height);
      const dispW = img.width * scale;
      const dispH = img.height * scale;
      const left = (preset.width - dispW) / 2;
      const top = (preset.height - dispH) / 2;

      img.set({
        left: left,
        top: top,
        scaleX: scale,
        scaleY: scale,
        originX: "left",
        originY: "top",
        opacity: state.bgOpacity,
        selectable: false,
        evented: false,
        tnebRole: "bg_sketch"
      });

      state.bgBounds = { left, top, width: dispW, height: dispH };
      canvas.add(img);
      ensureLayerOrder();
      canvas.requestRenderAll();
    });
  }

  async function renderPdfPage(pageNum) {
    if (!state.pdfDoc) return;
    const page = await state.pdfDoc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetScale = Math.min(2.6, Math.max(1.5, 2200 / Math.max(baseViewport.width, baseViewport.height)));
    const viewport = page.getViewport({ scale: targetScale });

    const offscreen = document.createElement("canvas");
    offscreen.width = Math.round(viewport.width);
    offscreen.height = Math.round(viewport.height);
    const ctx = offscreen.getContext("2d");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, offscreen.width, offscreen.height);

    await page.render({ canvasContext: ctx, viewport }).promise;
    const pngDataUrl = offscreen.toDataURL("image/png");
    setBackgroundImageDataUrl(pngDataUrl);

    document.getElementById("pdfPageIndicator").textContent = `Page ${pageNum} / ${state.pdfTotalPages}`;
    document.getElementById("prevPdfPageBtn").disabled = pageNum <= 1;
    document.getElementById("nextPdfPageBtn").disabled = pageNum >= state.pdfTotalPages;
  }

  async function handleFileUpload(file) {
    if (!file) return;
    const name = file.name.toLowerCase();

    if (name.endsWith(".pdf") || file.type === "application/pdf") {
      if (!global.pdfjsLib) {
        showToast("PDF.js library failed to load.", "error");
        return;
      }
      try {
        showToast("Rendering PDF at high resolution...", "info", 2200);
        const buf = await file.arrayBuffer();
        const doc = await global.pdfjsLib.getDocument({ data: buf }).promise;
        state.pdfDoc = doc;
        state.pdfTotalPages = doc.numPages;
        state.pdfPageNum = 1;

        document.getElementById("pdfPageControls").hidden = doc.numPages <= 1;
        await renderPdfPage(1);
        showToast(`Loaded PDF (${doc.numPages} page${doc.numPages > 1 ? "s" : ""}). Ready to trace or click AI Auto-Digitize.`, "success");
      } catch (err) {
        console.error(err);
        showToast(`Could not open PDF: ${err.message}`, "error");
      }
      return;
    }

    if (file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(name)) {
      state.pdfDoc = null;
      document.getElementById("pdfPageControls").hidden = true;
      const reader = new FileReader();
      reader.onload = (ev) => {
        setBackgroundImageDataUrl(ev.target.result);
        showToast("Reference sketch image loaded.", "success");
      };
      reader.readAsDataURL(file);
      return;
    }

    showToast("Unsupported file format. Please upload a .pdf, .png, or .jpg file.", "warning");
  }

  /* -------------------- Place Symbols & Wire Lines -------------------- */
  function placeSymbolAt(type, x, y) {
    const canvas = state.canvas;
    const preset = getActivePreset();

    if (x == null || y == null) {
      const vpt = canvas.viewportTransform;
      const cw = canvas.getWidth();
      const ch = canvas.getHeight();
      const center = fabric.util.transformPoint(
        new fabric.Point(cw / 2, ch / 2),
        fabric.util.invertTransform(vpt)
      );
      const offset = (state.placeOffsetCount % 6) * 18;
      state.placeOffsetCount += 1;
      x = Math.max(40, Math.min(preset.width - 40, center.x + offset));
      y = Math.max(40, Math.min(preset.height - 40, center.y + offset));
    }

    if (state.gridVisible) {
      x = Math.round(x / (GRID_SIZE / 2)) * (GRID_SIZE / 2);
      y = Math.round(y / (GRID_SIZE / 2)) * (GRID_SIZE / 2);
    }

    let created = null;
    if (type === "transformer") {
      created = S.createTransformer(x, y);
    } else if (type === "agl") {
      created = S.createAGL(x, y);
    } else if (type === "oht") {
      created = S.createOHT(x, y);
    } else if (type === "pole") {
      created = S.createPole(x, y);
    } else if (type === "text") {
      created = S.createTextLabel(x, y, "Feeder / Note", { fontSize: 14 });
    } else if (type === "wire_line") {
      const { line, label } = S.createWireLine(x - 70, y, x + 70, y, { wireThickness: "30m" });
      canvas.add(line);
      canvas.add(label);
      canvas.setActiveObject(line);
      ensureLayerOrder();
      pushHistory();
      syncPropertiesPanel();
      return;
    }

    if (created) {
      canvas.add(created);
      canvas.setActiveObject(created);
      ensureLayerOrder();
      pushHistory();
      syncPropertiesPanel();
    }
  }

  /* -------------------- Tool Modes -------------------- */
  function setMode(mode) {
    state.mode = mode;
    const canvas = state.canvas;

    document.getElementById("modeSelectBtn").classList.toggle("active", mode === "select");
    document.getElementById("modeWireBtn").classList.toggle("active", mode === "wire");
    document.getElementById("modePanBtn").classList.toggle("active", mode === "pan");

    const modeNames = { select: "Select", wire: "Draw Wire (Click 2 points)", pan: "Pan" };
    document.getElementById("statusMode").textContent = `Mode: ${modeNames[mode] || mode}`;

    cancelWireDraft();

    if (mode === "select") {
      canvas.selection = true;
      canvas.defaultCursor = "default";
      canvas.forEachObject((o) => {
        if (o.tnebRole && !["sheet_bg", "grid", "bg_sketch"].includes(o.tnebRole)) {
          o.selectable = true;
          o.evented = true;
        }
      });
    } else if (mode === "wire") {
      canvas.selection = false;
      canvas.discardActiveObject();
      canvas.defaultCursor = "crosshair";
      canvas.forEachObject((o) => {
        if (o.tnebRole && !["sheet_bg", "grid", "bg_sketch"].includes(o.tnebRole)) {
          o.selectable = false;
          o.evented = false;
        }
      });
    } else if (mode === "pan") {
      canvas.selection = false;
      canvas.discardActiveObject();
      canvas.defaultCursor = "grab";
    }

    canvas.requestRenderAll();
    syncPropertiesPanel();
  }

  function cancelWireDraft() {
    const canvas = state.canvas;
    if (state.wireDraftPreview) {
      canvas.remove(state.wireDraftPreview);
      state.wireDraftPreview = null;
    }
    state.wireDraftStart = null;
    showSnapRing(0, 0, false);
    canvas.requestRenderAll();
  }

  /* -------------------- Right Properties Panel Sync -------------------- */
  function getTargetForProperties() {
    const active = state.canvas.getActiveObject();
    if (!active || active.type === "activeSelection") return null;
    if (active.tnebRole === "wire_label") {
      return { primary: active, line: S.findWireLine(state.canvas, active.linkedLineId), label: active };
    }
    if (active.tnebRole === "wire_line") {
      return { primary: active, line: active, label: S.findWireLabel(state.canvas, active.tnebId) };
    }
    return { primary: active, line: null, label: null };
  }

  function toHexColor(color) {
    if (!color) return "#0f172a";
    if (/^#[0-9a-f]{6}$/i.test(color)) return color;
    try {
      const hex = new fabric.Color(color).toHex();
      return `#${hex}`;
    } catch (_) {
      return "#0f172a";
    }
  }

  function syncPropertiesPanel() {
    const emptyEl = document.getElementById("noSelectionState");
    const formEl = document.getElementById("propertiesForm");
    const badgeEl = document.getElementById("selectedTypeBadge");

    const info = getTargetForProperties();
    if (!info) {
      const active = state.canvas.getActiveObject();
      badgeEl.textContent = active && active.type === "activeSelection" ? "Multi" : "None";
      emptyEl.hidden = false;
      formEl.hidden = true;
      return;
    }

    emptyEl.hidden = true;
    formEl.hidden = false;

    const obj = info.primary;
    const isWire = Boolean(info.line);
    const isText = obj.tnebRole === "text";
    const isTitleBlock = obj.tnebRole === "title_block";

    badgeEl.textContent = isWire ? "LT Wire" : (obj.tnebType || obj.type);

    const textGroup = document.getElementById("propTextGroup");
    const textInput = document.getElementById("propTextInput");
    const textLabel = document.getElementById("propTextLabel");
    const fontSizeGroup = document.getElementById("propFontSizeGroup");
    const strokeWidthGroup = document.getElementById("propStrokeWidthGroup");
    const lineStyleGroup = document.getElementById("propLineStyleGroup");
    const scaleGroup = document.getElementById("propScaleGroup");

    if (isWire) {
      textGroup.hidden = false;
      textLabel.textContent = "Wire Thickness / Span";
      textInput.value = info.line.wireThickness != null ? info.line.wireThickness : (info.label ? info.label.text : "");
      fontSizeGroup.hidden = false;
      document.getElementById("propFontSize").value = info.label ? info.label.fontSize : 12;
      strokeWidthGroup.hidden = false;
      document.getElementById("propStrokeWidth").value = info.line.strokeWidth || 2;
      lineStyleGroup.hidden = false;
      document.getElementById("propLineStyle").value = info.line.lineStyle || "solid";
      scaleGroup.hidden = true;
    } else if (isText) {
      textGroup.hidden = false;
      textLabel.textContent = "Text Content";
      textInput.value = obj.text || "";
      fontSizeGroup.hidden = false;
      document.getElementById("propFontSize").value = obj.fontSize || 14;
      strokeWidthGroup.hidden = true;
      lineStyleGroup.hidden = true;
      scaleGroup.hidden = false;
    } else if (isTitleBlock) {
      textGroup.hidden = true;
      fontSizeGroup.hidden = true;
      strokeWidthGroup.hidden = true;
      lineStyleGroup.hidden = true;
      scaleGroup.hidden = false;
    } else {
      // Symbol (transformer, agl, oht, pole)
      textGroup.hidden = false;
      textLabel.textContent = "Symbol Tag / Note";
      textInput.value = obj.tnebLabel || "";
      fontSizeGroup.hidden = true;
      strokeWidthGroup.hidden = false;
      document.getElementById("propStrokeWidth").value = obj.baseStrokeWidth || 2;
      lineStyleGroup.hidden = true;
      scaleGroup.hidden = false;
    }

    const hex = toHexColor(info.line ? info.line.stroke : (obj.strokeColor || obj.fill || obj.stroke));
    document.getElementById("propStrokeColor").value = hex;
    document.getElementById("propStrokeHex").value = hex;

    document.getElementById("propPosX").value = Math.round(obj.left || 0);
    document.getElementById("propPosY").value = Math.round(obj.top || 0);
    document.getElementById("propRotation").value = Math.round(obj.angle || 0);
    document.getElementById("propScale").value = Math.round(((obj.scaleX || 1) * 100));
  }

  function bindPropertyInputs() {
    const textInput = document.getElementById("propTextInput");
    const fontSizeInput = document.getElementById("propFontSize");
    const strokeWidthInput = document.getElementById("propStrokeWidth");
    const colorPicker = document.getElementById("propStrokeColor");
    const colorHex = document.getElementById("propStrokeHex");
    const lineStyleSelect = document.getElementById("propLineStyle");
    const posXInput = document.getElementById("propPosX");
    const posYInput = document.getElementById("propPosY");
    const rotInput = document.getElementById("propRotation");
    const scaleInput = document.getElementById("propScale");

    textInput.addEventListener("input", () => {
      const info = getTargetForProperties();
      if (!info) return;
      if (info.line) {
        info.line.wireThickness = textInput.value;
        if (info.label) {
          info.label.wireThickness = textInput.value;
          info.label.set("text", textInput.value || " ");
        }
      } else if (info.primary.tnebRole === "text") {
        info.primary.set("text", textInput.value);
      } else {
        info.primary.tnebLabel = textInput.value;
      }
      state.canvas.requestRenderAll();
    });
    textInput.addEventListener("change", pushHistory);

    fontSizeInput.addEventListener("input", () => {
      const info = getTargetForProperties();
      if (!info) return;
      const val = Math.max(6, Math.min(120, Number(fontSizeInput.value) || 12));
      if (info.label) info.label.set("fontSize", val);
      else if (info.primary.tnebRole === "text") info.primary.set("fontSize", val);
      state.canvas.requestRenderAll();
    });
    fontSizeInput.addEventListener("change", pushHistory);

    strokeWidthInput.addEventListener("input", () => {
      const info = getTargetForProperties();
      if (!info) return;
      const val = Math.max(0.5, Math.min(20, Number(strokeWidthInput.value) || 2));
      if (info.line) {
        info.line.set("strokeWidth", val);
        info.line.baseStrokeWidth = val;
      } else {
        S.updateObjectStroke(info.primary, null, val);
      }
      state.canvas.requestRenderAll();
    });
    strokeWidthInput.addEventListener("change", pushHistory);

    const applyColor = (hexVal) => {
      const info = getTargetForProperties();
      if (!info) return;
      if (info.line) {
        info.line.set("stroke", hexVal);
        info.line.strokeColor = hexVal;
      } else {
        S.updateObjectStroke(info.primary, hexVal, null);
      }
      state.canvas.requestRenderAll();
    };

    colorPicker.addEventListener("input", () => {
      colorHex.value = colorPicker.value;
      applyColor(colorPicker.value);
    });
    colorPicker.addEventListener("change", pushHistory);

    colorHex.addEventListener("change", () => {
      if (/^#[0-9a-f]{6}$/i.test(colorHex.value.trim())) {
        colorPicker.value = colorHex.value.trim();
        applyColor(colorPicker.value);
        pushHistory();
      }
    });

    lineStyleSelect.addEventListener("change", () => {
      const info = getTargetForProperties();
      if (!info || !info.line) return;
      const style = lineStyleSelect.value;
      info.line.lineStyle = style;
      info.line.set("strokeDashArray", style === "dashed" ? [8, 5] : null);
      state.canvas.requestRenderAll();
      pushHistory();
    });

    const applyPos = () => {
      const info = getTargetForProperties();
      if (!info) return;
      const nx = Number(posXInput.value);
      const ny = Number(posYInput.value);
      if (Number.isFinite(nx)) info.primary.set("left", nx);
      if (Number.isFinite(ny)) info.primary.set("top", ny);
      info.primary.setCoords();
      if (info.primary.tnebRole === "symbol") updateLinesAttachedToSymbol(info.primary);
      if (info.line) S.syncWireLabelPosition(state.canvas, info.line);
      state.canvas.requestRenderAll();
    };
    posXInput.addEventListener("change", () => { applyPos(); pushHistory(); });
    posYInput.addEventListener("change", () => { applyPos(); pushHistory(); });

    rotInput.addEventListener("input", () => {
      const info = getTargetForProperties();
      if (!info) return;
      const angle = Number(rotInput.value) || 0;
      info.primary.set("angle", angle);
      info.primary.setCoords();
      state.canvas.requestRenderAll();
    });
    rotInput.addEventListener("change", pushHistory);

    scaleInput.addEventListener("input", () => {
      const info = getTargetForProperties();
      if (!info) return;
      const s = Math.max(0.1, Math.min(5, (Number(scaleInput.value) || 100) / 100));
      info.primary.set({ scaleX: s, scaleY: s });
      info.primary.setCoords();
      state.canvas.requestRenderAll();
    });
    scaleInput.addEventListener("change", pushHistory);

    document.getElementById("deleteObjBtn").addEventListener("click", deleteSelectedObjects);
    document.getElementById("duplicateObjBtn").addEventListener("click", duplicateSelectedObject);
    document.getElementById("bringFrontBtn").addEventListener("click", () => {
      const active = state.canvas.getActiveObject();
      if (active) {
        active.bringForward();
        ensureLayerOrder();
        state.canvas.requestRenderAll();
        pushHistory();
      }
    });
    document.getElementById("sendBackBtn").addEventListener("click", () => {
      const active = state.canvas.getActiveObject();
      if (active) {
        active.sendBackwards();
        ensureLayerOrder();
        state.canvas.requestRenderAll();
        pushHistory();
      }
    });
  }

  function deleteSelectedObjects() {
    const canvas = state.canvas;
    const active = canvas.getActiveObject();
    if (!active) return;

    const toDelete = active.type === "activeSelection" ? active.getObjects() : [active];
    canvas.discardActiveObject();

    toDelete.forEach((obj) => {
      if (obj.tnebRole === "wire_line") {
        const lbl = S.findWireLabel(canvas, obj.tnebId);
        if (lbl) canvas.remove(lbl);
      } else if (obj.tnebRole === "wire_label") {
        const ln = S.findWireLine(canvas, obj.linkedLineId);
        if (ln) canvas.remove(ln);
      } else if (obj.tnebRole === "title_block") {
        state.titleBlockVisible = false;
      }
      canvas.remove(obj);
    });

    canvas.requestRenderAll();
    pushHistory();
    syncPropertiesPanel();
  }

  function duplicateSelectedObject() {
    const canvas = state.canvas;
    const active = canvas.getActiveObject();
    if (!active || active.type === "activeSelection") return;

    if (active.tnebRole === "wire_line" || active.tnebRole === "wire_label") {
      const line = active.tnebRole === "wire_line" ? active : S.findWireLine(canvas, active.linkedLineId);
      if (!line) return;
      const pts = S.getLineEndpoints(line);
      const { line: nl, label: nlbl } = S.createWireLine(pts.x1 + 25, pts.y1 + 25, pts.x2 + 25, pts.y2 + 25, {
        wireThickness: line.wireThickness,
        lineStyle: line.lineStyle,
        stroke: line.stroke,
        strokeWidth: line.strokeWidth
      });
      canvas.add(nl);
      canvas.add(nlbl);
      canvas.setActiveObject(nl);
      ensureLayerOrder();
      pushHistory();
      syncPropertiesPanel();
      return;
    }

    active.clone((cloned) => {
      cloned.set({
        left: active.left + 25,
        top: active.top + 25,
        tnebId: S.generateId(active.tnebType || "obj")
      });
      canvas.add(cloned);
      canvas.setActiveObject(cloned);
      ensureLayerOrder();
      pushHistory();
      syncPropertiesPanel();
    }, S.TNEB_CUSTOM_PROPS);
  }

  /* -------------------- Sample Sketch & AI Digitize -------------------- */
  function clearDigitizedLayer(keepTitleBlock = true) {
    const canvas = state.canvas;
    canvas.getObjects()
      .filter((o) => {
        if (!o.tnebRole) return false;
        if (["sheet_bg", "grid", "bg_sketch"].includes(o.tnebRole)) return false;
        if (keepTitleBlock && o.tnebRole === "title_block") return false;
        return true;
      })
      .forEach((o) => canvas.remove(o));
    canvas.discardActiveObject();
    canvas.requestRenderAll();
  }

  function loadSampleSketch() {
    const roughUrl = Sample.generateRoughSketchDataUrl();
    const sampleData = Sample.getSampleNormalizedData();
    const preset = getActivePreset();

    // Clear previous digitized objects
    clearDigitizedLayer(false);
    state.pdfDoc = null;
    document.getElementById("pdfPageControls").hidden = true;

    // Load rough sample image as background reference layer
    state.bgOpacity = 0.35;
    document.getElementById("bgOpacitySlider").value = 35;
    document.getElementById("bgOpacityValue").textContent = "35%";

    fabric.Image.fromURL(roughUrl, (img) => {
      state.canvas.getObjects()
        .filter((o) => o.tnebRole === "bg_sketch")
        .forEach((o) => state.canvas.remove(o));

      const pad = 20;
      const maxW = preset.width - pad * 2;
      const maxH = preset.height - pad * 2;
      const scale = Math.min(maxW / img.width, maxH / img.height);
      const dispW = img.width * scale;
      const dispH = img.height * scale;
      const left = (preset.width - dispW) / 2;
      const top = (preset.height - dispH) / 2;

      img.set({
        left, top, scaleX: scale, scaleY: scale,
        originX: "left", originY: "top",
        opacity: state.bgOpacity,
        selectable: false, evented: false,
        tnebRole: "bg_sketch"
      });
      state.bgDataUrl = roughUrl;
      state.bgBounds = { left, top, width: dispW, height: dispH };
      state.canvas.add(img);

      // Render digitized vectors mapped to same bounds
      AI.renderNormalizedDataToCanvas(state.canvas, sampleData, state.bgBounds, false);

      // Update Title Block
      state.titleBlockData = { ...sampleData.titleBlock };
      state.titleBlockVisible = true;
      renderTitleBlock(false);
      ensureLayerOrder();
      fitSheetToViewport();
      pushHistory();
      showToast("Sample TNEB sketch loaded! Drag poles, double-click wire specs, or adjust Sketch opacity.", "success", 5000);
    });
  }

  async function runAiAutoDigitize() {
    if (!state.bgDataUrl) {
      showToast("Upload a PDF/Image (or load Sample Sketch) first before running AI Auto-Digitize.", "warning");
      return;
    }

    if (!AI.getApiKey()) {
      showToast("Please enter your free Gemini API key in Settings first.", "warning");
      openApiSettingsModal();
      return;
    }

    const btn = document.getElementById("aiDigitizeBtn");
    const origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span><span>Digitizing...</span>`;

    try {
      const result = await AI.analyzeSketchImage(state.bgDataUrl);
      const preset = getActivePreset();
      const bounds = state.bgBounds || { left: 20, top: 20, width: preset.width - 40, height: preset.height - 40 };

      const created = AI.renderNormalizedDataToCanvas(state.canvas, result, bounds, true);
      ensureLayerOrder();
      pushHistory();
      showToast(`AI Auto-Digitize complete! Created ${created.length} editable vector objects.`, "success", 4500);
    } catch (err) {
      console.error("AI Auto-Digitize Error:", err);
      if (err.code === "MISSING_API_KEY") {
        openApiSettingsModal();
      } else if (err.status === 429) {
        showToast("Gemini API rate limit reached (429). Wait a few seconds and try again.", "error", 6000);
      } else if (err.status === 400 || err.status === 401 || err.status === 403) {
        showToast(`Gemini API key/model error (${err.status}): ${err.message}`, "error", 6000);
      } else {
        showToast(`AI Digitization failed: ${err.message}`, "error", 6000);
      }
    } finally {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }

  /* -------------------- Modals -------------------- */
  function openApiSettingsModal() {
    document.getElementById("geminiApiKeyInput").value = AI.getApiKey();
    document.getElementById("geminiModelSelect").value = AI.getModel();
    document.getElementById("apiSettingsModal").hidden = false;
  }

  function closeApiSettingsModal() {
    document.getElementById("apiSettingsModal").hidden = true;
  }

  function openTitleBlockModal() {
    document.getElementById("tbSubstation").value = state.titleBlockData.substation || "";
    document.getElementById("tbFeeder").value = state.titleBlockData.feeder || "";
    document.getElementById("tbLoadHp").value = state.titleBlockData.loadHp || "";
    document.getElementById("tbExltSpecs").value = state.titleBlockData.exltSpecs || "";
    document.getElementById("tbLocation").value = state.titleBlockData.location || "";
    document.getElementById("tbDrawnBy").value = state.titleBlockData.drawnBy || "";
    document.getElementById("tbVisibleCheck").checked = state.titleBlockVisible;
    document.getElementById("titleBlockModal").hidden = false;
  }

  function closeTitleBlockModal() {
    document.getElementById("titleBlockModal").hidden = true;
  }

  /* -------------------- JSON Import -------------------- */
  function handleJsonImport(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const payload = JSON.parse(ev.target.result);
        if (!payload || !Array.isArray(payload.objects)) {
          throw new Error("Invalid TNEB sketch project JSON.");
        }
        if (payload.sheetPresetKey && S.SHEET_PRESETS[payload.sheetPresetKey]) {
          state.sheetPresetKey = payload.sheetPresetKey;
          document.getElementById("sheetPresetSelect").value = payload.sheetPresetKey;
        }
        if (payload.titleBlockData) {
          state.titleBlockData = payload.titleBlockData;
        }
        state.titleBlockVisible = payload.titleBlockVisible !== false;

        rebuildSheetAndGrid();
        clearDigitizedLayer(false);

        if (payload.bgDataUrl) {
          state.bgOpacity = payload.bgOpacity != null ? payload.bgOpacity : 0.45;
          document.getElementById("bgOpacitySlider").value = Math.round(state.bgOpacity * 100);
          document.getElementById("bgOpacityValue").textContent = `${Math.round(state.bgOpacity * 100)}%`;
          setBackgroundImageDataUrl(payload.bgDataUrl);
        }

        fabric.util.enlivenObjects(payload.objects, (enlivened) => {
          enlivened.forEach((obj) => {
            if (obj.tnebRole === "wire_line") S.attachWireLineControls(obj);
            state.canvas.add(obj);
          });
          renderTitleBlock(false);
          ensureLayerOrder();
          fitSheetToViewport();
          pushHistory();
          showToast("Project JSON loaded successfully.", "success");
        });
      } catch (err) {
        showToast(`Could not load JSON project: ${err.message}`, "error");
      }
    };
    reader.readAsText(file);
  }

  /* -------------------- Initialization -------------------- */
  function initCanvas() {
    const wrapper = document.getElementById("canvasWrapper");
    const canvas = new fabric.Canvas("sketchCanvas", {
      width: wrapper.clientWidth || 900,
      height: wrapper.clientHeight || 620,
      preserveObjectStacking: true,
      selection: true,
      stopContextMenu: true
    });
    state.canvas = canvas;

    rebuildSheetAndGrid();
    renderTitleBlock(false);
    fitSheetToViewport();
    pushHistory();

    // Responsive resize
    const ro = new ResizeObserver(() => {
      if (wrapper.clientWidth > 0 && wrapper.clientHeight > 0) {
        canvas.setWidth(wrapper.clientWidth);
        canvas.setHeight(wrapper.clientHeight);
        canvas.requestRenderAll();
      }
    });
    ro.observe(wrapper);

    // Selection events -> Right Properties Panel
    canvas.on("selection:created", syncPropertiesPanel);
    canvas.on("selection:updated", syncPropertiesPanel);
    canvas.on("selection:cleared", syncPropertiesPanel);

    // Live movement: keep snapped wire lines & centered wire_labels in sync
    canvas.on("object:moving", (e) => {
      const target = e.target;
      if (!target) return;

      if (target.tnebRole === "symbol") {
        if (state.gridVisible) {
          target.set({
            left: Math.round(target.left / (GRID_SIZE / 2)) * (GRID_SIZE / 2),
            top: Math.round(target.top / (GRID_SIZE / 2)) * (GRID_SIZE / 2)
          });
        }
        updateLinesAttachedToSymbol(target);
      } else if (target.type === "activeSelection") {
        target.getObjects().forEach((child) => {
          if (child.tnebRole === "symbol") {
            // Compute world coords inside activeSelection
            const m = target.calcTransformMatrix();
            const pt = fabric.util.transformPoint(new fabric.Point(child.left, child.top), m);
            canvas.getObjects().forEach((obj) => {
              if (obj.tnebRole !== "wire_line") return;
              const pts = S.getLineEndpoints(obj);
              let changed = false;
              let nx1 = pts.x1, ny1 = pts.y1, nx2 = pts.x2, ny2 = pts.y2;
              if (obj.startNodeId === child.tnebId) { nx1 = pt.x; ny1 = pt.y; changed = true; }
              if (obj.endNodeId === child.tnebId) { nx2 = pt.x; ny2 = pt.y; changed = true; }
              if (changed) {
                S.setLineEndpoints(obj, nx1, ny1, nx2, ny2);
                S.syncWireLabelPosition(canvas, obj);
              }
            });
          }
        });
      } else if (target.tnebRole === "wire_line") {
        target.startNodeId = null;
        target.endNodeId = null;
        S.syncWireLabelPosition(canvas, target);
      }
      syncPropertiesPanel();
    });

    canvas.on("object:modified", (e) => {
      const target = e.target;
      if (target && target.tnebRole === "wire_line") {
        S.syncWireLabelPosition(canvas, target);
      }
      pushHistory();
      syncPropertiesPanel();
    });

    // Inline IText editing sync for wire_label
    canvas.on("text:changed", (e) => {
      const target = e.target;
      if (target && target.tnebRole === "wire_label") {
        target.wireThickness = target.text;
        const line = S.findWireLine(canvas, target.linkedLineId);
        if (line) line.wireThickness = target.text;
        syncPropertiesPanel();
      } else if (target && target.tnebRole === "text") {
        syncPropertiesPanel();
      }
    });

    canvas.on("text:editing:exited", () => {
      pushHistory();
      syncPropertiesPanel();
    });

    // Double-click handler: wire_line opens inline edit on its wire_label; title_block opens modal
    canvas.on("mouse:dblclick", (opt) => {
      const target = opt.target;
      if (!target) return;
      if (target.tnebRole === "wire_line") {
        const label = S.findWireLabel(canvas, target.tnebId);
        if (label) {
          canvas.setActiveObject(label);
          label.enterEditing();
          label.selectAll();
          canvas.requestRenderAll();
        }
      } else if (target.tnebRole === "title_block") {
        openTitleBlockModal();
      }
    });

    // Mouse Wheel Zoom
    canvas.on("mouse:wheel", (opt) => {
      const delta = opt.e.deltaY;
      let zoom = canvas.getZoom();
      zoom *= 0.999 ** delta;
      zoom = Math.max(0.25, Math.min(4.0, zoom));
      canvas.zoomToPoint({ x: opt.e.offsetX, y: opt.e.offsetY }, zoom);
      updateZoomReadout();
      opt.e.preventDefault();
      opt.e.stopPropagation();
    });

    // Mouse Down / Move / Up for Pan & Draw Wire Mode
    canvas.on("mouse:down", (opt) => {
      const evt = opt.e;
      // Middle mouse, pan mode, or Space held -> Pan
      if (evt.button === 1 || state.mode === "pan" || state.spaceHeld) {
        state.isPanning = true;
        state.lastPanPt = { x: evt.clientX, y: evt.clientY };
        canvas.defaultCursor = "grabbing";
        return;
      }

      if (state.mode === "wire" && evt.button === 0) {
        const pointer = canvas.getPointer(evt);
        const snapped = snapPoint(pointer.x, pointer.y);

        if (!state.wireDraftStart) {
          state.wireDraftStart = snapped;
          state.wireDraftPreview = new fabric.Line([snapped.x, snapped.y, snapped.x, snapped.y], {
            stroke: "#1d4ed8",
            strokeWidth: 2,
            strokeDashArray: [6, 4],
            selectable: false,
            evented: false,
            tnebRole: "temp_overlay"
          });
          canvas.add(state.wireDraftPreview);
        } else {
          const start = state.wireDraftStart;
          const end = snapped;
          const dist = Math.hypot(end.x - start.x, end.y - start.y);
          cancelWireDraft();

          if (dist > 6) {
            const { line, label } = S.createWireLine(start.x, start.y, end.x, end.y, {
              wireThickness: "30m",
              startNodeId: start.nodeId,
              endNodeId: end.nodeId
            });
            canvas.add(line);
            canvas.add(label);
            ensureLayerOrder();
            pushHistory();
          }
        }
      }
    });

    canvas.on("mouse:move", (opt) => {
      const evt = opt.e;
      const pointer = canvas.getPointer(evt);
      document.getElementById("statusCoords").textContent = `X: ${Math.round(pointer.x)}, Y: ${Math.round(pointer.y)}`;

      if (state.isPanning && state.lastPanPt) {
        const vpt = canvas.viewportTransform;
        vpt[4] += evt.clientX - state.lastPanPt.x;
        vpt[5] += evt.clientY - state.lastPanPt.y;
        state.lastPanPt = { x: evt.clientX, y: evt.clientY };
        canvas.requestRenderAll();
        return;
      }

      if (state.mode === "wire") {
        const snapped = snapPoint(pointer.x, pointer.y);
        showSnapRing(snapped.x, snapped.y, snapped.snappedToNode);
        if (state.wireDraftPreview && state.wireDraftStart) {
          state.wireDraftPreview.set({ x2: snapped.x, y2: snapped.y });
        }
        canvas.requestRenderAll();
      }
    });

    canvas.on("mouse:up", () => {
      if (state.isPanning) {
        state.isPanning = false;
        state.lastPanPt = null;
        canvas.defaultCursor = state.mode === "pan" ? "grab" : (state.mode === "wire" ? "crosshair" : "default");
      }
    });
  }

  function bindUIEvents() {
    // Upload PDF / Image
    const fileInput = document.getElementById("fileInput");
    document.getElementById("uploadBtn").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        handleFileUpload(e.target.files[0]);
        e.target.value = "";
      }
    });

    // PDF Pager
    document.getElementById("prevPdfPageBtn").addEventListener("click", () => {
      if (state.pdfPageNum > 1) {
        state.pdfPageNum -= 1;
        renderPdfPage(state.pdfPageNum);
      }
    });
    document.getElementById("nextPdfPageBtn").addEventListener("click", () => {
      if (state.pdfPageNum < state.pdfTotalPages) {
        state.pdfPageNum += 1;
        renderPdfPage(state.pdfPageNum);
      }
    });

    // Sample Sketch & AI Digitize
    document.getElementById("loadSampleBtn").addEventListener("click", loadSampleSketch);
    document.getElementById("aiDigitizeBtn").addEventListener("click", runAiAutoDigitize);

    // API Settings Modal
    document.getElementById("apiSettingsBtn").addEventListener("click", openApiSettingsModal);
    document.getElementById("closeApiModalBtn").addEventListener("click", closeApiSettingsModal);
    document.getElementById("cancelApiModalBtn").addEventListener("click", closeApiSettingsModal);
    document.getElementById("toggleKeyVisBtn").addEventListener("click", () => {
      const inp = document.getElementById("geminiApiKeyInput");
      const btn = document.getElementById("toggleKeyVisBtn");
      const isPass = inp.type === "password";
      inp.type = isPass ? "text" : "password";
      btn.textContent = isPass ? "Hide" : "Show";
    });
    document.getElementById("saveApiKeyBtn").addEventListener("click", () => {
      AI.setApiKey(document.getElementById("geminiApiKeyInput").value);
      AI.setModel(document.getElementById("geminiModelSelect").value);
      closeApiSettingsModal();
      showToast("Gemini API settings saved in browser localStorage.", "success");
    });
    document.getElementById("clearApiKeyBtn").addEventListener("click", () => {
      AI.setApiKey("");
      document.getElementById("geminiApiKeyInput").value = "";
      showToast("Saved API key cleared.", "info");
    });

    // Title Block Modal
    document.getElementById("editTitleBlockBtn").addEventListener("click", openTitleBlockModal);
    document.getElementById("closeTbModalBtn").addEventListener("click", closeTitleBlockModal);
    document.getElementById("cancelTbModalBtn").addEventListener("click", closeTitleBlockModal);
    document.getElementById("saveTbModalBtn").addEventListener("click", () => {
      state.titleBlockData = {
        substation: document.getElementById("tbSubstation").value.trim(),
        feeder: document.getElementById("tbFeeder").value.trim(),
        loadHp: document.getElementById("tbLoadHp").value.trim(),
        exltSpecs: document.getElementById("tbExltSpecs").value.trim(),
        location: document.getElementById("tbLocation").value.trim(),
        drawnBy: document.getElementById("tbDrawnBy").value.trim()
      };
      state.titleBlockVisible = document.getElementById("tbVisibleCheck").checked;
      renderTitleBlock(true);
      pushHistory();
      closeTitleBlockModal();
      showToast("Title Block updated.", "success");
    });

    // Undo / Redo
    document.getElementById("undoBtn").addEventListener("click", undo);
    document.getElementById("redoBtn").addEventListener("click", redo);

    // Zoom Controls
    document.getElementById("zoomInBtn").addEventListener("click", () => {
      const z = Math.min(4, state.canvas.getZoom() * 1.2);
      state.canvas.zoomToPoint({ x: state.canvas.getWidth() / 2, y: state.canvas.getHeight() / 2 }, z);
      updateZoomReadout();
    });
    document.getElementById("zoomOutBtn").addEventListener("click", () => {
      const z = Math.max(0.25, state.canvas.getZoom() / 1.2);
      state.canvas.zoomToPoint({ x: state.canvas.getWidth() / 2, y: state.canvas.getHeight() / 2 }, z);
      updateZoomReadout();
    });
    document.getElementById("zoomResetBtn").addEventListener("click", fitSheetToViewport);

    // Grid Toggle
    document.getElementById("gridToggleBtn").addEventListener("click", (e) => {
      state.gridVisible = !state.gridVisible;
      e.currentTarget.classList.toggle("active", state.gridVisible);
      e.currentTarget.setAttribute("aria-pressed", String(state.gridVisible));
      rebuildSheetAndGrid();
    });

    // Background Opacity Slider
    const opacitySlider = document.getElementById("bgOpacitySlider");
    opacitySlider.addEventListener("input", () => {
      const val = Number(opacitySlider.value);
      document.getElementById("bgOpacityValue").textContent = `${val}%`;
      state.bgOpacity = val / 100;
      const bgObj = state.canvas.getObjects().find((o) => o.tnebRole === "bg_sketch");
      if (bgObj) {
        bgObj.set("opacity", state.bgOpacity);
        state.canvas.requestRenderAll();
      }
    });

    // Sheet Size Selector
    document.getElementById("sheetPresetSelect").addEventListener("change", (e) => {
      state.sheetPresetKey = e.target.value;
      rebuildSheetAndGrid();
      renderTitleBlock(false);
      fitSheetToViewport();
      pushHistory();
    });

    // Clear Digitized Layer
    document.getElementById("clearVectorsBtn").addEventListener("click", () => {
      clearDigitizedLayer(true);
      pushHistory();
      syncPropertiesPanel();
      showToast("Digitized vector layer cleared.", "info");
    });

    // Tool Mode Buttons
    document.getElementById("modeSelectBtn").addEventListener("click", () => setMode("select"));
    document.getElementById("modeWireBtn").addEventListener("click", () => setMode("wire"));
    document.getElementById("modePanBtn").addEventListener("click", () => setMode("pan"));

    // Symbol Library: Click & Drag-and-Drop
    document.querySelectorAll(".symbol-card").forEach((card) => {
      const symType = card.dataset.symbol;
      card.addEventListener("click", () => {
        setMode("select");
        placeSymbolAt(symType);
      });
      card.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("text/tneb-symbol", symType);
        e.dataTransfer.effectAllowed = "copy";
      });
    });

    // Canvas Drop Target (for symbols OR PDF/Image files)
    const wrapper = document.getElementById("canvasWrapper");
    wrapper.addEventListener("dragover", (e) => {
      e.preventDefault();
      wrapper.classList.add("drag-over");
    });
    wrapper.addEventListener("dragleave", () => wrapper.classList.remove("drag-over"));
    wrapper.addEventListener("drop", (e) => {
      e.preventDefault();
      wrapper.classList.remove("drag-over");

      const symType = e.dataTransfer.getData("text/tneb-symbol");
      if (symType) {
        setMode("select");
        const rect = wrapper.getBoundingClientRect();
        const pt = fabric.util.transformPoint(
          new fabric.Point(e.clientX - rect.left, e.clientY - rect.top),
          fabric.util.invertTransform(state.canvas.viewportTransform)
        );
        placeSymbolAt(symType, pt.x, pt.y);
        return;
      }

      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleFileUpload(e.dataTransfer.files[0]);
      }
    });

    // Download Dropdown & Exporters
    const dropdown = document.getElementById("downloadDropdown");
    const menuBtn = document.getElementById("downloadMenuBtn");
    menuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = dropdown.classList.toggle("open");
      menuBtn.setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("click", (e) => {
      if (!dropdown.contains(e.target)) {
        dropdown.classList.remove("open");
        menuBtn.setAttribute("aria-expanded", "false");
      }
    });

    document.querySelectorAll("[data-export]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const format = btn.dataset.export;
        const includeBg = document.getElementById("exportIncludeBg").checked;
        const preset = getActivePreset();
        dropdown.classList.remove("open");

        try {
          if (format === "svg") {
            Exporter.exportSVG(state.canvas, preset.width, preset.height, includeBg);
            showToast("Exported editable SVG drawing.", "success");
          } else if (format === "pdf") {
            Exporter.exportPDF(state.canvas, preset, includeBg);
            showToast(`Exported printable ${preset.name} vector PDF.`, "success");
          } else if (format === "png3x") {
            Exporter.exportPNG(state.canvas, preset.width, preset.height, 3, includeBg);
            showToast("Exported 3x HD PNG image.", "success");
          } else if (format === "png2x") {
            Exporter.exportPNG(state.canvas, preset.width, preset.height, 2, includeBg);
            showToast("Exported 2x PNG image.", "success");
          } else if (format === "json") {
            Exporter.exportJSON(state.canvas, state, includeBg);
            showToast("Saved project JSON file.", "success");
          }
        } catch (err) {
          console.error("Export failed:", err);
          showToast(`Export failed: ${err.message}`, "error");
        }
      });
    });

    const jsonInput = document.getElementById("jsonImportInput");
    document.getElementById("importJsonBtn").addEventListener("click", () => {
      dropdown.classList.remove("open");
      jsonInput.click();
    });
    jsonInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        handleJsonImport(e.target.files[0]);
        e.target.value = "";
      }
    });

    // Mobile drawer toggles
    document.getElementById("toggleSidebarBtn").addEventListener("click", () => {
      document.getElementById("leftSidebar").classList.toggle("open");
      document.getElementById("rightSidebar").classList.remove("open");
    });
    document.getElementById("togglePropsBtn").addEventListener("click", () => {
      document.getElementById("rightSidebar").classList.toggle("open");
      document.getElementById("leftSidebar").classList.remove("open");
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      const activeEl = document.activeElement;
      const inTextField = activeEl && ["INPUT", "TEXTAREA", "SELECT"].includes(activeEl.tagName);
      const activeObj = state.canvas && state.canvas.getActiveObject();
      const editingCanvasText = activeObj && activeObj.isEditing;

      if (e.code === "Space" && !inTextField && !editingCanvasText) {
        if (!state.spaceHeld) {
          state.spaceHeld = true;
          state.canvas.defaultCursor = "grab";
        }
        e.preventDefault();
        return;
      }

      if (inTextField || editingCanvasText) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
        e.preventDefault();
        fileInput.click();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelectedObjects();
      } else if (e.key === "Escape") {
        if (state.mode === "wire") setMode("select");
        closeApiSettingsModal();
        closeTitleBlockModal();
      } else if (e.key.toLowerCase() === "v" && !e.ctrlKey && !e.metaKey) {
        setMode("select");
      } else if (e.key.toLowerCase() === "l" && !e.ctrlKey && !e.metaKey) {
        setMode("wire");
      }
    });

    document.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        state.spaceHeld = false;
        if (!state.isPanning) {
          state.canvas.defaultCursor = state.mode === "pan" ? "grab" : (state.mode === "wire" ? "crosshair" : "default");
        }
      }
    });
  }

  // Expose minimal hooks for symbol controls
  global.TnebApp = {
    snapPoint,
    onObjectModifiedLive: () => syncPropertiesPanel()
  };

  document.addEventListener("DOMContentLoaded", () => {
    initCanvas();
    bindPropertyInputs();
    bindUIEvents();
  });
})(window);
