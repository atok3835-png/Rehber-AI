// Rehber AI Bot sunucusu: index.html'i sunar, yapay zekâ isteklerini OpenRouter'a iletir.
// API anahtarı .env dosyasından (veya ortam değişkeninden) okunur, tarayıcıya gönderilmez.
const http = require('http'), fs = require('fs'), path = require('path');

// .env (ya da yanlışlıkla .env.txt) dosyasını oku
let envFile = null;
for (const f of ['.env', '.env.txt']) {
  try {
    const txt = fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/^\uFEFF/, '');
    for (const l of txt.split(/\r?\n/)) {
      const m = l.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/i);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
    envFile = f; break;
  } catch (e) {}
}
const raw = (process.env.OPENROUTER_API_KEY || '').trim();
const KEY = raw && !/buraya|yazin|your|xxx/i.test(raw) ? raw : '';
const API_URL = process.env.OPENROUTER_URL || 'https://openrouter.ai/api/v1/chat/completions';
const MODEL = process.env.OPENROUTER_MODEL || 'recursive/flint-v1.1:free';
const PORT = process.env.PORT || 3000;
console.log('.env dosyası :', envFile || 'BULUNAMADI (server.js ile aynı klasörde ".env" olmalı)');
console.log('API anahtarı :', KEY ? 'tanımlı ✓' : 'EKSİK ✗ (.env içine OPENROUTER_API_KEY=... yaz, sunucuyu yeniden başlat)');
console.log('Model        :', MODEL);

const hits = new Map(); // IP başına dakikada 20 istek
function limited(ip) {
  const now = Date.now(), a = (hits.get(ip) || []).filter(t => now - t < 60000);
  a.push(now); hits.set(ip, a); return a.length > 20;
}
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
// index.html'i çift tıklayıp açanlar (Origin: null) ve yerel geliştirme adresleri için izin
function cors(req, res) {
  const o = req.headers.origin;
  if (o === 'null' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o || '')) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
  }
}
const ask = (msgs, mt) => fetch(API_URL, {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: MODEL, messages: msgs, ...(mt ? { max_tokens: mt } : {}) }),
  signal: AbortSignal.timeout(150000)
});

const server = http.createServer(async (req, res) => {
  const url = (req.url || '').split('?')[0];
  if (url.startsWith('/api/')) {
    cors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  }
  if (req.method === 'GET' && url === '/api/status') return send(res, 200, { ok: true, key: !!KEY, model: MODEL });
  if (req.method === 'POST' && url === '/api/ai') {
    if (!KEY) return send(res, 500, { error: 'Sunucuda API anahtarı yok. .env dosyasına OPENROUTER_API_KEY=... yazıp sunucuyu yeniden başlat.' });
    if (limited((req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress)) return send(res, 429, { error: 'Çok fazla istek, biraz bekleyin.' });
    let body = '';
    for await (const c of req) { body += c; if (body.length > 200000) return send(res, 413, { error: 'İstek çok büyük.' }); }
    try {
      const { prompt, messages, max_tokens } = JSON.parse(body);
      let msgs;
      if (Array.isArray(messages)) {
        msgs = messages.slice(-30).filter(m => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string');
        if (!msgs.length) return send(res, 400, { error: 'messages boş.' });
      } else if (typeof prompt === 'string' && prompt) msgs = [{ role: 'user', content: prompt }];
      else return send(res, 400, { error: 'prompt veya messages gerekli.' });
      let mt = Math.min(Math.max(parseInt(max_tokens) || 0, 0), 3000), text = '';
      for (let i = 0; i < 2 && !text.trim(); i++) { // boş dönerse bir kez daha, geniş sınırla
        const r = await ask(msgs, mt);
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return send(res, 502, { error: j.error?.message || 'OpenRouter hatası (' + r.status + ').' });
        text = j.choices?.[0]?.message?.content || '';
        mt = Math.min((mt || 1000) * 2, 3000);
      }
      return send(res, 200, { text });
    } catch (e) {
      if (e.name === 'TimeoutError') return send(res, 504, { error: 'Model zamanında yanıt vermedi, tekrar deneyin.' });
      return send(res, 500, { error: 'Sunucu hatası: ' + e.message });
    }
  }
  if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
    return fs.readFile(path.join(__dirname, 'index.html'), (e, d) => {
      if (e) { res.writeHead(500); return res.end('index.html bulunamadı (server.js ile aynı klasörde olmalı)'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(d);
    });
  }
  res.writeHead(404); res.end('Bulunamadı');
});
const URL_ = 'http://localhost:' + PORT;
function openBrowser() { // baslat.bat / baslat.command OPEN_BROWSER=1 verir
  if (!process.env.OPEN_BROWSER) return;
  const cmd = process.platform === 'win32' ? `start "" "${URL_}"` : process.platform === 'darwin' ? `open "${URL_}"` : `xdg-open "${URL_}"`;
  require('child_process').exec(cmd, () => {});
}
server.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log('\nPort ' + PORT + ' zaten kullanımda; site muhtemelen zaten çalışıyor: ' + URL_); openBrowser(); setTimeout(() => process.exit(0), 500); }
  else { console.error('Sunucu başlatılamadı:', e.message); process.exit(1); }
});
server.listen(PORT, () => { console.log('\nÇalışıyor → ' + URL_ + '  (durdurmak için Ctrl + C)'); openBrowser(); });
