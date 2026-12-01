import { toEnglishDigits } from '../standards';
import { normalizeDateKey } from '../utils';
import { PAYMENT_EPSILON } from '../payment-allocations';

export function readBankStatementCsv(csv: string) {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (character === '"') {
      if (quoted && csv[index + 1] === '"') { cell += '"'; index += 1; }
      else quoted = !quoted;
    } else if (!quoted && (character === ',' || character === '\n' || character === '\r')) {
      rows.at(-1)!.push(cell.trim());
      cell = '';
      if (character !== ',') {
        rows.push([]);
        if (character === '\r' && csv[index + 1] === '\n') index += 1;
      }
    } else cell += character;
  }
  if (quoted) throw new Error('ساختار نقل‌قول در CSV معتبر نیست.');
  rows.at(-1)!.push(cell.trim());
  const [header, ...lines] = rows.filter((row) => row.some(Boolean));
  const names = header?.map((field) => field.toLowerCase());
  const dateIndex = names?.findIndex((name) => name === 'date' || name === 'تاریخ') ?? -1;
  const amountIndex = names?.findIndex((name) => name === 'amount' || name === 'مبلغ') ?? -1;
  if (dateIndex < 0 || amountIndex < 0) throw new Error('CSV باید ستون‌های date و amount داشته باشد.');
  return lines.map((row, index) => {
    const date = normalizeDateKey(row[dateIndex] || '');
    const raw = toEnglishDigits(row[amountIndex] || '').replace(/[٬,]/g, '').replace('٫', '.').replace('−', '-');
    const amount = Number(raw);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date
      || !raw || !Number.isFinite(amount) || !amount) throw new Error(`تاریخ یا مبلغ ردیف ${index + 2} معتبر نیست.`);
    return { date, amount };
  });
}

export function suggestBankMatches(statement: readonly { date: string; amount: number }[], candidates: readonly { date: string; amount: number; key: string }[]) {
  const dayAmounts = new Map<string, Array<{ amount: number; key: string }>>();
  for (const candidate of candidates) {
    const rows = dayAmounts.get(candidate.date) ?? [];
    rows.push(candidate);
    dayAmounts.set(candidate.date, rows);
  }
  const suggestions = new Map<string, number>();
  for (const row of statement) {
    const matches = (dayAmounts.get(row.date) ?? []).filter((item) => Math.abs(item.amount - row.amount) <= PAYMENT_EPSILON);
    if (matches.length === 1) suggestions.set(matches[0].key, (suggestions.get(matches[0].key) ?? 0) + 1);
  }
  return [...suggestions].flatMap(([key, count]) => count === 1 ? [key] : []);
}
