import { parseCSV, guessMapping, toTransactions } from './importer.js';

const $ = (id) => document.getElementById(id);
let transactions = [];
let editingId = null;

// ---------- API ----------
async function api(path, options = {}) {
  const res = await fetch('/api/transactions' + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

async function refresh() {
  transactions = await api('');
  buildPeriodOptions();
  render();
}

// ---------- Formatting ----------
const currency = () => localStorage.getItem('currency') || 'USD';
const money = (n) => new Intl.NumberFormat(undefined, { style: 'currency', currency: currency() }).format(n);
const monthLabel = (ym) => new Date(ym + '-01T00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const dateLabel = (d) => new Date(d + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), 2600);
}
const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time

// ---------- Period ----------
function buildPeriodOptions() {
  const sel = $('period');
  const current = sel.value || 'all';
  const months = [...new Set(transactions.map((t) => t.date.slice(0, 7)))].sort().reverse();
  const years = [...new Set(transactions.map((t) => t.date.slice(0, 4)))].sort().reverse();
  sel.innerHTML = [
    '<option value="all">All time</option>',
    '<option value="this-month">This month</option>',
    '<option value="last-month">Last month</option>',
    '<option value="this-year">This year</option>',
    years.length ? `<optgroup label="Year">${years.map((y) => `<option value="y:${y}">${y}</option>`).join('')}</optgroup>` : '',
    months.length ? `<optgroup label="Month">${months.map((m) => `<option value="m:${m}">${monthLabel(m)}</option>`).join('')}</optgroup>` : '',
    '<option value="custom">Custom range…</option>',
  ].join('');
  sel.value = [...sel.options].some((o) => o.value === current) ? current : 'all';
}

function periodRange() {
  const v = $('period').value;
  const now = new Date();
  const ym = (d) => d.toLocaleDateString('en-CA').slice(0, 7);
  if (v === 'this-month') return [ym(now) + '-01', ym(now) + '-31'];
  if (v === 'last-month') { const m = ym(new Date(now.getFullYear(), now.getMonth() - 1, 1)); return [m + '-01', m + '-31']; }
  if (v === 'this-year') return [now.getFullYear() + '-01-01', now.getFullYear() + '-12-31'];
  if (v.startsWith('y:')) return [v.slice(2) + '-01-01', v.slice(2) + '-12-31'];
  if (v.startsWith('m:')) return [v.slice(2) + '-01', v.slice(2) + '-31'];
  if (v === 'custom') return [$('from').value || '0000-01-01', $('to').value || '9999-12-31'];
  return ['0000-01-01', '9999-12-31'];
}

// ---------- Render ----------
function render() {
  $('customRange').hidden = $('period').value !== 'custom';
  const [from, to] = periodRange();
  const inPeriod = transactions.filter((t) => t.date >= from && t.date <= to);

  // Totals
  const income = inPeriod.filter((t) => t.type === 'income');
  const expense = inPeriod.filter((t) => t.type === 'expense');
  const sum = (list) => list.reduce((s, t) => s + t.amount, 0);
  const totalIn = sum(income), totalOut = sum(expense), net = totalIn - totalOut;
  $('totalIncome').textContent = money(totalIn);
  $('totalExpense').textContent = money(totalOut);
  $('totalNet').textContent = money(net);
  $('totalNet').classList.toggle('negative', net < 0);
  $('incomeCount').textContent = `${income.length} transaction${income.length === 1 ? '' : 's'}`;
  $('expenseCount').textContent = `${expense.length} transaction${expense.length === 1 ? '' : 's'}`;
  $('savingsRate').textContent = totalIn > 0 ? `${Math.round((net / totalIn) * 100)}% savings rate` : '';

  // Categories (expenses)
  const byCat = {};
  for (const t of expense) byCat[t.category || 'Uncategorized'] = (byCat[t.category || 'Uncategorized'] || 0) + t.amount;
  $('categoryBody').innerHTML = Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) =>
    `<tr><td>${esc(c)}</td><td class="num">${money(v)}</td><td class="num share">${totalOut ? Math.round((v / totalOut) * 100) : 0}%</td></tr>`
  ).join('') || '<tr><td colspan="3" class="empty-row">No expenses in this period</td></tr>';

  // Months
  const byMonth = {};
  for (const t of inPeriod) {
    const m = (byMonth[t.date.slice(0, 7)] ||= { in: 0, out: 0 });
    t.type === 'income' ? (m.in += t.amount) : (m.out += t.amount);
  }
  $('monthBody').innerHTML = Object.entries(byMonth).sort((a, b) => b[0].localeCompare(a[0])).map(([m, v]) =>
    `<tr><td>${monthLabel(m)}</td><td class="num">${money(v.in)}</td><td class="num">${money(v.out)}</td><td class="num ${v.in - v.out < 0 ? 'neg' : ''}">${money(v.in - v.out)}</td></tr>`
  ).join('') || '<tr><td colspan="4" class="empty-row">Nothing in this period</td></tr>';

  // Category filter + datalist
  const cats = [...new Set(transactions.map((t) => t.category).filter(Boolean))].sort();
  const catSel = $('categoryFilter'), keep = catSel.value;
  catSel.innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');
  catSel.value = cats.includes(keep) ? keep : '';
  $('categoryList').innerHTML = cats.map((c) => `<option value="${esc(c)}">`).join('');

  // Transactions table
  const q = $('search').value.trim().toLowerCase();
  const type = $('typeFilter').value, cat = catSel.value;
  const rows = inPeriod
    .filter((t) => (!type || t.type === type) && (!cat || t.category === cat))
    .filter((t) => !q || `${t.description} ${t.category} ${t.notes}`.toLowerCase().includes(q))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  $('txBody').innerHTML = rows.map((t) => `
    <tr data-id="${t.id}">
      <td>${dateLabel(t.date)}</td>
      <td>${esc(t.description)}${t.notes ? `<div class="note">${esc(t.notes)}</div>` : ''}</td>
      <td>${esc(t.category)}</td>
      <td class="num ${t.type === 'income' ? 'pos' : ''}">${t.type === 'income' ? '+' : '−'}${money(t.amount)}</td>
    </tr>`).join('');
  $('empty').hidden = transactions.length > 0;
}

