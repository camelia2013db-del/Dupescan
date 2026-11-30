import express from 'express';

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(express.static('public'));

const GEMINI_KEY = (process.env.GEMINI_API_KEY || '').trim();
const SERPAPI_KEY = (process.env.SERPAPI_KEY || '').trim();
const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim();
const SUPABASE_KEY = (process.env.SUPABASE_KEY || '').trim();

const b64 = (s) => Buffer.from(s, 'base64').toString('utf8');
const SERP_HOST = b64('aHR0cHM6Ly9zZXJwYXBpLmNvbS9zZWFyY2guanNvbg==');
const OBF_HOST = b64('aHR0cHM6Ly93b3JsZC5vcGVuYmVhdXR5ZmFjdHMub3JnL2FwaS92Mi9wcm9kdWN0Lw==');
const GEMINI_BASE = b64('aHR0cHM6Ly9nZW5lcmF0aXZlbGFuZ3VhZ2UuZ29vZ2xlYXBpcy5jb20vdjFiZXRhL21vZGVscy8=');
const SHOP_HOST = b64('aHR0cHM6Ly93d3cuZ29vZ2xlLmZyL3NlYXJjaD90Ym09c2hvcCZxPQ==');

const MODELS = ['gemini-3.8-flash', 'gemini-3.8-flash-lite', 'gemini-3.8-pro'];

const sharedCache = new Map();
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function makeCacheKey(barcode, textQuery) {
  if (barcode) return 'ean_' + String(barcode).trim();
  if (textQuery) {
    return 'txt_' + String(textQuery).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  }
  return null;
}

async function readFromDatabase(key) {
  if (!key) return null;
  const local = sharedCache.get(key);
  if (local && Date.now() - local.ts < CACHE_TTL_MS) return local.data;
  if (SUPABASE_URL && SUPABASE_KEY) {
    try {
      const res = await fetch(SUPABASE_URL + '/rest/v1/dupes_cache?cache_key=eq.' + encodeURIComponent(key) + '&select=payload', {
        headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY }
      });
      const rows = await res.json();
      const row = Array.isArray(rows) ? rows.shift() : null;
      if (row && row.payload) {
        sharedCache.set(key, { ts: Date.now(), data: row.payload });
        return row.payload;
      }
    } catch (e) {
      console.error(e);
    }
  }
  return null;
}

async function saveToDatabase(keys, payload) {
  const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
  for (const k of uniqueKeys) {
    sharedCache.set(k, { ts: Date.now(), data: payload });
    if (SUPABASE_URL && SUPABASE_KEY) {
      try {
        await fetch(SUPABASE_URL + '/rest/v1/dupes_cache', {
          method: 'POST',
          headers: {
            apikey: SUPABASE_KEY,
            Authorization: 'Bearer ' + SUPABASE_KEY,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates'
          },
          body: JSON.stringify({ cache_key: k, payload: payload })
        });
      } catch (e) {
        console.error(e);
      }
    }
  }
}

async function getRealFrenchPrice(productName) {
  if (!SERPAPI_KEY) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const url = SERP_HOST + '?engine=google_shopping&q=' + encodeURIComponent(productName) + '&gl=fr&hl=fr&api_key=' + SERPAPI_KEY;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    const data = await res.json();
    const items = data.shopping_results || [];
    const validOffer = items.find((item) => item.extracted_price && item.extracted_price < 25);
    if (validOffer) {
      return {
        realPrice: validOffer.extracted_price,
        merchant: validOffer.source || 'Marchand FR',
        offerUrl: validOffer.product_link || validOffer.link,
      };
    }
  } catch (e) {
    console.error(e);
  }
  return null;
}

async function callGeminiSmart(parts) {
  let lastError = 'Serveurs Google saturés, réessayez dans quelques secondes.';
  for (const model of MODELS) {
    const aiRes = await fetch(GEMINI_BASE + model + ':generateContent', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': GEMINI_KEY,
      },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });
    const aiData = await aiRes.json();
    if (!aiData.error) {
      return aiData; // Succès : on s'arrête immédiatement (1 seul crédit utilisé)
    }
    lastError = aiData.error.message;
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error(lastError);
}

app.post('/api/find-dupes', async (req, res) => {
  try {
    const { barcode, textQuery, imageBase64 } = req.body;
    const primaryKey = makeCacheKey(barcode, textQuery);

    const cached = await readFromDatabase(primaryKey);
    if (cached) {
      return res.json({ ...cached, fromCache: true });
    }

    if (!GEMINI_KEY) {
      return res.status(400).json({ error: 'Clé GEMINI_API_KEY absente sur Render.' });
    }

    let productInfo = '';
    if (barcode) {
      const obfRes = await fetch(OBF_HOST + barcode + '.json');
      const obfData = await obfRes.json();
      if (obfData.status === 1 && obfData.product) {
        const p = obfData.product;
        productInfo = 'Produit : ' + (p.product_name || '') + ' (' + (p.brands || '') + '). INCI : ' + (p.ingredients_text || '');
      } else {
        productInfo = 'Code-barres : ' + barcode;
      }
    }

    const prompt = 'Expert cosmétique France. Analyse : ' + (productInfo || textQuery || 'Image') + '. Donne le produit original, prix moyen France, actifs clés, et 3 dupes vendus en France à moins de 25 euros. Réponds en JSON strict : {"original":{"name":"Nom","brand":"Marque","price":85,"keyActives":["Actif 1"]},"candidates":[{"name":"Nom dupe","brand":"Marque","similarity":92,"estimatedPrice":14.9,"sharedActives":["Actif 1"]}]}';

    const parts = [{ text: prompt }];
    if (imageBase64) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: imageBase64 } });
    }

    const aiData = await callGeminiSmart(parts);

    const firstCandidate = (aiData.candidates || []).shift();
    const firstPart = firstCandidate && firstCandidate.content && firstCandidate.content.parts ? firstCandidate.content.parts.shift() : null;
    const rawText = firstPart ? firstPart.text : null;

    if (!rawText) {
      return res.status(500).json({ error: 'Réponse Gemini vide.' });
    }

    const parsed = JSON.parse(rawText);
    const detectedNameKey = parsed.original ? makeCacheKey(null, (parsed.original.brand || '') + ' ' + (parsed.original.name || '')) : null;

    const cachedByDetectedName = await readFromDatabase(detectedNameKey);
    if (cachedByDetectedName) {
      if (primaryKey) await saveToDatabase([primaryKey], cachedByDetectedName);
      return res.json({ ...cachedByDetectedName, fromCache: true });
    }

    const topCandidates = (parsed.candidates || []).slice(0, 3);
    const verifiedDupes = await Promise.all(
      topCandidates.map(async (candidate) => {
        const searchLabel = candidate.brand + ' ' + candidate.name;
        const realOffer = await getRealFrenchPrice(searchLabel);
        if (realOffer) {
          return { ...candidate, ...realOffer };
        }
        return {
          ...candidate,
          realPrice: candidate.estimatedPrice || 15,
          merchant: 'Google Shopping FR',
          offerUrl: SHOP_HOST + encodeURIComponent(searchLabel),
        };
      })
    );

    const finalResult = { original: parsed.original, dupes: verifiedDupes };
    await saveToDatabase([primaryKey, detectedNameKey], finalResult);

    res.json({ ...finalResult, fromCache: false });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Serveur DupeScan actif sur ' + PORT));
