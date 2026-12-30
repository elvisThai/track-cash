// Turning a Notion CSV export (or any CSV) into transactions.

// RFC 4180 CSV parser: handles quoted fields, escaped quotes, newlines in quotes, BOM.
export function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const nonEmpty = rows.filter((r) => r.some((v) => v.trim() !== ''));
  const [headers = [], ...body] = nonEmpty;
  return { headers: headers.map((h) => h.trim()), rows: body };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n) => String(n).padStart(2, '0');

// Returns YYYY-MM-DD or null. Handles Notion's "December 3, 2026", date ranges
// ("December 3, 2026 → December 5, 2026"), ISO dates, and M/D/YYYY.
export function parseDate(value) {
  let s = String(value || '').split('→')[0].trim();
  if (!s) return null;
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return valid(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^([A-Za-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/))) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    return mo === -1 ? null : valid(+m[3], mo + 1, +m[2]);
  }
  if ((m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,})\.?,?\s+(\d{4})/))) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    return mo === -1 ? null : valid(+m[3], mo + 1, +m[1]);
  }
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/))) {
    let [a, b, y] = [+m[1], +m[2], +m[3]];
    if (y < 100) y += 2000;
    // Month first unless that is impossible.
    return a > 12 ? valid(y, b, a) : valid(y, a, b);
  }
  return null;
}

function valid(y, mo, d) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

// Returns a signed number or null. Handles "$1,234.56", "-$20", "(45.00)", "CA$12".
export function parseAmount(value) {
  let s = String(value || '').trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || /^[^\d]*-/.test(s) || /-$/.test(s);
  s = s.replace(/[^\d.]/g, '');
  if (!s) return null;
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

const INCOME_WORDS = /income|earn|salary|pay(check|roll)?|wage|deposit|refund|revenue|gift received|bonus|interest|dividend|^in$|credit/i;

export function typeFromLabel(label) {
  return INCOME_WORDS.test(String(label || '').trim()) ? 'income' : 'expense';
}

// Best guess for which column holds what.
export function guessMapping(headers, fileName = '') {
  const find = (re, exclude = []) => headers.find((h) => re.test(h) && !exclude.includes(h)) || '';
  const date = find(/date|when|day|time/i);
  const amount = find(/amount|cost|price|total|value|sum|spent|paid|\$/i, [date]);
  const type = find(/^type$|kind|income\s*\/\s*expense|in\s*\/\s*out|direction|flow/i, [date, amount]);
  const category = find(/categor|budget|tag|label|group|bucket|^type of/i, [date, amount, type]);
  const description =
    find(/^name$|description|item|title|what|merchant|payee|source|details/i, [date, amount, type, category]) ||
    headers.find((h) => ![date, amount, type, category].includes(h)) || '';
  const notes = find(/note|memo|comment/i, [date, amount, type, category, description]);

  // A file named Income/Expenses is all one type, so a "Type" column there is really a category (e.g. Salary).
  const typeFromName = /income|earning|salary|expense|spend|cost/i.test(fileName);
  if (typeFromName && type && !category) return finish({ date, amount, description, category: type, type: '', notes }, fileName, false);
  return finish({ date, amount, description, category, type, notes }, fileName, Boolean(type));
}

function finish(map, fileName, hasType) {
  let mode = 'expense';
  if (/income|earning|salary/i.test(fileName)) mode = 'income';
  else if (/expense|spend|cost/i.test(fileName)) mode = 'expense';
  else if (hasType) mode = 'column';
  return { ...map, mode };
}

// Notion exports relations like "Groceries (https://www.notion.so/...)" or "Groceries (Groceries%20abc.md)".
// Keep just the readable name; for multi-select/relations with several values keep the first.
export function cleanNotionValue(value) {
  return String(value || '')
    .replace(/\s*\((?:https?:\/\/|[^)]*\.(?:md|csv))[^)]*\)/g, '')
    .split(',')[0]
    .trim();
}

// mode: 'expense' | 'income' | 'column' (use the type column) | 'sign' (negative = expense)
export function toTransactions({ headers, rows }, mapping) {
  const col = (name) => headers.indexOf(name);
  const idx = Object.fromEntries(['date', 'amount', 'description', 'category', 'type', 'notes'].map((k) => [k, col(mapping[k])]));
  const get = (row, k) => (idx[k] >= 0 ? (row[idx[k]] ?? '').trim() : '');

  const ok = [], problems = [];
  rows.forEach((row, i) => {
    const date = parseDate(get(row, 'date'));
    const amount = parseAmount(get(row, 'amount'));
    if (!date || amount === null) {
      problems.push({ line: i + 2, reason: !date ? `unreadable date "${get(row, 'date')}"` : `unreadable amount "${get(row, 'amount')}"` });
      return;
    }
    let type = mapping.mode;
    if (type === 'column') type = typeFromLabel(get(row, 'type'));
    if (type === 'sign') type = amount < 0 ? 'expense' : 'income';
    ok.push({
      type,
      date,
      amount: Math.abs(amount),
      description: get(row, 'description'),
      category: cleanNotionValue(get(row, 'category')),
      notes: get(row, 'notes'),
    });
  });
  return { transactions: ok, problems };
}
