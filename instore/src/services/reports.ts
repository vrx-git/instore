/** Expenses and reports (computed on the phone). Ported from the PC app's report queries. */
import { db } from '../data/db';
import { newId, type Doc, type DocType, type Expense } from '../data/models';
import { r2 } from './documents';

// ---------------- expenses ----------------
export const EXPENSE_CATEGORIES = ['Rent', 'Salary', 'Electricity', 'Transport', 'Tea & snacks', 'Repairs', 'Other'];

export async function addExpense(e: { date: string; category: string; accountId: string; amount: number; note?: string }, userId: string) {
  if (!(e.amount > 0)) throw new Error('Amount must be more than 0');
  const id = newId();
  await db.expenses.add({ ...e, note: e.note ?? '', id, createdBy: userId, createdAt: Date.now() } as Expense);
  return id;
}
export const deleteExpense = (id: string) => db.expenses.update(id, { deleted: 1 });

// ---------------- reports ----------------
const inRange = (d: { date: string }, from: string, to: string) => d.date >= from && d.date <= to;
const live = (d: Doc) => !d.deleted && d.status !== 'cancelled';

async function docsOf(type: DocType, from: string, to: string) {
  return (await db.docs.where('type').equals(type).toArray()).filter((d) => live(d) && inRange(d, from, to));
}

const sum = (docs: Doc[]) => ({
  count: docs.length,
  total: r2(docs.reduce((s, d) => s + d.total, 0)),
  taxable: r2(docs.reduce((s, d) => s + d.subtotal, 0)),
  tax: r2(docs.reduce((s, d) => s + d.cgst + d.sgst + d.igst, 0)),
  cost: r2(docs.reduce((s, d) => s + d.costTotal, 0)),
});

/** Profit = sales value (excl. GST) − cost of goods sold − returns' margin − expenses. */
export async function profitLoss(from: string, to: string) {
  const [sales, ret, purch, pret, exp] = await Promise.all([
    docsOf('sales_invoice', from, to), docsOf('sales_return', from, to), docsOf('purchase_invoice', from, to), docsOf('purchase_return', from, to),
    db.expenses.filter((e) => !e.deleted && inRange(e, from, to)).toArray(),
  ]);
  const S = sum(sales), R = sum(ret);
  const gross = r2(S.taxable - S.cost - (R.taxable - R.cost));
  const expenses = r2(exp.reduce((s, e) => s + e.amount, 0));
  const byCat = new Map<string, number>();
  for (const e of exp) byCat.set(e.category || 'Other', r2((byCat.get(e.category || 'Other') ?? 0) + e.amount));
  return {
    sales: S, salesReturn: R, purchase: sum(purch), purchaseReturn: sum(pret),
    grossProfit: gross, expenses, netProfit: r2(gross - expenses),
    expenseByCategory: [...byCat.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
  };
}

export type Group = 'date' | 'month' | 'party' | 'item';
export interface RegisterRow { key: string; bills: number; qty: number; taxable: number; tax: number; total: number; profit: number }

/** Sales or purchases grouped by day, month, party or item. */
export async function register(type: DocType, group: Group, from: string, to: string): Promise<RegisterRow[]> {
  const docs = await docsOf(type, from, to);
  const rows = new Map<string, RegisterRow>();
  const add = (key: string, bills: number, qty: number, taxable: number, tax: number, total: number, profit: number) => {
    const r = rows.get(key) ?? { key, bills: 0, qty: 0, taxable: 0, tax: 0, total: 0, profit: 0 };
    r.bills += bills; r.qty += qty; r.taxable += taxable; r.tax += tax; r.total += total; r.profit += profit;
    rows.set(key, r);
  };
  for (const d of docs) {
    if (group === 'item') {
      for (const l of d.lines) add(l.description, 1, l.qty, l.taxable, l.cgst + l.sgst + l.igst, l.amount, l.taxable - l.qty * l.costRate);
    } else {
      const key = group === 'party' ? d.partyName : group === 'month' ? d.date.slice(0, 7) : d.date;
      add(key, 1, d.lines.reduce((s, l) => s + l.qty, 0), d.subtotal, d.cgst + d.sgst + d.igst, d.total, d.subtotal - d.costTotal);
    }
  }
  const out = [...rows.values()].map((r) => ({ ...r, qty: Math.round(r.qty * 1000) / 1000, taxable: r2(r.taxable), tax: r2(r.tax), total: r2(r.total), profit: r2(r.profit) }));
  return group === 'date' || group === 'month' ? out.sort((a, b) => b.key.localeCompare(a.key)) : out.sort((a, b) => b.total - a.total);
}

/** GSTR-1 (sales) or GSTR-2 (purchases) style summary: B2B bills, B2C by state+rate, notes, HSN. */
export async function gstSummary(kind: 'gstr1' | 'gstr2', from: string, to: string) {
  const [invType, retType]: DocType[] = kind === 'gstr1' ? ['sales_invoice', 'sales_return'] : ['purchase_invoice', 'purchase_return'];
  const parties = new Map((await db.parties.toArray()).map((p) => [p.id, p]));
  const inv = (await docsOf(invType, from, to)).filter((d) => d.isGst);
  const notes = (await docsOf(retType, from, to)).filter((d) => d.isGst);
  const gstin = (d: Doc) => (d.partyId ? parties.get(d.partyId)?.gstin ?? '' : '');
  const b2b = inv.filter((d) => gstin(d)).map((d) => ({ ...d, gstin: gstin(d) }));
  const b2cMap = new Map<string, { placeOfSupply: string; gstRate: number; taxable: number; cgst: number; sgst: number; igst: number }>();
  for (const d of inv.filter((x) => !gstin(x))) for (const l of d.lines) {
    const k = `${d.placeOfSupply}|${l.gstRate}`;
    const r = b2cMap.get(k) ?? { placeOfSupply: d.placeOfSupply, gstRate: l.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    r.taxable += l.taxable; r.cgst += l.cgst; r.sgst += l.sgst; r.igst += l.igst;
    b2cMap.set(k, r);
  }
  const hsnMap = new Map<string, { hsn: string; gstRate: number; qty: number; taxable: number; cgst: number; sgst: number; igst: number }>();
  for (const [docs, sign] of [[inv, 1], [notes, -1]] as const) for (const d of docs) for (const l of d.lines) {
    const k = `${l.hsn || '-'}|${l.gstRate}`;
    const r = hsnMap.get(k) ?? { hsn: l.hsn || '-', gstRate: l.gstRate, qty: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    r.qty += sign * l.qty; r.taxable += sign * l.taxable; r.cgst += sign * l.cgst; r.sgst += sign * l.sgst; r.igst += sign * l.igst;
    hsnMap.set(k, r);
  }
  const round = <T extends Record<string, any>>(r: T) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? r2(v) : v])) as T;
  const totals = (docs: Doc[]) => ({ count: docs.length, taxable: r2(docs.reduce((s, d) => s + d.subtotal, 0)), cgst: r2(docs.reduce((s, d) => s + d.cgst, 0)), sgst: r2(docs.reduce((s, d) => s + d.sgst, 0)), igst: r2(docs.reduce((s, d) => s + d.igst, 0)), total: r2(docs.reduce((s, d) => s + d.total, 0)) });
  return {
    b2b, notes, b2c: [...b2cMap.values()].map(round), hsn: [...hsnMap.values()].map(round).sort((a, b) => a.hsn.localeCompare(b.hsn)),
    summary: { invoices: totals(inv), b2b: totals(b2b), b2c: totals(inv.filter((x) => !gstin(x))), notes: totals(notes) },
  };
}

