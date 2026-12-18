/**
 * TNEB Pole Sketch Digitizer — Free AI Vision Integration (Google Gemini BYOK)
 */
(function (global) {
  "use strict";

  const STORAGE_KEY_API = "tneb_gemini_api_key";
  const STORAGE_KEY_MODEL = "tneb_gemini_model";
  const DEFAULT_MODEL = "gemini-3.8-flash";

  const STRICT_SYSTEM_PROMPT = `You are a TNEB electrical engineering drawing digitizer. Analyze this rough pole sketch image and return ONLY valid JSON describing every symbol, line, and text label with normalized coordinates (x, y from 0 to 1000). Use these exact symbol definitions:
- A **cross-lined rectangle** (rectangle with an X inside) is a \`transformer\`
- A **round/circle symbol** is an \`agl\` (Agricultural load)
- A **triangle inside a circle/round** is an \`oht\` (Overhead Tank)
- A **filled dot / small solid circle** along lines is a \`pole\`
- Numbers written along a linear line represent the **\`wire_thickness\`** (or span/wire gauge value) attached to that line.
Return JSON with arrays: \`symbols\` (type, label, x, y, width, height), \`lines\` (x1, y1, x2, y2, wire_thickness, style), and \`texts\` (content, x, y, fontSize).`;

  function getApiKey() {
    return (localStorage.getItem(STORAGE_KEY_API) || "").trim();
  }

  function setApiKey(key) {
    const clean = (key || "").trim();
    if (clean) {
      localStorage.setItem(STORAGE_KEY_API, clean);
    } else {
      localStorage.removeItem(STORAGE_KEY_API);
    }
  }

  function getModel() {
    return localStorage.getItem(STORAGE_KEY_MODEL) || DEFAULT_MODEL;
  }

  function setModel(model) {
    localStorage.setItem(STORAGE_KEY_MODEL, model || DEFAULT_MODEL);
  }

  /**
   * Extract clean JSON from model text (handles ```json fences or surrounding prose)
   */
  function parseJsonResponse(rawText) {
    if (!rawText || typeof rawText !== "string") {
      throw new Error("Empty response from AI model.");
    }
    let cleaned = rawText.trim();
    // Remove markdown code fences
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

    try {
      return JSON.parse(cleaned);
    } catch (_) {
      // Try extracting the outermost JSON object
      const firstBrace = cleaned.indexOf("{");
      const lastBrace = cleaned.lastIndexOf("}");
      if (firstBrace !== -1 && lastBrace > firstBrace) {
        const slice = cleaned.slice(firstBrace, lastBrace + 1);
        return JSON.parse(slice);
      }
      throw new Error("AI response was not valid JSON.");
    }
  }

  /**
   * Execute one Gemini generateContent request
   */
  async function callGeminiOnce(apiKey, model, base64Data, userInstruction, useJsonMime = true) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const body = {
      systemInstruction: {
        parts: [{ text: STRICT_SYSTEM_PROMPT }]
      },
      contents: [
        {
          role: "user",
          parts: [
            { text: userInstruction },
            {
              inlineData: {
                mimeType: "image/png",
                data: base64Data
              }
            }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1
      }
    };

    if (useJsonMime) {
      body.generationConfig.responseMimeType = "application/json";
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      const msg = data && data.error && data.error.message ? data.error.message : `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }

    const candidates = data && data.candidates;
    if (!candidates || !candidates.length) {
      throw new Error("No candidates returned by Gemini API.");
    }

    const parts = (candidates[0].content && candidates[0].content.parts) || [];
    const text = parts.map((p) => p.text || "").join("\n").trim();
    return text;
  }

  /**
   * Analyze a PNG data URL with Gemini Vision API (includes JSON parse retry)
   */
  async function analyzeSketchImage(pngDataUrl) {
    const apiKey = getApiKey();
    if (!apiKey) {
      const err = new Error("MISSING_API_KEY");
      err.code = "MISSING_API_KEY";
      throw err;
    }

    const model = getModel();
    const base64Data = pngDataUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");

    const prompt = "Digitize this TNEB electrical pole rough sketch. Return ONLY valid JSON with arrays: symbols, lines, and texts using 0..1000 normalized coordinates.";

    let rawText;
    try {
      rawText = await callGeminiOnce(apiKey, model, base64Data, prompt, true);
    } catch (err) {
      // Fallback if responseMimeType is unsupported on a specific model/preview
      if (err.status === 400 && /responseMimeType|JSON/i.test(err.message)) {
        rawText = await callGeminiOnce(apiKey, model, base64Data, prompt, false);
      } else {
        throw err;
      }
    }

    try {
      return parseJsonResponse(rawText);
    } catch (parseErr) {
      // Retry once with explicit JSON-correction instruction
      const retryPrompt = "Your previous output could not be parsed as strict JSON. Re-analyze the sketch image and return ONLY raw valid JSON (no markdown fences, no commentary) with keys: symbols, lines, texts.";
      const retryText = await callGeminiOnce(apiKey, model, base64Data, retryPrompt, false);
      return parseJsonResponse(retryText);
    }
  }

  /**
   * Convert normalized [0..1000] AI JSON into editable Fabric objects on the canvas
   * @param {fabric.Canvas} canvas
   * @param {object} data - { symbols, lines, texts }
   * @param {object} bounds - { left, top, width, height }
   * @param {boolean} createLabelsForSymbols - whether to spawn text objects for symbol.label when texts array doesn't duplicate it
   */
  function renderNormalizedDataToCanvas(canvas, data, bounds, createLabelsForSymbols = false) {
    const S = global.TnebSymbols;
    const bx = bounds.left;
    const by = bounds.top;
    const bw = bounds.width;
    const bh = bounds.height;

    const mapX = (nx) => bx + (Number(nx) / 1000) * bw;
    const mapY = (ny) => by + (Number(ny) / 1000) * bh;

    const createdNodes = [];
    const createdAll = [];

    const symbols = Array.isArray(data.symbols) ? data.symbols : [];
    const lines = Array.isArray(data.lines) ? data.lines : [];
    const texts = Array.isArray(data.texts) ? data.texts : [];

    // 1. Create Symbols (transformer, agl, oht, pole)
    symbols.forEach((sym) => {
      const type = String(sym.type || "").toLowerCase().trim();
      const cx = mapX(sym.x ?? 500);
      const cy = mapY(sym.y ?? 500);
      const w = sym.width ? Math.max(24, (Number(sym.width) / 1000) * bw) : undefined;
      const h = sym.height ? Math.max(20, (Number(sym.height) / 1000) * bh) : undefined;

      let obj = null;
      if (type === "transformer" || type === "dt" || type === "ss") {
        obj = S.createTransformer(cx, cy, { width: w || 56, height: h || 38, label: sym.label || "" });
      } else if (type === "agl") {
        const r = w ? Math.min(28, Math.max(14, w / 2)) : 18;
        obj = S.createAGL(cx, cy, { radius: r, label: sym.label || "" });
      } else if (type === "oht") {
        const r = w ? Math.min(30, Math.max(15, w / 2)) : 20;
        obj = S.createOHT(cx, cy, { radius: r, label: sym.label || "" });
      } else if (type === "pole" || type === "electric_pole") {
        obj = S.createPole(cx, cy, { radius: 7, label: sym.label || "" });
      }

      if (obj) {
        canvas.add(obj);
        createdNodes.push({ obj, cx, cy });
        createdAll.push(obj);

        if (createLabelsForSymbols && sym.label) {
          const dupText = texts.some(
            (t) => String(t.content || "").trim().toLowerCase() === String(sym.label).trim().toLowerCase()
          );
          if (!dupText) {
            const lblObj = S.createTextLabel(cx, cy - (type === "pole" ? 18 : 30), sym.label, { fontSize: 12 });
            canvas.add(lblObj);
            createdAll.push(lblObj);
          }
        }
      }
    });

    // Helper: find nearest node within snap tolerance
    const findNearestNode = (x, y, maxDist = 36) => {
      let best = null;
      let bestDist = maxDist;
      for (const n of createdNodes) {
        const d = Math.hypot(n.cx - x, n.cy - y);
        if (d < bestDist) {
          bestDist = d;
          best = n;
        }
      }
      return best;
    };

    // 2. Create Lines & centered wire_thickness labels
    lines.forEach((ln) => {
      let x1 = mapX(ln.x1 ?? 0);
      let y1 = mapY(ln.y1 ?? 0);
      let x2 = mapX(ln.x2 ?? 100);
      let y2 = mapY(ln.y2 ?? 100);

      const n1 = findNearestNode(x1, y1);
      const n2 = findNearestNode(x2, y2);
      if (n1) {
        x1 = n1.cx;
        y1 = n1.cy;
      }
      if (n2 && (!n1 || n2.obj.tnebId !== n1.obj.tnebId)) {
        x2 = n2.cx;
        y2 = n2.cy;
      }

      const style = String(ln.style || "solid").toLowerCase().includes("dash") ? "dashed" : "solid";
      const wireThickness = ln.wire_thickness != null && String(ln.wire_thickness).trim() !== ""
        ? String(ln.wire_thickness).trim()
        : "30m";

      const { line, label } = S.createWireLine(x1, y1, x2, y2, {
        wireThickness,
        lineStyle: style,
        startNodeId: n1 ? n1.obj.tnebId : null,
        endNodeId: n2 ? n2.obj.tnebId : null
      });
      canvas.add(line);
      canvas.add(label);
      createdAll.push(line, label);
    });

    // 3. Create Text Labels
    texts.forEach((txt) => {
      const content = String(txt.content || "").trim();
      if (!content) return;
      const x = mapX(txt.x ?? 500);
      const y = mapY(txt.y ?? 500);
      const fontSize = Math.min(36, Math.max(10, Number(txt.fontSize) || 13));
      const tObj = S.createTextLabel(x, y, content, { fontSize });
      canvas.add(tObj);
      createdAll.push(tObj);
    });

    // Keep wire labels above lines
    canvas.getObjects().forEach((o) => {
      if (o.tnebRole === "wire_label") {
        o.bringToFront();
      }
    });

    canvas.requestRenderAll();
    return createdAll;
  }

  global.TnebAiDigitizer = {
    DEFAULT_MODEL,
    getApiKey,
    setApiKey,
    getModel,
    setModel,
    analyzeSketchImage,
    renderNormalizedDataToCanvas
  };
})(window);