// ---------- Add / edit ----------
function openTx(t) {
  editingId = t?.id || null;
  const f = $('txForm');
  f.reset();
  $('txTitle').textContent = t ? 'Edit transaction' : 'Add transaction';
  $('deleteTx').hidden = !t;
  f.type.value = t?.type || 'expense';
  f.amount.value = t?.amount ?? '';
  f.date.value = t?.date || today();
  f.description.value = t?.description || '';
  f.category.value = t?.category || '';
  f.notes.value = t?.notes || '';
  $('txDialog').showModal();
  f.amount.focus();
}

$('txForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  try {
    await api(editingId ? '/' + editingId : '', { method: editingId ? 'PUT' : 'POST', body });
    $('txDialog').close();
    toast(editingId ? 'Saved' : 'Transaction added');
    await refresh();
  } catch (err) { toast(err.message); }
});

$('deleteTx').addEventListener('click', async () => {
  if (!editingId || !confirm('Delete this transaction?')) return;
  await api('/' + editingId, { method: 'DELETE' });
  $('txDialog').close();
  toast('Deleted');
  await refresh();
});

$('txBody').addEventListener('click', (e) => {
  const row = e.target.closest('tr[data-id]');
  if (row) openTx(transactions.find((t) => t.id === row.dataset.id));
});

// ---------- Import ----------
let parsed = null, fileName = '';
const FIELDS = [['date', 'Date', true], ['amount', 'Amount', true], ['description', 'Description', false], ['category', 'Category', false], ['type', 'Income/expense column', false], ['notes', 'Notes', false]];

$('csvFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  fileName = file.name;
  parsed = parseCSV(await file.text());
  const guess = guessMapping(parsed.headers, fileName);
  $('mode').value = guess.mode;
  $('mapping').innerHTML = FIELDS.map(([key, label, req]) => `
    <label>${label}${req ? ' *' : ''}
      <select data-field="${key}">
        <option value="">None</option>
        ${parsed.headers.map((h) => `<option ${guess[key] === h ? 'selected' : ''}>${esc(h)}</option>`).join('')}
      </select>
    </label>`).join('');
  $('mappingArea').hidden = false;
  preview();
});

function currentMapping() {
  const m = { mode: $('mode').value };
  document.querySelectorAll('#mapping select').forEach((s) => (m[s.dataset.field] = s.value));
  return m;
}

function preview() {
  if (!parsed) return;
  const { transactions: tx, problems } = toTransactions(parsed, currentMapping());
  const inc = tx.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const exp = tx.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  $('importSummary').innerHTML = `<b>${tx.length}</b> of ${parsed.rows.length} rows ready · Income <b>${money(inc)}</b> · Expenses <b>${money(exp)}</b>`;
  $('previewBody').innerHTML = tx.slice(0, 8).map((t) =>
    `<tr><td>${t.date}</td><td>${t.type}</td><td>${esc(t.description)}</td><td>${esc(t.category)}</td><td class="num">${money(t.amount)}</td></tr>`).join('');
  $('importProblems').textContent = problems.length
    ? `${problems.length} row(s) will be skipped, e.g. line ${problems[0].line}: ${problems[0].reason}. Check the Date and Amount columns above.`
    : '';
  $('doImport').disabled = tx.length === 0;
  return tx;
}

$('mode').addEventListener('change', preview);
$('mapping').addEventListener('change', preview);

$('doImport').addEventListener('click', async () => {
  const tx = preview();
  try {
    const { added, skipped } = await api('/import', { method: 'POST', body: { transactions: tx } });
    toast(`Imported ${added} transaction${added === 1 ? '' : 's'}` + (skipped ? ` · ${skipped} already here` : ''));
    resetImport();
    $('importDialog').close();
    await refresh();
  } catch (err) { toast(err.message); }
});

function resetImport() {
  parsed = null;
  $('csvFile').value = '';
  $('mappingArea').hidden = true;
  $('doImport').disabled = true;
}

// ---------- Export ----------
$('exportBtn').addEventListener('click', () => {
  const head = ['Date', 'Type', 'Description', 'Category', 'Amount', 'Notes'];
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [head.join(','), ...[...transactions].sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => [t.date, t.type, t.description, t.category, t.amount.toFixed(2), t.notes].map(q).join(','))];
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })),
    download: `track-cash-${today()}.csv`,
  });
  a.click();
  URL.revokeObjectURL(a.href);
});

// ---------- Wiring ----------
$('addBtn').addEventListener('click', () => openTx());
const openImport = () => { resetImport(); $('importDialog').showModal(); };
$('importBtn').addEventListener('click', openImport);
$('emptyImport').addEventListener('click', openImport);
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
['period', 'from', 'to', 'typeFilter', 'categoryFilter'].forEach((id) => $(id).addEventListener('change', render));
$('search').addEventListener('input', render);
$('currency').value = currency();
$('currency').addEventListener('change', (e) => { localStorage.setItem('currency', e.target.value); render(); });

refresh().catch((err) => toast('Could not load data: ' + err.message));