/** Rows to CSV text (for sharing/exporting a report). */
export function toCsv(header: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [header, ...rows].map((r) => r.map(esc).join(',')).join('\n');
}

// ---------------- stock & other reports (ported from the PC app's Reports page) ----------------
const liveMoves = async () => (await db.moves.toArray()).filter((m) => !m.deleted);
const dayStart = (d: string) => new Date(`${d}T00:00:00`).getTime();
const dayEnd = (d: string) => new Date(`${d}T23:59:59.999`).getTime();
const q3 = (n: number) => Math.round(n * 1000) / 1000;

/** Opening, in, out and closing per item for a date range (optionally one store). */
export async function stockSummary(from: string, to: string, storeId?: string) {
  const [items, cats, moves] = await Promise.all([db.items.filter((i) => !i.deleted && !!i.active).toArray(), db.categories.toArray(), liveMoves()]);
  const cat = new Map(cats.map((c) => [c.id, c.name]));
  const a = dayStart(from), b = dayEnd(to);
  const rows = new Map(items.map((i) => [i.id, { id: i.id, name: i.name, unit: i.unit, category: i.categoryId ? cat.get(i.categoryId) ?? '' : '', lowStockQty: i.lowStockQty, purchasePrice: i.purchasePrice, opening: 0, qtyIn: 0, qtyOut: 0 }]));
  for (const m of moves) {
    if (storeId && m.storeId !== storeId) continue;
    const r = rows.get(m.itemId);
    if (!r) continue;
    if (m.at < a) r.opening += m.qty;
    else if (m.at <= b) { if (m.qty > 0) r.qtyIn += m.qty; else r.qtyOut -= m.qty; }
  }
  return [...rows.values()].map((r) => {
    const closing = q3(r.opening + r.qtyIn - r.qtyOut);
    return { ...r, opening: q3(r.opening), qtyIn: q3(r.qtyIn), qtyOut: q3(r.qtyOut), closing, value: r2(Math.max(0, closing) * r.purchasePrice) };
  }).sort((x, y) => x.name.localeCompare(y.name));
}

