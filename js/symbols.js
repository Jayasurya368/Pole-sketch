/**
 * TNEB Pole Sketch Digitizer — Vector Symbols, Wire Lines & Title Block
 */
(function (global) {
  "use strict";

  const TNEB_CUSTOM_PROPS = [
    "tnebId",
    "tnebType",
    "tnebRole",
    "tnebLabel",
    "linkedLineId",
    "wireThickness",
    "lineStyle",
    "startNodeId",
    "endNodeId",
    "strokeColor",
    "baseStrokeWidth"
  ];

  const SHEET_PRESETS = {
    A4_L: { name: "A4 Landscape", width: 1123, height: 794, pdfFormat: "a4", orientation: "landscape" },
    A4_P: { name: "A4 Portrait", width: 794, height: 1123, pdfFormat: "a4", orientation: "portrait" },
    A3_L: { name: "A3 Landscape", width: 1587, height: 1123, pdfFormat: "a3", orientation: "landscape" }
  };

  let idCounter = 1;
  function generateId(prefix = "tneb") {
    idCounter += 1;
    return `${prefix}_${Date.now().toString(36)}_${idCounter}`;
  }

  /**
   * Compute absolute canvas endpoints of a fabric.Line
   */
  function getLineEndpoints(line) {
    if (!line || line.type !== "line") {
      return { x1: 0, y1: 0, x2: 0, y2: 0 };
    }
    const pts = line.calcLinePoints();
    const matrix = line.calcTransformMatrix();
    const p1 = fabric.util.transformPoint(new fabric.Point(pts.x1, pts.y1), matrix);
    const p2 = fabric.util.transformPoint(new fabric.Point(pts.x2, pts.y2), matrix);
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
  }

  /**
   * Set absolute canvas endpoints on a fabric.Line
   */
  function setLineEndpoints(line, x1, y1, x2, y2) {
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const dx = x2 - x1;
    const dy = y2 - y1;
    line.set({
      x1: -dx / 2,
      y1: -dy / 2,
      x2: dx / 2,
      y2: dy / 2,
      left: cx,
      top: cy,
      width: Math.abs(dx),
      height: Math.abs(dy),
      angle: 0,
      scaleX: 1,
      scaleY: 1,
      originX: "center",
      originY: "center"
    });
    line.setCoords();
  }

  /**
   * Find the wire_label paired with a wire_line
   */
  function findWireLabel(canvas, lineId) {
    if (!canvas || !lineId) return null;
    return canvas.getObjects().find(
      (obj) => obj.tnebRole === "wire_label" && obj.linkedLineId === lineId
    ) || null;
  }

  /**
   * Find the wire_line paired with a wire_label
   */
  function findWireLine(canvas, lineId) {
    if (!canvas || !lineId) return null;
    return canvas.getObjects().find(
      (obj) => obj.tnebRole === "wire_line" && obj.tnebId === lineId
    ) || null;
  }

  /**
   * Keep the wire_thickness / span label centered along its wire line
   */
  function syncWireLabelPosition(canvas, line) {
    if (!canvas || !line) return;
    const label = findWireLabel(canvas, line.tnebId);
    if (!label) return;
    const pts = getLineEndpoints(line);
    const mx = (pts.x1 + pts.x2) / 2;
    const my = (pts.y1 + pts.y2) / 2;
    label.set({
      left: mx,
      top: my,
      originX: "center",
      originY: "center",
      text: String(line.wireThickness != null ? line.wireThickness : label.text || "")
    });
    label.setCoords();
  }

  /**
   * Custom endpoint control handle for LT Wire Lines
   */
  function makeLineEndpointControl(which) {
    return new fabric.Control({
      positionHandler: function (dim, finalMatrix, fabricObject) {
        const pts = getLineEndpoints(fabricObject);
        const pt = which === 1 ? { x: pts.x1, y: pts.y1 } : { x: pts.x2, y: pts.y2 };
        const vpt = fabricObject.canvas ? fabricObject.canvas.viewportTransform : [1, 0, 0, 1, 0, 0];
        return fabric.util.transformPoint(new fabric.Point(pt.x, pt.y), vpt);
      },
      actionHandler: function (eventData, transform, x, y) {
        const line = transform.target;
        const pts = getLineEndpoints(line);
        const snapper = global.TnebApp && global.TnebApp.snapPoint
          ? global.TnebApp.snapPoint(x, y, line.tnebId)
          : { x, y, nodeId: null };
        if (which === 1) {
          line.startNodeId = snapper.nodeId || null;
          setLineEndpoints(line, snapper.x, snapper.y, pts.x2, pts.y2);
        } else {
          line.endNodeId = snapper.nodeId || null;
          setLineEndpoints(line, pts.x1, pts.y1, snapper.x, snapper.y);
        }
        syncWireLabelPosition(line.canvas, line);
        if (global.TnebApp && global.TnebApp.onObjectModifiedLive) {
          global.TnebApp.onObjectModifiedLive(line);
        }
        return true;
      },
      actionName: "modifyLineEndpoint",
      cursorStyle: "crosshair",
      render: function (ctx, left, top) {
        ctx.save();
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#1d4ed8";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(left, top, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    });
  }

  /**
   * Apply custom endpoint controls to a wire_line object (also called after JSON load)
   */
  function attachWireLineControls(line) {
    line.controls = {
      p1: makeLineEndpointControl(1),
      p2: makeLineEndpointControl(2)
    };
    line.hasBorders = false;
    line.lockScalingX = true;
    line.lockScalingY = true;
    line.lockRotation = true;
    line.perPixelTargetFind = true;
    line.targetFindTolerance = 10;
    return line;
  }

  /**
   * Create a Transformer symbol (cross-lined rectangle)
   */
  function createTransformer(x, y, options = {}) {
    const w = options.width || 56;
    const h = options.height || 38;
    const stroke = options.stroke || "#0f172a";
    const strokeWidth = options.strokeWidth || 2;

    const rect = new fabric.Rect({
      left: -w / 2,
      top: -h / 2,
      width: w,
      height: h,
      fill: "#ffffff",
      stroke: stroke,
      strokeWidth: strokeWidth,
      strokeUniform: true
    });
    const diag1 = new fabric.Line([-w / 2, -h / 2, w / 2, h / 2], {
      stroke: stroke,
      strokeWidth: strokeWidth,
      strokeUniform: true
    });
    const diag2 = new fabric.Line([w / 2, -h / 2, -w / 2, h / 2], {
      stroke: stroke,
      strokeWidth: strokeWidth,
      strokeUniform: true
    });

    const group = new fabric.Group([rect, diag1, diag2], {
      left: x,
      top: y,
      originX: "center",
      originY: "center",
      angle: options.angle || 0,
      strokeUniform: true,
      tnebId: options.tnebId || generateId("tr"),
      tnebType: "transformer",
      tnebRole: "symbol",
      tnebLabel: options.label || "",
      strokeColor: stroke,
      baseStrokeWidth: strokeWidth
    });
    return group;
  }

  /**
   * Create an AGL symbol (hollow circle)
   */
  function createAGL(x, y, options = {}) {
    const r = options.radius || 18;
    const stroke = options.stroke || "#0f172a";
    const strokeWidth = options.strokeWidth || 2;

    return new fabric.Circle({
      left: x,
      top: y,
      radius: r,
      originX: "center",
      originY: "center",
      fill: "rgba(255,255,255,0.92)",
      stroke: stroke,
      strokeWidth: strokeWidth,
      strokeUniform: true,
      angle: options.angle || 0,
      tnebId: options.tnebId || generateId("agl"),
      tnebType: "agl",
      tnebRole: "symbol",
      tnebLabel: options.label || "",
      strokeColor: stroke,
      baseStrokeWidth: strokeWidth
    });
  }

  /**
   * Create an OHT symbol (circle with triangle inside)
   */
  function createOHT(x, y, options = {}) {
    const r = options.radius || 20;
    const stroke = options.stroke || "#0f172a";
    const strokeWidth = options.strokeWidth || 2;

    const circle = new fabric.Circle({
      left: 0,
      top: 0,
      radius: r,
      originX: "center",
      originY: "center",
      fill: "rgba(255,255,255,0.95)",
      stroke: stroke,
      strokeWidth: strokeWidth,
      strokeUniform: true
    });

    const triSide = r * 1.32;
    const triHeight = (Math.sqrt(3) / 2) * triSide;
    const triangle = new fabric.Triangle({
      left: 0,
      top: 2,
      width: triSide,
      height: triHeight,
      originX: "center",
      originY: "center",
      fill: "transparent",
      stroke: stroke,
      strokeWidth: strokeWidth,
      strokeUniform: true
    });

    return new fabric.Group([circle, triangle], {
      left: x,
      top: y,
      originX: "center",
      originY: "center",
      angle: options.angle || 0,
      strokeUniform: true,
      tnebId: options.tnebId || generateId("oht"),
      tnebType: "oht",
      tnebRole: "symbol",
      tnebLabel: options.label || "",
      strokeColor: stroke,
      baseStrokeWidth: strokeWidth
    });
  }

  /**
   * Create an Electric Pole node (filled small circle)
   */
  function createPole(x, y, options = {}) {
    const r = options.radius || 7;
    const stroke = options.stroke || "#0f172a";
    const strokeWidth = options.strokeWidth || 1.5;

    return new fabric.Circle({
      left: x,
      top: y,
      radius: r,
      originX: "center",
      originY: "center",
      fill: stroke,
      stroke: stroke,
      strokeWidth: strokeWidth,
      strokeUniform: true,
      tnebId: options.tnebId || generateId("pole"),
      tnebType: "pole",
      tnebRole: "symbol",
      tnebLabel: options.label || "",
      strokeColor: stroke,
      baseStrokeWidth: strokeWidth
    });
  }

  /**
   * Create an editable Text Label
   */
  function createTextLabel(x, y, text = "Label", options = {}) {
    const fill = options.fill || "#0f172a";
    const fontSize = options.fontSize || 14;
    return new fabric.IText(String(text), {
      left: x,
      top: y,
      originX: options.originX || "center",
      originY: options.originY || "center",
      fontFamily: "Inter, Segoe UI, Arial, sans-serif",
      fontSize: fontSize,
      fontWeight: options.fontWeight || "600",
      fill: fill,
      backgroundColor: options.backgroundColor || "",
      angle: options.angle || 0,
      tnebId: options.tnebId || generateId("txt"),
      tnebType: "text",
      tnebRole: "text",
      strokeColor: fill
    });
  }

  /**
   * Create an LT Wire Line + centered editable wire_thickness label
   */
  function createWireLine(x1, y1, x2, y2, options = {}) {
    const lineId = options.tnebId || generateId("wire");
    const stroke = options.stroke || "#0f172a";
    const strokeWidth = options.strokeWidth || 2;
    const style = options.lineStyle === "dashed" ? "dashed" : "solid";
    const wireThickness = options.wireThickness != null ? String(options.wireThickness) : "30m";

    const line = new fabric.Line([x1, y1, x2, y2], {
      stroke: stroke,
      strokeWidth: strokeWidth,
      strokeDashArray: style === "dashed" ? [8, 5] : null,
      strokeLineCap: "round",
      originX: "center",
      originY: "center",
      tnebId: lineId,
      tnebType: "wire_line",
      tnebRole: "wire_line",
      wireThickness: wireThickness,
      lineStyle: style,
      startNodeId: options.startNodeId || null,
      endNodeId: options.endNodeId || null,
      strokeColor: stroke,
      baseStrokeWidth: strokeWidth
    });
    setLineEndpoints(line, x1, y1, x2, y2);
    attachWireLineControls(line);

    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const label = new fabric.IText(wireThickness, {
      left: mx,
      top: my,
      originX: "center",
      originY: "center",
      fontFamily: "Inter, Segoe UI, Arial, sans-serif",
      fontSize: options.fontSize || 12,
      fontWeight: "700",
      fill: options.labelColor || "#1e3a8a",
      backgroundColor: "#ffffff",
      padding: 2,
      hasRotatingPoint: false,
      lockScalingX: true,
      lockScalingY: true,
      tnebId: generateId("wlbl"),
      tnebType: "wire_label",
      tnebRole: "wire_label",
      linkedLineId: lineId,
      wireThickness: wireThickness,
      strokeColor: options.labelColor || "#1e3a8a"
    });

    return { line, label };
  }

  /**
   * Build the bottom-right TNEB Title Block & Reference Legend vector group
   */
  function createTitleBlock(sheetWidth, sheetHeight, data = {}) {
    const w = 360;
    const h = 152;
    const margin = 20;
    const left = data.left != null ? data.left : sheetWidth - w / 2 - margin;
    const top = data.top != null ? data.top : sheetHeight - h / 2 - margin;

    const stroke = "#0f172a";
    const items = [];

    // Background box
    items.push(new fabric.Rect({
      left: 0,
      top: 0,
      width: w,
      height: h,
      fill: "#ffffff",
      stroke: stroke,
      strokeWidth: 1.5
    }));

    // Header bar
    items.push(new fabric.Rect({
      left: 0,
      top: 0,
      width: w,
      height: 22,
      fill: "#0f172a",
      stroke: stroke,
      strokeWidth: 1
    }));

    items.push(new fabric.Text("TNEB / TANGEDCO — POLE SKETCH & EXLT SCHEDULE", {
      left: w / 2,
      top: 11,
      originX: "center",
      originY: "center",
      fontSize: 10,
      fontWeight: "700",
      fontFamily: "Inter, Segoe UI, Arial, sans-serif",
      fill: "#ffffff"
    }));

    // Grid rows
    const rowY = [22, 46, 70, 94, 118];
    rowY.forEach((y) => {
      items.push(new fabric.Line([0, y, w, y], { stroke: "#94a3b8", strokeWidth: 0.8 }));
    });
    // Vertical divider
    items.push(new fabric.Line([180, 22, 180, 94], { stroke: "#94a3b8", strokeWidth: 0.8 }));

    const addCell = (lbl, val, x, y, maxW) => {
      items.push(new fabric.Text(lbl, {
        left: x + 6,
        top: y + 4,
        fontSize: 8.5,
        fontWeight: "700",
        fontFamily: "Inter, Segoe UI, Arial, sans-serif",
        fill: "#475569"
      }));
      items.push(new fabric.Text(String(val || "-").slice(0, maxW), {
        left: x + 6,
        top: y + 13,
        fontSize: 9.5,
        fontWeight: "600",
        fontFamily: "Inter, Segoe UI, Arial, sans-serif",
        fill: "#0f172a"
      }));
    };

    addCell("SUBSTATION:", data.substation || "110/11kV SS", 0, 22, 28);
    addCell("FEEDER:", data.feeder || "11kV Rural Feeder", 180, 22, 28);
    addCell("LOAD (HP):", data.loadHp || "7.5 HP AGL", 0, 46, 28);
    addCell("EXLT SPECS:", data.exltSpecs || "4W 7/2.59 ACSR", 180, 46, 28);
    addCell("LOCATION / VILLAGE:", data.location || "O&M Section", 0, 70, 28);
    addCell("DRAWN / DATE:", data.drawnBy || "AE / O&M", 180, 70, 28);

    // Legend row (y = 94 to 152)
    items.push(new fabric.Text("LEGEND:", {
      left: 6,
      top: 99,
      fontSize: 8.5,
      fontWeight: "700",
      fontFamily: "Inter, Segoe UI, Arial, sans-serif",
      fill: "#475569"
    }));

    // Mini Transformer icon
    items.push(new fabric.Rect({ left: 10, top: 118, width: 18, height: 12, fill: "#fff", stroke: stroke, strokeWidth: 1.2 }));
    items.push(new fabric.Line([10, 118, 28, 130], { stroke: stroke, strokeWidth: 1.2 }));
    items.push(new fabric.Line([28, 118, 10, 130], { stroke: stroke, strokeWidth: 1.2 }));
    items.push(new fabric.Text("Transformer", { left: 32, top: 120, fontSize: 9, fontFamily: "Inter, sans-serif", fill: stroke }));

    // Mini AGL icon
    items.push(new fabric.Circle({ left: 102, top: 124, radius: 6, originX: "center", originY: "center", fill: "#fff", stroke: stroke, strokeWidth: 1.2 }));
    items.push(new fabric.Text("AGL", { left: 112, top: 120, fontSize: 9, fontFamily: "Inter, sans-serif", fill: stroke }));

    // Mini OHT icon
    items.push(new fabric.Circle({ left: 150, top: 124, radius: 6.5, originX: "center", originY: "center", fill: "#fff", stroke: stroke, strokeWidth: 1.2 }));
    items.push(new fabric.Triangle({ left: 150, top: 125, width: 8, height: 7, originX: "center", originY: "center", fill: "transparent", stroke: stroke, strokeWidth: 1.1 }));
    items.push(new fabric.Text("OHT", { left: 160, top: 120, fontSize: 9, fontFamily: "Inter, sans-serif", fill: stroke }));

    // Mini Pole icon
    items.push(new fabric.Circle({ left: 198, top: 124, radius: 4, originX: "center", originY: "center", fill: stroke }));
    items.push(new fabric.Text("Pole", { left: 206, top: 120, fontSize: 9, fontFamily: "Inter, sans-serif", fill: stroke }));

    // Mini LT Wire Line icon
    items.push(new fabric.Line([240, 124, 266, 124], { stroke: stroke, strokeWidth: 1.5 }));
    items.push(new fabric.Text("EXLT / LT Line", { left: 270, top: 120, fontSize: 9, fontFamily: "Inter, sans-serif", fill: stroke }));

    // Footer note
    items.push(new fabric.Text("Note: All spans in meters; wire gauge / thickness centered on lines.", {
      left: 8,
      top: 138,
      fontSize: 8,
      fontFamily: "Inter, sans-serif",
      fill: "#64748b"
    }));

    return new fabric.Group(items, {
      left: left,
      top: top,
      originX: "center",
      originY: "center",
      tnebId: "title_block_main",
      tnebType: "title_block",
      tnebRole: "title_block"
    });
  }

  /**
   * Update stroke color / stroke width on a symbol (Group or Shape)
   */
  function updateObjectStroke(obj, color, width) {
    if (!obj) return;
    if (color) {
      obj.strokeColor = color;
    }
    if (width != null && !Number.isNaN(width)) {
      obj.baseStrokeWidth = width;
    }

    if (obj.tnebRole === "text" || obj.tnebRole === "wire_label") {
      if (color) obj.set("fill", color);
      return;
    }

    if (obj.tnebType === "pole") {
      if (color) {
        obj.set({ fill: color, stroke: color });
      }
      if (width != null) obj.set("strokeWidth", width);
      return;
    }

    if (obj.type === "group") {
      obj.getObjects().forEach((child) => {
        if (color && child.stroke) child.set("stroke", color);
        if (width != null && child.strokeWidth != null) child.set("strokeWidth", width);
      });
    } else {
      if (color) obj.set("stroke", color);
      if (width != null) obj.set("strokeWidth", width);
    }
    obj.set("dirty", true);
  }

  global.TnebSymbols = {
    TNEB_CUSTOM_PROPS,
    SHEET_PRESETS,
    generateId,
    getLineEndpoints,
    setLineEndpoints,
    findWireLabel,
    findWireLine,
    syncWireLabelPosition,
    attachWireLineControls,
    createTransformer,
    createAGL,
    createOHT,
    createPole,
    createTextLabel,
    createWireLine,
    createTitleBlock,
    updateObjectStroke
  };
})(window);
