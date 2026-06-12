const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const app = express();
const upload = multer({ dest: path.join(__dirname, 'uploads') });
const PORT = process.env.PORT || 3458;

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// ── API: Process an image URL ──
app.post('/api/magic-url', express.json(), async (req, res) => {
  const apiKey = req.headers['x-api-key'] || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.json({ ok: false, error: 'Gemini API key not configured. Set GEMINI_API_KEY env var or provide x-api-key header.' });
  }

  const { imageUrl } = req.body;
  if (!imageUrl) return res.json({ ok: false, error: 'Image URL required' });

  try {
    // Download image
    const tmpFile = path.join(__dirname, 'uploads', 'tmp-' + Date.now() + '.jpg');
    const response = await fetch(imageUrl);
    if (!response.ok) return res.json({ ok: false, error: 'Failed to download image (HTTP ' + response.status + ')' });
    const buffer = Buffer.from(await response.arrayBuffer());
    fs.writeFileSync(tmpFile, buffer);

    // Convert to base64 for Gemini
    const base64 = buffer.toString('base64');
    const mimeType = response.headers.get('content-type') || 'image/jpeg';

    // Call Gemini
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });

    const result = await model.generateContent([
      {
        inlineData: { mimeType, data: base64 }
      },
      { text: 'Extract the recipe from this image. The text may be in Chinese (handwritten or printed). Translate everything to English.\n\nReturn ONLY a valid JSON object with NO markdown, NO code fences, just raw JSON:\n{\n  "title": "recipe name in English",\n  "subtitle": "short description in English",\n  "description": "brief description in English",\n  "prepTime": "prep time e.g. 15 minutes",\n  "cookTime": "cook time e.g. 30 minutes",\n  "servings": "number of servings e.g. 4",\n  "difficulty": "Easy / Medium / Hard",\n  "ingredients": [{"group": "Main", "items": [["quantity", "ingredient name in English"]]}],\n  "instructions": ["Step 1 in English", "Step 2 in English"],\n  "equipment": ["item1", "item2"],\n  "video": ""\n}' }
    ]);

    const text = result.response.text();
    // Clean markdown fences if any
    const cleaned = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();

    let recipe = {};
    try {
      recipe = JSON.parse(cleaned);
    } catch {
      // Try to extract JSON from the response
      const match = cleaned.match(/{[\s\S]*?}/);
      if (match) {
        try { recipe = JSON.parse(match[0]); } catch {}
      }
    }

    // Clean up temp file
    try { fs.unlinkSync(tmpFile); } catch {}

    res.json({ ok: true, recipe, raw: cleaned });
  } catch (e) {
    res.json({ ok: false, error: 'AI Error: ' + e.message });
  }
});

// ── API: Process an uploaded image file ──
app.post('/api/magic-upload', upload.single('image'), async (req, res) => {
  if (!req.file) return res.json({ ok: false, error: 'Image file required' });

  const apiKey = req.headers['x-api-key'] || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.json({ ok: false, error: 'Gemini API key not configured.' });
  }

  try {
    const buffer = fs.readFileSync(req.file.path);
    const base64 = buffer.toString('base64');
    const mimeType = req.file.mimetype || 'image/jpeg';

    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });

    const result = await model.generateContent([
      { inlineData: { mimeType, data: base64 } },
      {
        text: 'Extract the recipe from this image. Translate Chinese to English.\n\nReturn ONLY raw JSON:\n{\n  "title": "",\n  "subtitle": "",\n  "description": "",\n  "prepTime": "",\n  "cookTime": "",\n  "servings": "",\n  "difficulty": "",\n  "ingredients": [{"group": "Main", "items": []}],\n  "instructions": [],\n  "equipment": [],\n  "video": ""\n}'
      }
    ]);

    const text = result.response.text();
    const cleaned = text.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
    let recipe = {};
    try { recipe = JSON.parse(cleaned); } catch {
      const match = cleaned.match(/{[\s\S]*?}/);
      if (match) { try { recipe = JSON.parse(match[0]); } catch {} }
    }

    try { fs.unlinkSync(req.file.path); } catch {}

    res.json({ ok: true, recipe, raw: cleaned });
  } catch (e) {
    res.json({ ok: false, error: 'AI Error: ' + e.message });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🪄 Magic Key API running on http://0.0.0.0:${PORT}`);
  console.log(`   POST /api/magic-url  - Process image from URL`);
  console.log(`   POST /api/magic-upload - Process uploaded image`);
});
