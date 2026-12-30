// Track Cash: a small local server with no dependencies.
// Data lives in data/transactions.json so it is easy to back up or inspect.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'transactions.json');
const PORT = Number(process.env.PORT) || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

async function load() {
  try {
    return JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

async function save(list) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(list, null, 2));
  await fs.rename(tmp, DATA_FILE);
}

function clean(input) {
  const type = input.type === 'income' ? 'income' : 'expense';
  const amount = Math.abs(Number(input.amount));
  if (!Number.isFinite(amount)) throw new Error('Amount must be a number');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.date || ''))) throw new Error('Date must be YYYY-MM-DD');
  return {
    type,
    amount: Math.round(amount * 100) / 100,
    date: input.date,
    description: String(input.description || '').trim(),
    category: String(input.category || '').trim(),
    notes: String(input.notes || '').trim(),
  };
}

const keyOf = (t) => [t.type, t.date, t.amount.toFixed(2), t.description.toLowerCase()].join('|');

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 20 * 1024 * 1024) throw new Error('Request too large');
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', 'transactions', id?]
  if (parts[1] !== 'transactions') return send(res, 404, { error: 'Not found' });
  const id = parts[2];
  const list = await load();

  if (req.method === 'GET' && !id) return send(res, 200, list);

  if (req.method === 'POST' && id === 'import') {
    // Bulk import: skips rows that already exist (same type, date, amount, description).
    const body = await readBody(req);
    const seen = new Set(list.map(keyOf));
    let added = 0, skipped = 0;
    for (const row of body.transactions || []) {
      const t = { id: crypto.randomUUID(), ...clean(row), createdAt: new Date().toISOString() };
      if (seen.has(keyOf(t))) { skipped++; continue; }
      seen.add(keyOf(t));
      list.push(t);
      added++;
    }
    await save(list);
    return send(res, 200, { added, skipped });
  }

  if (req.method === 'POST' && !id) {
    const t = { id: crypto.randomUUID(), ...clean(await readBody(req)), createdAt: new Date().toISOString() };
    list.push(t);
    await save(list);
    return send(res, 201, t);
  }

  const idx = list.findIndex((t) => t.id === id);
  if (idx === -1) return send(res, 404, { error: 'Transaction not found' });

  if (req.method === 'PUT') {
    list[idx] = { ...list[idx], ...clean(await readBody(req)) };
    await save(list);
    return send(res, 200, list[idx]);
  }
  if (req.method === 'DELETE') {
    const [removed] = list.splice(idx, 1);
    await save(list);
    return send(res, 200, removed);
  }
  return send(res, 405, { error: 'Method not allowed' });
}

async function staticFile(res, url) {
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('Not found');
  }
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else await staticFile(res, url);
  } catch (err) {
    send(res, 400, { error: err.message });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Track Cash running at http://localhost:${PORT}`);
});
