const $ = (id) => document.getElementById(id);
let transactions = [];
let budgets = [];
let editingId = null;

// ---------- API ----------
async function api(path, options = {}) {
  const res = await fetch('/api' + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { notBuilt: data.not_built });
  return data;
}

async function refresh() {
  try {
    [transactions, budgets] = await Promise.all([api('/transactions'), api('/budgets')]);
  } catch (err) {
    if (!err.notBuilt) throw err;
    transactions = [];
    budgets = [];
  }
  buildPeriodOptions();
  render();
  renderStatus();
}

async function renderStatus() {
  try {
    const s = await api('/status');
    const loaded = s.last_loaded_at
      ? new Date(s.last_loaded_at + 'Z').toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      : 'never';
    const n = s.rejected_rows.length;
    $('status').innerHTML = `Notion data loaded ${esc(loaded)}` +
      (n ? ` · <button class="quiet underline" id="showRejected">${n} source row${n === 1 ? '' : 's'} rejected</button>` : '');
    if (n) $('showRejected').onclick = () => alert(s.rejected_rows
      .map((r) => `${r.type} row ${r.source_row}: ${r.rejection_reason} (date "${r.date_raw || ''}", amount "${r.amount_raw || ''}")`)
      .join('\n'));
  } catch {
    $('status').textContent = 'Pipeline has not run yet';
  }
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

// The selected period's month (YYYY-MM) when it covers exactly one month, else null.
function singleMonth() {
  const v = $('period').value;
  const ym = (d) => d.toLocaleDateString('en-CA').slice(0, 7);
  const now = new Date();
  if (v === 'this-month') return ym(now);
  if (v === 'last-month') return ym(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  if (v.startsWith('m:')) return v.slice(2);
  return null;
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

  // Categories (expenses). For a single month, compare against the Notion budgets.
  const byCat = {};
  for (const t of expense) byCat[t.category || 'Uncategorized'] = (byCat[t.category || 'Uncategorized'] || 0) + t.amount;
  const month = singleMonth();
  const budgetFor = Object.fromEntries(budgets.filter((b) => b.month === month).map((b) => [b.category, b.monthly_budget]));
  if (month) for (const c of Object.keys(budgetFor)) byCat[c] ??= 0;
  $('categoryThird').textContent = month ? 'Budget' : 'Share';
  $('categoryBody').innerHTML = Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => {
    let third = `${totalOut ? Math.round((v / totalOut) * 100) : 0}%`;
    if (month) {
      const b = budgetFor[c];
      third = b ? `<span class="${v > b ? 'neg' : ''}">${Math.round((v / b) * 100)}% of ${money(b)}</span>` : '–';
    }
    return `<tr><td>${esc(c)}</td><td class="num">${money(v)}</td><td class="num share">${third}</td></tr>`;
  }).join('') || '<tr><td colspan="3" class="empty-row">No expenses in this period</td></tr>';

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
    await api('/transactions' + (editingId ? '/' + editingId : ''), { method: editingId ? 'PUT' : 'POST', body });
    $('txDialog').close();
    toast(editingId ? 'Saved' : 'Transaction added');
    await refresh();
  } catch (err) { toast(err.message); }
});

$('deleteTx').addEventListener('click', async () => {
  if (!editingId || !confirm('Delete this transaction?')) return;
  await api('/transactions/' + editingId, { method: 'DELETE' });
  $('txDialog').close();
  toast('Deleted');
  await refresh();
});

$('txBody').addEventListener('click', (e) => {
  const row = e.target.closest('tr[data-id]');
  if (row) openTx(transactions.find((t) => t.id === row.dataset.id));
});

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
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
['period', 'from', 'to', 'typeFilter', 'categoryFilter'].forEach((id) => $(id).addEventListener('change', render));
$('search').addEventListener('input', render);
$('currency').value = currency();
$('currency').addEventListener('change', (e) => { localStorage.setItem('currency', e.target.value); render(); });

refresh().catch((err) => toast('Could not load data: ' + err.message));
