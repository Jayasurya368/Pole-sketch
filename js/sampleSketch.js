/**
 * TNEB Pole Sketch Digitizer — Built-in Sample Rough Sketch & Digitized Data
 */
(function (global) {
  "use strict";

  /**
   * Draw a slightly hand-sketched line on a 2D context for the realistic sample background
   */
  function drawSketchyLine(ctx, x1, y1, x2, y2, jitter = 1.6) {
    const steps = Math.max(4, Math.floor(Math.hypot(x2 - x1, y2 - y1) / 28));
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const jx = (Math.sin(i * 12.9898 + x1) * 0.5) * jitter;
      const jy = (Math.cos(i * 78.233 + y1) * 0.5) * jitter;
      ctx.lineTo(x1 + (x2 - x1) * t + jx, y1 + (y2 - y1) * t + jy);
    }
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  /**
   * Generate a realistic rough TNEB field sketch PNG data URL (1000x700)
   */
  function generateRoughSketchDataUrl() {
    const w = 1200;
    const h = 850;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");

    // Off-white scanned paper background with faint ruled lines
    ctx.fillStyle = "#faf8f2";
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(180, 195, 215, 0.25)";
    ctx.lineWidth = 1;
    for (let y = 40; y < h; y += 36) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Ink pen style
    ctx.strokeStyle = "#1e293b";
    ctx.fillStyle = "#1e293b";
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";

    // Rough Transformer at (180, 260)
    const tx = 180, ty = 260, tw = 74, th = 50;
    drawSketchyLine(ctx, tx - tw / 2, ty - th / 2, tx + tw / 2, ty - th / 2);
    drawSketchyLine(ctx, tx + tw / 2, ty - th / 2, tx + tw / 2, ty + th / 2);
    drawSketchyLine(ctx, tx + tw / 2, ty + th / 2, tx - tw / 2, ty + th / 2);
    drawSketchyLine(ctx, tx - tw / 2, ty + th / 2, tx - tw / 2, ty - th / 2);
    drawSketchyLine(ctx, tx - tw / 2, ty - th / 2, tx + tw / 2, ty + th / 2);
    drawSketchyLine(ctx, tx + tw / 2, ty - th / 2, tx - tw / 2, ty + th / 2);

    // Pole coordinates
    const poles = [
      { x: 370, y: 260, lbl: "P1" },
      { x: 580, y: 260, lbl: "P2" },
      { x: 785, y: 260, lbl: "P3" },
      { x: 580, y: 455, lbl: "P4" },
      { x: 785, y: 455, lbl: "P5" }
    ];

    // Rough LT lines
    ctx.lineWidth = 2.4;
    drawSketchyLine(ctx, tx + tw / 2, ty, 370, 260);
    drawSketchyLine(ctx, 370, 260, 580, 260);
    drawSketchyLine(ctx, 580, 260, 785, 260);
    drawSketchyLine(ctx, 785, 260, 960, 260); // to OHT
    drawSketchyLine(ctx, 580, 260, 580, 455);
    drawSketchyLine(ctx, 580, 455, 420, 560); // to AGL 1
    drawSketchyLine(ctx, 580, 455, 785, 455);
    drawSketchyLine(ctx, 785, 455, 955, 455); // to AGL 2

    // Draw Poles
    poles.forEach((p) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7.5, 0, Math.PI * 2);
      ctx.fill();
    });

    // Rough OHT (circle with triangle inside) at (960, 260)
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(960, 260, 24, 0, Math.PI * 2);
    ctx.stroke();
    drawSketchyLine(ctx, 960, 242, 976, 272, 1.0);
    drawSketchyLine(ctx, 976, 272, 944, 272, 1.0);
    drawSketchyLine(ctx, 944, 272, 960, 242, 1.0);

    // Rough AGL 1 at (420, 560)
    ctx.beginPath();
    ctx.arc(420, 560, 21, 0, Math.PI * 2);
    ctx.stroke();

    // Rough AGL 2 at (955, 455)
    ctx.beginPath();
    ctx.arc(955, 455, 21, 0, Math.PI * 2);
    ctx.stroke();

    // Handwritten-style rough notes & wire thickness numbers
    ctx.font = "italic 600 18px 'Comic Sans MS', 'Segoe Print', cursive, sans-serif";
    ctx.fillStyle = "#1e293b";
    ctx.fillText("100 kVA SS-II", 125, 215);
    ctx.fillText("P1", 362, 242);
    ctx.fillText("P2", 572, 242);
    ctx.fillText("P3", 777, 242);
    ctx.fillText("P4", 550, 462);
    ctx.fillText("P5", 776, 438);
    ctx.fillText("OHT 30000L", 920, 222);
    ctx.fillText("AGL-1 (7.5 HP)", 360, 605);
    ctx.fillText("AGL-2 (5 HP)", 910, 500);

    ctx.font = "600 16px 'Comic Sans MS', 'Segoe Print', cursive, sans-serif";
    ctx.fillStyle = "#1d4ed8";
    ctx.fillText("4W 7/2.59 (45m)", 230, 248);
    ctx.fillText("4W 7/2.59 (40m)", 420, 248);
    ctx.fillText("4W 7/2.59 (38m)", 630, 248);
    ctx.fillText("3W 7/2.59 (35m)", 825, 248);
    ctx.fillText("4W (42m)", 592, 360);
    ctx.fillText("2W 7/2.59 (30m)", 440, 495);
    ctx.fillText("4W (40m)", 645, 444);
    ctx.fillText("2W (28m)", 835, 444);

    // Header text on rough sketch
    ctx.font = "bold 20px 'Segoe Print', cursive, sans-serif";
    ctx.fillStyle = "#334155";
    ctx.fillText("ROUGH FIELD SKETCH - KANJIKOIL FEEDER EXLT", 50, 62);

    return c.toDataURL("image/png");
  }

  /**
   * Normalized [0..1000] digitized layout matching the rough sketch above
   */
  function getSampleNormalizedData() {
    return {
      symbols: [
        { type: "transformer", label: "100 kVA SS-II", x: 150, y: 306, width: 62, height: 42 },
        { type: "pole", label: "P1", x: 308, y: 306, width: 14, height: 14 },
        { type: "pole", label: "P2", x: 483, y: 306, width: 14, height: 14 },
        { type: "pole", label: "P3", x: 654, y: 306, width: 14, height: 14 },
        { type: "oht", label: "OHT (30000 L)", x: 800, y: 306, width: 42, height: 42 },
        { type: "pole", label: "P4", x: 483, y: 535, width: 14, height: 14 },
        { type: "agl", label: "AGL-1 (7.5 HP)", x: 350, y: 659, width: 36, height: 36 },
        { type: "pole", label: "P5", x: 654, y: 535, width: 14, height: 14 },
        { type: "agl", label: "AGL-2 (5 HP)", x: 796, y: 535, width: 36, height: 36 }
      ],
      lines: [
        { x1: 150, y1: 306, x2: 308, y2: 306, wire_thickness: "4W 7/2.59 (45m)", style: "solid" },
        { x1: 308, y1: 306, x2: 483, y2: 306, wire_thickness: "4W 7/2.59 (40m)", style: "solid" },
        { x1: 483, y1: 306, x2: 654, y2: 306, wire_thickness: "4W 7/2.59 (38m)", style: "solid" },
        { x1: 654, y1: 306, x2: 800, y2: 306, wire_thickness: "3W 7/2.59 (35m)", style: "dashed" },
        { x1: 483, y1: 306, x2: 483, y2: 535, wire_thickness: "4W (42m)", style: "solid" },
        { x1: 483, y1: 535, x2: 350, y2: 659, wire_thickness: "2W 7/2.59 (30m)", style: "dashed" },
        { x1: 483, y1: 535, x2: 654, y2: 535, wire_thickness: "4W (40m)", style: "solid" },
        { x1: 654, y1: 535, x2: 796, y2: 535, wire_thickness: "2W (28m)", style: "dashed" }
      ],
      texts: [
        { content: "PROPOSED EXLT & AGL EXTENSION SKETCH", x: 310, y: 72, fontSize: 16 },
        { content: "100 kVA SS-II", x: 150, y: 256, fontSize: 13 },
        { content: "P1", x: 308, y: 280, fontSize: 12 },
        { content: "P2", x: 483, y: 280, fontSize: 12 },
        { content: "P3", x: 654, y: 280, fontSize: 12 },
        { content: "OHT (30000 L)", x: 800, y: 258, fontSize: 13 },
        { content: "P4", x: 458, y: 535, fontSize: 12 },
        { content: "AGL-1 (7.5 HP)", x: 350, y: 705, fontSize: 13 },
        { content: "P5", x: 654, y: 510, fontSize: 12 },
        { content: "AGL-2 (5 HP)", x: 796, y: 580, fontSize: 13 }
      ],
      titleBlock: {
        substation: "110/11kV Perundurai SS",
        feeder: "11kV Kanjikoil Feeder",
        loadHp: "12.5 HP (7.5 + 5 HP AGL)",
        exltSpecs: "4W & 2W 7/2.59 ACSR",
        location: "Kanjikoil North O&M",
        drawnBy: "AE / O&M"
      }
    };
  }

  global.TnebSample = {
    generateRoughSketchDataUrl,
    getSampleNormalizedData
  };
})(window);
