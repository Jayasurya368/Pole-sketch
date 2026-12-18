/**
 * TNEB Pole Sketch Digitizer — SVG, Vector PDF, High-Res PNG & JSON Exporter
 */
(function (global) {
  "use strict";

  function triggerDownload(blobOrUrl, filename) {
    const a = document.createElement("a");
    let url = blobOrUrl;
    let revoke = false;
    if (blobOrUrl instanceof Blob) {
      url = URL.createObjectURL(blobOrUrl);
      revoke = true;
    }
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    if (revoke) {
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
  }

  /**
   * Temporarily prepare canvas at 1:1 viewport and toggle grid / background visibility
   */
  function withCleanSheetExport(canvas, includeBg, fn) {
    const prevVpt = canvas.viewportTransform.slice();
    const gridObjects = [];
    const bgObjects = [];
    let sheetObj = null;
    let prevShadow = null;

    canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
    canvas.getObjects().forEach((obj) => {
      if (obj.tnebRole === "grid") {
        gridObjects.push({ obj, visible: obj.visible });
        obj.visible = false;
      } else if (obj.tnebRole === "bg_sketch") {
        bgObjects.push({ obj, visible: obj.visible });
        obj.visible = Boolean(includeBg);
      } else if (obj.tnebRole === "sheet_bg") {
        sheetObj = obj;
        prevShadow = obj.shadow;
        obj.shadow = null;
      }
    });
    canvas.discardActiveObject();
    canvas.renderAll();

    try {
      return fn();
    } finally {
      if (sheetObj) sheetObj.shadow = prevShadow;
      gridObjects.forEach(({ obj, visible }) => { obj.visible = visible; });
      bgObjects.forEach(({ obj, visible }) => { obj.visible = visible; });
      canvas.setViewportTransform(prevVpt);
      canvas.requestRenderAll();
    }
  }

  /**
   * Export clean SVG with real <text> elements
   */
  function exportSVG(canvas, sheetWidth, sheetHeight, includeBg) {
    const svg = withCleanSheetExport(canvas, includeBg, () => {
      return canvas.toSVG({
        viewBox: { x: 0, y: 0, width: sheetWidth, height: sheetHeight },
        width: `${sheetWidth}px`,
        height: `${sheetHeight}px`
      });
    });

    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    triggerDownload(blob, `tneb-pole-sketch-${Date.now()}.svg`);
  }

  /**
   * Export high-resolution PNG (2x or 3x)
   */
  function exportPNG(canvas, sheetWidth, sheetHeight, multiplier = 3, includeBg = false) {
    const dataUrl = withCleanSheetExport(canvas, includeBg, () => {
      return canvas.toDataURL({
        format: "png",
        left: 0,
        top: 0,
        width: sheetWidth,
        height: sheetHeight,
        multiplier: multiplier
      });
    });
    triggerDownload(dataUrl, `tneb-pole-sketch-${multiplier}x-${Date.now()}.png`);
  }

  /**
   * Parse CSS hex/rgb color to [r, g, b]
   */
  function parseColorRGB(colorStr, fallback = [15, 23, 42]) {
    if (!colorStr || colorStr === "transparent") return null;
    try {
      const c = new fabric.Color(colorStr);
      const src = c.getSource();
      if (src && src.length >= 3) {
        return [src[0], src[1], src[2]];
      }
    } catch (_) {
      // ignore
    }
    return fallback;
  }

  /**
   * Recursively draw Fabric vector objects into jsPDF for crisp printable output
   */
  function drawFabricObjectToPdf(doc, obj, parentMatrix, scale) {
    if (!obj || !obj.visible) return;
    if (obj.tnebRole === "grid" || obj.tnebRole === "sheet_bg") return;

    const localMatrix = obj.calcOwnMatrix();
    const matrix = parentMatrix
      ? fabric.util.multiplyTransformMatrices(parentMatrix, localMatrix)
      : localMatrix;

    const pt = (lx, ly) => {
      const p = fabric.util.transformPoint(new fabric.Point(lx, ly), matrix);
      return [p.x * scale, p.y * scale];
    };

    if (obj.type === "group") {
      obj.getObjects().forEach((child) => {
        drawFabricObjectToPdf(doc, child, matrix, scale);
      });
      return;
    }

    const strokeRGB = parseColorRGB(obj.stroke, null);
    const fillRGB = parseColorRGB(obj.fill, null);
    const strokeW = Math.max(0.4, (obj.strokeWidth || 1.5) * scale);

    doc.setLineWidth(strokeW);
    if (Array.isArray(obj.strokeDashArray) && obj.strokeDashArray.length >= 2) {
      doc.setLineDashPattern(obj.strokeDashArray.map((n) => n * scale), 0);
    } else {
      doc.setLineDashPattern([], 0);
    }

    if (obj.type === "line") {
      const pts = obj.calcLinePoints();
      const [x1, y1] = pt(pts.x1, pts.y1);
      const [x2, y2] = pt(pts.x2, pts.y2);
      if (strokeRGB) {
        doc.setDrawColor(strokeRGB[0], strokeRGB[1], strokeRGB[2]);
        doc.line(x1, y1, x2, y2);
      }
      doc.setLineDashPattern([], 0);
      return;
    }

    if (obj.type === "rect") {
      const hw = (obj.width || 0) / 2;
      const hh = (obj.height || 0) / 2;
      const corners = [
        pt(-hw, -hh),
        pt(hw, -hh),
        pt(hw, hh),
        pt(-hw, hh)
      ];
      // Check if axis-aligned
      const isAxisAligned = Math.abs(corners[0][1] - corners[1][1]) < 0.05;
      if (isAxisAligned) {
        const x = Math.min(corners[0][0], corners[2][0]);
        const y = Math.min(corners[0][1], corners[2][1]);
        const w = Math.abs(corners[2][0] - corners[0][0]);
        const h = Math.abs(corners[2][1] - corners[0][1]);
        let style = "";
        if (fillRGB && obj.fill !== "transparent") {
          doc.setFillColor(fillRGB[0], fillRGB[1], fillRGB[2]);
          style += "F";
        }
        if (strokeRGB && obj.strokeWidth > 0) {
          doc.setDrawColor(strokeRGB[0], strokeRGB[1], strokeRGB[2]);
          style += "D";
        }
        if (style) doc.rect(x, y, w, h, style);
      } else {
        // Rotated polygon lines
        if (strokeRGB) {
          doc.setDrawColor(strokeRGB[0], strokeRGB[1], strokeRGB[2]);
          for (let i = 0; i < 4; i++) {
            const a = corners[i];
            const b = corners[(i + 1) % 4];
            doc.line(a[0], a[1], b[0], b[1]);
          }
        }
      }
      doc.setLineDashPattern([], 0);
      return;
    }

    if (obj.type === "circle") {
      const [cx, cy] = pt(0, 0);
      const decomp = fabric.util.qrDecompose(matrix);
      const r = (obj.radius || 10) * Math.max(Math.abs(decomp.scaleX), Math.abs(decomp.scaleY)) * scale;
      let style = "";
      if (fillRGB && obj.fill !== "transparent") {
        doc.setFillColor(fillRGB[0], fillRGB[1], fillRGB[2]);
        style += "F";
      }
      if (strokeRGB && obj.strokeWidth > 0) {
        doc.setDrawColor(strokeRGB[0], strokeRGB[1], strokeRGB[2]);
        style += "D";
      }
      if (style) doc.circle(cx, cy, r, style);
      doc.setLineDashPattern([], 0);
      return;
    }

    if (obj.type === "triangle") {
      const hw = (obj.width || 0) / 2;
      const hh = (obj.height || 0) / 2;
      const [x1, y1] = pt(0, -hh);
      const [x2, y2] = pt(hw, hh);
      const [x3, y3] = pt(-hw, hh);
      let style = "";
      if (fillRGB && obj.fill !== "transparent") {
        doc.setFillColor(fillRGB[0], fillRGB[1], fillRGB[2]);
        style += "F";
      }
      if (strokeRGB && obj.strokeWidth > 0) {
        doc.setDrawColor(strokeRGB[0], strokeRGB[1], strokeRGB[2]);
        style += "D";
      }
      if (style) doc.triangle(x1, y1, x2, y2, x3, y3, style);
      doc.setLineDashPattern([], 0);
      return;
    }

    if (obj.type === "text" || obj.type === "i-text" || obj.type === "textbox") {
      const text = String(obj.text || "");
      if (!text.trim()) return;
      const decomp = fabric.util.qrDecompose(matrix);
      const fontPx = (obj.fontSize || 12) * Math.abs(decomp.scaleY);
      // Convert px to pt (approx 1px = 0.75pt at 96dpi, scaled by sheet-to-pdf factor)
      const fontPt = Math.max(5, fontPx * scale * 0.92);
      const textRGB = parseColorRGB(obj.fill, [15, 23, 42]);

      const [cx, cy] = pt(0, 0);

      // Optional background pill (e.g. wire_label)
      if (obj.backgroundColor) {
        const bgRGB = parseColorRGB(obj.backgroundColor, [255, 255, 255]);
        if (bgRGB) {
          const bw = (obj.width || text.length * fontPx * 0.55) * Math.abs(decomp.scaleX) * scale + 4 * scale;
          const bh = (obj.height || fontPx * 1.2) * Math.abs(decomp.scaleY) * scale + 2 * scale;
          doc.setFillColor(bgRGB[0], bgRGB[1], bgRGB[2]);
          doc.rect(cx - bw / 2, cy - bh / 2, bw, bh, "F");
        }
      }

      doc.setFont("helvetica", String(obj.fontWeight) === "700" || obj.fontWeight === "bold" ? "bold" : "normal");
      doc.setFontSize(fontPt);
      doc.setTextColor(textRGB[0], textRGB[1], textRGB[2]);

      const lines = text.split("\n");
      const lineStep = fontPx * 1.15 * scale;
      const startY = cy - ((lines.length - 1) * lineStep) / 2;
      lines.forEach((ln, idx) => {
        doc.text(ln, cx, startY + idx * lineStep, {
          align: "center",
          baseline: "middle",
          angle: decomp.angle ? -decomp.angle : 0
        });
      });
    }
  }

  /**
   * Export crisp printable A4/A3 vector PDF using jsPDF
   */
  function exportPDF(canvas, sheetPreset, includeBg = false) {
    if (!global.jspdf || !global.jspdf.jsPDF) {
      throw new Error("jsPDF library not loaded.");
    }
    const { jsPDF } = global.jspdf;
    const doc = new jsPDF({
      orientation: sheetPreset.orientation,
      unit: "mm",
      format: sheetPreset.pdfFormat
    });

    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const scale = Math.min(pageW / sheetPreset.width, pageH / sheetPreset.height);

    // Crisp white background
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, pageW, pageH, "F");

    // Optional background PDF/Image raster
    if (includeBg) {
      const bgObj = canvas.getObjects().find((o) => o.tnebRole === "bg_sketch");
      if (bgObj) {
        const bgDataUrl = withCleanSheetExport(canvas, true, () => {
          // Hide non-bg temporarily to capture clean bg raster
          const hidden = [];
          canvas.getObjects().forEach((o) => {
            if (o.tnebRole !== "bg_sketch" && o.tnebRole !== "sheet_bg" && o.visible) {
              hidden.push(o);
              o.visible = false;
            }
          });
          canvas.renderAll();
          const url = canvas.toDataURL({
            format: "png",
            left: 0,
            top: 0,
            width: sheetPreset.width,
            height: sheetPreset.height,
            multiplier: 2
          });
          hidden.forEach((o) => { o.visible = true; });
          canvas.renderAll();
          return url;
        });
        doc.addImage(bgDataUrl, "PNG", 0, 0, sheetPreset.width * scale, sheetPreset.height * scale);
      }
    }

    // Outer engineering border
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.35);
    doc.rect(3, 3, pageW - 6, pageH - 6, "D");

    // Draw all vector objects
    canvas.getObjects().forEach((obj) => {
      if (obj.tnebRole === "bg_sketch" || obj.tnebRole === "grid" || obj.tnebRole === "sheet_bg") {
        return;
      }
      drawFabricObjectToPdf(doc, obj, null, scale);
    });

    doc.save(`tneb-pole-sketch-${sheetPreset.pdfFormat}-${Date.now()}.pdf`);
  }

  /**
   * Export JSON project file
   */
  function exportJSON(canvas, state, includeBg = false) {
    const S = global.TnebSymbols;
    const vectorObjects = canvas.getObjects()
      .filter((o) => o.tnebRole !== "grid" && o.tnebRole !== "sheet_bg" && o.tnebRole !== "bg_sketch" && o.tnebRole !== "title_block")
      .map((o) => o.toObject(S.TNEB_CUSTOM_PROPS));

    const payload = {
      app: "TNEB Pole Sketch Digitizer",
      version: 1,
      exportedAt: new Date().toISOString(),
      sheetPresetKey: state.sheetPresetKey,
      titleBlockData: state.titleBlockData,
      titleBlockVisible: state.titleBlockVisible,
      bgOpacity: state.bgOpacity,
      bgDataUrl: includeBg ? state.bgDataUrl : null,
      objects: vectorObjects
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    triggerDownload(blob, `tneb-sketch-project-${Date.now()}.json`);
  }

  global.TnebExporter = {
    exportSVG,
    exportPNG,
    exportPDF,
    exportJSON
  };
})(window);
