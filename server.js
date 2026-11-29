import express from 'express';

const app = express();
app.use(express.json({ limit: '15mb' }));

const GEMINI_KEY = (process.env.GEMINI_API_KEY || '').trim();
const SERPAPI_KEY = (process.env.SERPAPI_KEY || '').trim();

const HTML_PAGE = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DupeScan</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body { background-color: #FAF7F5; color: #1A1A1A; padding-bottom: 90px; }
    header { background: rgba(255,255,255,0.85); backdrop-filter: blur(10px); border-bottom: 1px solid #F4D9DC; padding: 18px; text-align: center; position: sticky; top: 0; z-index: 10; }
    header h1 { font-size: 22px; font-weight: 800; }
    header p { font-size: 12px; color: #666; margin-top: 3px; }
    main { max-width: 460px; margin: 0 auto; padding: 20px; }
    .hidden { display: none !important; }
    .scan-card { background: rgba(244, 217, 220, 0.45); border: 2px dashed #D88C9A; border-radius: 26px; padding: 28px 20px; text-align: center; margin-bottom: 24px; }
    .cam-wrapper { position: relative; width: 88px; height: 88px; margin: 0 auto 14px; }
    .btn-cam { width: 88px; height: 88px; border-radius: 50%; background: #1A1A1A; color: #FAF7F5; font-size: 34px; box-shadow: 0 8px 20px rgba(0,0,0,0.18); display: flex; align-items: center; justify-content: center; }
    .cam-wrapper input { position: absolute; top: 0; left: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; z-index: 5; }
    .upload-wrapper { position: relative; display: inline-block; margin-top: 14px; }
    .btn-upload { display: inline-block; background: #FFF; border: 1px solid #F4D9DC; padding: 10px 18px; border-radius: 20px; font-size: 13px; font-weight: 600; }
    .upload-wrapper input { position: absolute; top: 0; left: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; z-index: 5; }
    .search-label { display: block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; color: #666; margin-bottom: 8px; }
    .search-row { display: flex; gap: 8px; }
    .search-row input { flex: 1; background: #FFF; border: 1.5px solid #F4D9DC; border-radius: 16px; padding: 14px 16px; font-size: 14px; outline: none; }
    .search-row button { background: #F4D9DC; border: none; border-radius: 16px; padding: 0 18px; font-size: 18px; cursor: pointer; }
    .card { background: #FFF; border: 1px solid #F4D9DC; border-radius: 24px; padding: 18px; margin-bottom: 14px; box-shadow: 0 4px 12px rgba(0,0,0,0.03); }
    .badge-pink { background: #F4D9DC; color: #1A1A1A; font-size: 12px; font-weight: 700; padding: 5px 12px; border-radius: 20px; }
    .badge-green { background: #E6F6EC; color: #166534; font-size: 12px; font-weight: 700; padding: 5px 10px; border-radius: 20px; }
    .actives-box { background: #FAF7F5; padding: 10px 12px; border-radius: 12px; font-size: 12px; margin: 12px 0; color: #333; }
    .btn-offer { background: #1A1A1A; color: #FAF7F5; text-decoration: none; font-size: 13px; font-weight: 600; padding: 12px 18px; border-radius: 14px; display: inline-block; }
    .loader { width: 42px; height: 42px; border: 4px solid #F4D9DC; border-top-color: #1A1A1A; border-radius: 50%; animation: spin 0.8s linear infinite; margin: 40px auto 16px; }
    @keyframes spin { to { transform: rotate(360deg); } }
    footer { position: fixed; bottom: 0; left: 0; right: 0; background: #1A1A1A; color: #FAF7F5; padding: 14px 20px; }
    .footer-inner { max-width: 460px; margin: 0 auto; display: flex; justify-content: space-between; align-items: center; }
  </style>
</head>
<body>
  <header>
    <h1>✨ DupeScan</h1>
    <p>La beauté intelligente au juste prix (&lt; 25 €)</p>
  </header>

  <main>
    <div id="home-screen">
      <div class="scan-card">
        <div class="cam-wrapper">
          <div class="btn-cam">📷</div>
          <input id="cam-file" type="file" accept="image/*" capture="environment" onchange="onFilePick(this)" />
        </div>
        <h2 style="font-size:18px; font-weight:700;">Scanner un produit</h2>
        <p style="font-size:13px; color:#555; margin-top:4px;">Appuyez sur l'appareil photo pour photographier le produit, le code-barres ou les ingrédients</p>
        <div class="upload-wrapper">
          <div class="btn-upload">📁 Choisir dans la galerie</div>
          <input id="gal-file" type="file" accept="image/*" onchange="onFilePick(this)" />
        </div>
      </div>

      <label class="search-label">Ou recherche manuelle</label>
      <div class="search-row">
        <input id="search-input" type="text" placeholder="Ex: Sérum Estée Lauder Advanced Night Repair" />
        <button type="button" onclick="onSearchClick()">🔍</button>
      </div>
    </div>

    <div id="loading-screen" class="hidden" style="text-align:center;">
      <div class="loader"></div>
      <p id="status-text" style="font-weight:700; font-size:15px;">Analyse en cours...</p>
      <p style="font-size:12px; color:#777; margin-top:6px;">Patientez quelques secondes...</p>
    </div>

    <div id="result-screen" class="hidden"></div>
  </main>

  <footer>
    <div class="footer-inner">
      <span style="font-size:13px; color:#DDD;">🐷 Économies potentielles réalisées</span>
      <span id="total-savings" style="font-size:18px; font-weight:800; color:#F4D9DC;">0.00 €</span>
    </div>
  </footer>

  <script>
    var totalSavings = parseFloat(localStorage.getItem('dupescan_savings') || '0');
    document.getElementById('total-savings').innerText = totalSavings.toFixed(2) + ' €';

    function onFilePick(input) {
      if (!input.files || input.files.length === 0) return;
      var file = input.files.item(0);
      document.getElementById('home-screen').classList.add('hidden');
      document.getElementById('loading-screen').classList.remove('hidden');
      document.getElementById('status-text').innerText = 'Compression de la photo...';

      var reader = new FileReader();
      reader.onload = function(event) {
        var img = new Image();
        img.onload = function() {
          var canvas = document.createElement('canvas');
          var maxDim = 900;
          var w = img.width;
          var h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w > h) { h = Math.round(h * maxDim / w); w = maxDim; }
            else { w = Math.round(w * maxDim / h); h = maxDim; }
          }
          canvas.width = w;
          canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          var dataUrl = canvas.toDataURL('image/jpeg', 0.75);
          var base64Clean = dataUrl.substring(dataUrl.indexOf(',') + 1);
          sendRequest({ imageBase64: base64Clean });
        };
        img.src = event.target.result;
      };
      reader.readAsDataURL(file);
    }

    function onSearchClick() {
      var val = document.getElementById('search-input').value.trim();
      if (!val) {
        alert("Tapez d'abord le nom d'un produit !");
        return;
      }
      if (/^\\d{8,14}$/.test(val)) {
        sendRequest({ barcode: val });
      } else {
        sendRequest({ textQuery: val });
      }
    }

    async function sendRequest(payload) {
      document.getElementById('home-screen').classList.add('hidden');
      document.getElementById('result-screen').classList.add('hidden');
      document.getElementById('loading-screen').classList.remove('hidden');
      document.getElementById('status-text').innerText = 'Analyse IA & recherche des prix en France...';

      try {
        var res = await fetch('/api/find-dupes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        var data = await res.json();
        if (!res.ok || data.error) {
          throw new Error(data.error || "Erreur serveur " + res.status);
        }
        showResults(data);
      } catch (err) {
        alert("Erreur : " + err.message);
        resetHome();
      }
    }

    function showResults(data) {
      document.getElementById('loading-screen').classList.add('hidden');
      var container = document.getElementById('result-screen');
      container.classList.remove('hidden');

      var dupes = data.dupes || [];
      var orig = data.original || { name: 'Produit', brand: '', price: 0, keyActives: [] };

      if (dupes.length > 0 && orig.price) {
        var bestSaving = 0;
        for (var i = 0; i < dupes.length; i++) {
          var itemObj = dupes.slice(i, i + 1).shift();
          var diff = orig.price - itemObj.realPrice;
          if (diff > bestSaving) bestSaving = diff;
        }
        if (bestSaving > 0) {
          totalSavings += bestSaving;
          localStorage.setItem('dupescan_savings', totalSavings.toFixed(2));
          document.getElementById('total-savings').innerText = totalSavings.toFixed(2) + ' €';
        }
      }

      var dupesHtml = '';
      for (var j = 0; j < dupes.length; j++) {
        var d = dupes.slice(j, j + 1).shift();
        var eco = (orig.price - d.realPrice).toFixed(2);
        var ecoBadge = eco > 0 ? '<span class="badge-green">Économie : ' + eco + ' €</span>' : '';
        dupesHtml += '<div class="card">' +
          '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">' +
            '<span class="badge-pink">' + d.similarity + '% similitude</span>' + ecoBadge +
          '</div>' +
          '<h4 style="font-size:16px; font-weight:800;">' + d.name + '</h4>' +
          '<p style="font-size:13px; color:#666;">' + d.brand + '</p>' +
          '<div class="actives-box"><strong>Actifs communs :</strong> ' + (d.sharedActives || []).join(', ') + '</div>' +
          '<div style="display:flex; justify-content:space-between; align-items:center; margin-top:12px;">' +