/** Item × store stock table. */
export async function stockByStore() {
  const [items, stores, moves] = await Promise.all([db.items.filter((i) => !i.deleted && !!i.active).toArray(), db.stores.filter((s) => !s.deleted && !!s.active).toArray(), liveMoves()]);
  const cell = new Map<string, number>();
  for (const m of moves) cell.set(`${m.itemId}|${m.storeId}`, (cell.get(`${m.itemId}|${m.storeId}`) ?? 0) + m.qty);
  return {
    stores,
    rows: items.sort((x, y) => x.name.localeCompare(y.name)).map((i) => {
      const per = Object.fromEntries(stores.map((s) => [s.id, q3(cell.get(`${i.id}|${s.id}`) ?? 0)]));
      return { id: i.id, name: i.name, unit: i.unit, per, total: q3(Object.values(per).reduce((t, v) => t + v, 0)) };
    }),
  };
}

/** Quantity in and out per day per item. */
export async function dailyStock(from: string, to: string) {
  const [items, moves] = await Promise.all([db.items.toArray(), liveMoves()]);
  const name = new Map(items.map((i) => [i.id, i]));
  const a = dayStart(from), b = dayEnd(to);
  const map = new Map<string, { date: string; item: string; unit: string; qtyIn: number; qtyOut: number }>();
  for (const m of moves) {
    if (m.at < a || m.at > b) continue;
    const d = new Date(m.at);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const k = `${date}|${m.itemId}`;
    const it = name.get(m.itemId);
    const r = map.get(k) ?? { date, item: it?.name ?? '(deleted item)', unit: it?.unit ?? '', qtyIn: 0, qtyOut: 0 };
    if (m.qty > 0) r.qtyIn += m.qty; else r.qtyOut -= m.qty;
    map.set(k, r);
  }
  return [...map.values()].map((r) => ({ ...r, qtyIn: q3(r.qtyIn), qtyOut: q3(r.qtyOut) })).sort((x, y) => y.date.localeCompare(x.date) || x.item.localeCompare(y.item));
}

export async function priceList() {
  const [items, cats] = await Promise.all([db.items.filter((i) => !i.deleted && !!i.active).toArray(), db.categories.toArray()]);
  const cat = new Map(cats.map((c) => [c.id, c.name]));
  return items.map((i) => ({ name: i.name, sku: i.sku, unit: i.unit, hsn: i.hsn, gstRate: i.gstRate, salePrice: i.salePrice, mrp: i.mrp ?? 0, category: i.categoryId ? cat.get(i.categoryId) ?? '' : '' }))
    .sort((x, y) => x.category.localeCompare(y.category) || x.name.localeCompare(y.name));
}

export interface TxRow { date: string; at: number; kind: string; ref: string; refId: string; party: string; amount: number | null; status: string }

/** Every bill, payment, expense and manual stock entry, newest first. */
export async function allTransactions(from: string, to: string): Promise<TxRow[]> {
  const [docs, pays, exps, moves, parties] = await Promise.all([
    db.docs.filter((d) => !d.deleted && d.date >= from && d.date <= to).toArray(),
    db.payments.filter((p) => !p.deleted && p.date >= from && p.date <= to).toArray(),
    db.expenses.filter((e) => !e.deleted && e.date >= from && e.date <= to).toArray(),
    liveMoves(), db.parties.toArray(),
  ]);
  const pn = new Map(parties.map((p) => [p.id, p.name]));
  const rows: TxRow[] = [
    ...docs.map((d) => ({ date: d.date, at: d.createdAt, kind: d.type, ref: d.number, refId: d.id, party: d.partyName, amount: d.total, status: d.status })),
    ...pays.map((p) => ({ date: p.date, at: p.createdAt, kind: `payment_${p.direction}`, ref: p.number, refId: p.id, party: pn.get(p.partyId) ?? '', amount: p.amount, status: '' })),
    ...exps.map((e) => ({ date: e.date, at: e.createdAt, kind: 'expense', ref: e.category, refId: e.id, party: e.note, amount: e.amount, status: '' })),
  ];
  // Manual stock entries (one row per receipt or per quick change).
  const a = dayStart(from), b = dayEnd(to);
  const seen = new Set<string>();
  for (const m of moves) {
    if (m.docId || m.at < a || m.at > b || m.type === 'transfer_in') continue;
    const key = m.entryNo ? m.ref : m.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const d = new Date(m.at);
    rows.push({ date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, at: m.at, kind: `stock_${m.type}`, ref: m.entryNo ?? '', refId: m.entryNo ? m.ref : m.itemId, party: m.note, amount: null, status: '' });
  }
  return rows.sort((x, y) => y.date.localeCompare(x.date) || y.at - x.at);
}
