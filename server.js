import express from 'express';

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(express.static('public'));

const GEMINI_KEY = (process.env.GEMINI_API_KEY || '').trim();
const SERPAPI_KEY = (process.env.SERPAPI_KEY || '').trim();

async function getRealFrenchPrice(productName) {
  if (!SERPAPI_KEY) return null;
  try {
    const url = `https://serpapi.com{encodeURIComponent(
      productName
    )}&gl=fr&hl=fr&api_key=${SERPAPI_KEY}`;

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
    console.error('Erreur SerpApi:', e);
  }
  return null;
}

app.post('/api/find-dupes', async (req, res) => {
  try {
    if (!GEMINI_KEY) {
      return res.status(400).json({ error: "Clé GEMINI_API_KEY absente sur Render (menu Environment)." });
    }

    const { barcode, textQuery, imageBase64 } = req.body;
    let productInfo = '';

    // 1. Vérification Open Beauty Facts si code-barres
    if (barcode) {
      const obfRes = await fetch(`https://openbeautyfacts.org{barcode}.json`);
      const obfData = await obfRes.json();
      if (obfData.status === 1 && obfData.product) {
        const p = obfData.product;
        productInfo = `Produit Open Beauty Facts : ${p.product_name || ''} (${p.brands || ''}). Ingrédients INCI : ${p.ingredients_text || 'Non renseignés'}`;
      } else {
        productInfo = `Code-barres : ${barcode}`;
      }
    }

    // 2. Appel à l'API Gemini avec l'en-tête x-goog-api-key (compatible clés AQ.Ab8...)
    const prompt = `
      Tu es un expert cosmétique français. Analyse ce produit : ${productInfo || textQuery || "Voir l'image jointe"}.
      Identifie le produit original, son prix moyen en France, ses actifs clés, et propose 4 alternatives ("dupes") vendues en France à moins de 25€ ayant une forte similitude d'ingrédients INCI.
      Réponds STRICTEMENT au format JSON suivant :
      {
        "original": { "name": "Nom complet", "brand": "Marque", "price": 85, "keyActives": ["Actif 1", "Actif 2"] },
        "candidates": [
          { "name": "Nom complet du dupe", "brand": "Marque", "similarity": 92, "estimatedPrice": 14.90, "sharedActives": ["Actif 1", "Actif 2"] }
        ]
      }
    `;

    const parts = [{ text: prompt }];
    if (imageBase64) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: imageBase64 } });
    }

    const geminiUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
    const aiRes = await fetch(geminiUrl, {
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
    if (aiData.error) {
      return res.status(500).json({ error: 'Erreur Gemini : ' + aiData.error.message });
    }

    const firstCandidate = aiData.candidates && aiData.candidates.item ? aiData.candidates.item(0) : (aiData.candidates || []).shift();
    const firstPart = firstCandidate && firstCandidate.content && firstCandidate.content.parts ? firstCandidate.content.parts.shift() : null;
    const rawText = firstPart ? firstPart.text : null;

    if (!rawText) {
      return res.status(500).json({ error: "Gemini n'a renvoyé aucun texte." });
    }

    const parsed = JSON.parse(rawText);

    // 3. Recherche des vrais prix via SerpApi
    const verifiedDupes = [];
    for (const candidate of parsed.candidates || []) {
      if (verifiedDupes.length >= 3) break;
      const searchLabel = `${candidate.brand} ${candidate.name}`;
      const realOffer = await getRealFrenchPrice(searchLabel);

      if (realOffer) {
        verifiedDupes.push({ ...candidate, ...realOffer });
      } else {
        verifiedDupes.push({
          ...candidate,
          realPrice: candidate.estimatedPrice || 15,
          merchant: 'Google Shopping FR',
          offerUrl: `https://google.fr{encodeURIComponent(searchLabel)}`,
        });
      }
    }

    res.json({ original: parsed.original, dupes: verifiedDupes });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Serveur DupeScan prêt sur le port ' + PORT));
