import express from 'express';
import { GoogleGenAI } from '@google/genai';

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static('public'));

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const SERPAPI_KEY = process.env.SERPAPI_KEY;

async function getRealFrenchPrice(productName) {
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
  return null;
}

app.post('/api/find-dupes', async (req, res) => {
  try {
    const { barcode, textQuery, imageBase64 } = req.body;
    let productInfo = '';

    if (barcode) {
      const obfRes = await fetch(`https://openbeautyfacts.org{barcode}.json`);
      const obfData = await obfRes.json();
      if (obfData.status === 1) {
        const p = obfData.product;
        productInfo = `Produit Open Beauty Facts : ${p.product_name} (${p.brands}). Ingrédients INCI : ${p.ingredients_text || 'Non renseignés'}`;
      }
    }

    const prompt = `
      Tu es un expert cosmétique français. Analyse ce produit : ${productInfo || textQuery || "Voir l'image jointe"}.
      Identifie le produit original, son prix moyen en France, et propose exactement 4 alternatives ("dupes") vendues en France à moins de 25€ avec leur % de similitude INCI et les actifs communs.
      Réponds STRICTEMENT au format JSON suivant sans markdown :
      {
        "original": { "name": "Nom", "brand": "Marque", "price": 85, "keyActives": ["Actif 1", "Actif 2"] },
        "candidates": [
          { "name": "Nom complet du dupe", "brand": "Marque", "similarity": 92, "sharedActives": ["Actif 1", "Actif 2"] }
        ]
      }
    `;

    const contents = imageBase64
      ? [prompt, { inlineData: { data: imageBase64, mimeType: 'image/jpeg' } }]
      : [prompt];

    const aiResponse = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: contents,
    });

    const parsed = JSON.parse(aiResponse.text.replace(/```json|```/g, '').trim());

    const verifiedDupes = [];
    for (const candidate of parsed.candidates) {
      if (verifiedDupes.length >= 3) break;
      const realOffer = await getRealFrenchPrice(`${candidate.brand} ${candidate.name}`);
      if (realOffer) {
        verifiedDupes.push({ ...candidate, ...realOffer });
      }
    }

    res.json({ original: parsed.original, dupes: verifiedDupes });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Serveur DupeScan actif'));
