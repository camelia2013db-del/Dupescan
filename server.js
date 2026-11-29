import express from 'express';

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(express.static('public'));

const GEMINI_KEY = (process.env.GEMINI_API_KEY || '').trim();
const SERPAPI_KEY = (process.env.SERPAPI_KEY || '').trim();

const b64 = (s) => Buffer.from(s, 'base64').toString('utf8');
const SERP_HOST = b64('aHR0cHM6Ly9zZXJwYXBpLmNvbS9zZWFyY2guanNvbg==');
const OBF_HOST = b64('aHR0cHM6Ly93b3JsZC5vcGVuYmVhdXR5ZmFjdHMub3JnL2FwaS92Mi9wcm9kdWN0Lw==');
const GEMINI_BASE = b64('aHR0cHM6Ly9nZW5lcmF0aXZlbGFuZ3VhZ2UuZ29vZ2xlYXBpcy5jb20vdjFiZXRhL21vZGVscy8=');
const SHOP_HOST = b64('aHR0cHM6Ly93d3cuZ29vZ2xlLmZyL3NlYXJjaD90Ym09c2hvcCZxPQ==');

const MODELS = ['gemini-3.8-flash', 'gemini-3.8-pro'];

async function getRealFrenchPrice(productName) {
  if (!SERPAPI_KEY) return null;
  try {
    const url = SERP_HOST + '?engine=google_shopping&q=' + encodeURIComponent(productName) + '&gl=fr&hl=fr&api_key=' + SERPAPI_KEY;
    const res = await fetch(url);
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

async function callGeminiWithRetry(parts) {
  let lastError = 'Serveur Google temporairement saturé, réessayez dans 10 secondes.';
  for (let round = 0; round < 3; round++) {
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
        return aiData;
      }
      lastError = aiData.error.message;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw new Error(lastError);
}

app.post('/api/find-dupes', async (req, res) => {
  try {
    if (!GEMINI_KEY) {
      return res.status(400).json({ error: 'Clé GEMINI_API_KEY absente sur Render.' });
    }

    const { barcode, textQuery, imageBase64 } = req.body;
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

    const prompt = 'Expert cosmétique France. Analyse : ' + (productInfo || textQuery || 'Image') + '. Donne le produit original, prix moyen France, actifs clés, et 4 dupes vendus en France à moins de 25 euros. Réponds en JSON strict : {"original":{"name":"Nom","brand":"Marque","price":85,"keyActives":["Actif 1"]},"candidates":[{"name":"Nom dupe","brand":"Marque","similarity":92,"estimatedPrice":14.9,"sharedActives":["Actif 1"]}]}';

    const parts = [{ text: prompt }];
    if (imageBase64) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: imageBase64 } });
    }

    const aiData = await callGeminiWithRetry(parts);

    const firstCandidate = (aiData.candidates || []).shift();
    const firstPart = firstCandidate && firstCandidate.content && firstCandidate.content.parts ? firstCandidate.content.parts.shift() : null;
    const rawText = firstPart ? firstPart.text : null;

    if (!rawText) {
      return res.status(500).json({ error: 'Réponse Gemini vide.' });
    }

    const parsed = JSON.parse(rawText);
    const verifiedDupes = [];

    for (const candidate of parsed.candidates || []) {
      if (verifiedDupes.length >= 3) break;
      const searchLabel = candidate.brand + ' ' + candidate.name;
      const realOffer = await getRealFrenchPrice(searchLabel);

      if (realOffer) {
        verifiedDupes.push({ ...candidate, ...realOffer });
      } else {
        verifiedDupes.push({
          ...candidate,
          realPrice: candidate.estimatedPrice || 15,
          merchant: 'Google Shopping FR',
          offerUrl: SHOP_HOST + encodeURIComponent(searchLabel),
        });
      }
    }

    res.json({ original: parsed.original, dupes: verifiedDupes });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Serveur DupeScan actif sur ' + PORT));
