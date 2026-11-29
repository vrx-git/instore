/**
 * Excel import / export for items and parties. Uses the same column headings as the
 * PC app (server/src/routes/io.ts), so the same spreadsheets work in both.
 * The Excel library is loaded only when needed.
 */
import { db, addRecord } from '../data/db';
import type { Category } from '../data/models';
import { createItem, updateItem, blankItem, type ItemInput } from './items';
import { createParty, updateParty, blankParty, stateFromGstin, type PartyInput } from './parties';
import { stockTotals } from './stock';

export const ITEM_COLS = [
  ['name', 'Item Name*'], ['sku', 'Item Code'], ['barcode', 'Barcode'], ['category', 'Category'], ['unit', 'Unit'],
  ['hsn', 'HSN'], ['gst_rate', 'GST %'], ['purchase_price', 'Purchase Price'], ['sale_price', 'Sale Price'],
  ['mrp', 'MRP'], ['low_stock_qty', 'Low Stock Qty'], ['opening_qty', 'Opening Stock'], ['location', 'Location'],
] as const;
export const PARTY_COLS = [
  ['name', 'Party Name*'], ['type', 'Type (customer/supplier/both)'], ['phone', 'Phone'], ['email', 'Email'],
  ['gstin', 'GSTIN'], ['state', 'State'], ['address', 'Address'], ['opening_balance', 'Opening Balance (+receivable / -payable)'],
] as const;
type Cols = readonly (readonly [string, string])[];

async function excel() {
  const mod: any = await import('exceljs');
  return mod.default ?? mod;
}

async function buildXlsx(sheet: string, cols: Cols, rows: Record<string, unknown>[]): Promise<Blob> {
  const ExcelJS = await excel();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheet);
  ws.columns = cols.map(([key, header]) => ({ key, header, width: Math.max(14, header.length + 2) }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) ws.addRow(r);
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** Read the first sheet of an .xlsx (or a .csv) into objects keyed by column key. */
export async function readSheet(file: File, cols: Cols): Promise<Record<string, any>[]> {
  const find = (h: string) => {
    const t = h.trim().toLowerCase().replace('*', '');
    return cols.find(([key, header]) => header.toLowerCase().replace('*', '') === t || key === t || header.toLowerCase().split(' (')[0].replace('*', '') === t)?.[0];
  };
  let table: unknown[][];
  if (/\.csv$/i.test(file.name)) {
    table = parseCsv(await file.text());
  } else {
    const ExcelJS = await excel();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const ws = wb.worksheets[0];
    if (!ws) throw new Error('The file has no sheet');
    table = [];
    ws.eachRow({ includeEmpty: false }, (row: any) => {
      const vals: unknown[] = [];
      row.eachCell({ includeEmpty: true }, (cell: any, col: number) => {
        let v = cell.value;
        if (v && typeof v === 'object' && 'result' in v) v = v.result;
        if (v && typeof v === 'object' && 'text' in v) v = v.text;
        if (v && typeof v === 'object' && 'richText' in v) v = v.richText.map((t: any) => t.text).join('');
        vals[col - 1] = v;
      });
      table.push(vals);
    });
  }
  const [head = [], ...body] = table;
  const keys = head.map((h) => find(String(h ?? '')));
  if (!keys.includes('name')) throw new Error('Could not find the name column. Please use the downloaded template.');
  return body
    .map((r, i) => {
      const o: Record<string, any> = { _row: i + 2 };
      keys.forEach((k, c) => { if (k) { const v = r[c]; o[k] = v === null || v === undefined || v === '' ? undefined : typeof v === 'number' ? v : String(v).trim(); } });
      return o;
    })
    .filter((o) => o.name);
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.replace(/^﻿/, ''))).filter((r) => r.some((c) => c.trim()));
}

const num = (v: unknown) => (v === undefined || v === '' ? 0 : Number(v) || 0);
const str = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim());

// ---------------- templates & exports ----------------
export const itemTemplate = () => buildXlsx('items-template', ITEM_COLS, [
  { name: 'Sample Item', sku: 'S001', unit: 'PCS', category: 'General', hsn: '8471', gst_rate: 18, purchase_price: 100, sale_price: 130, mrp: 150, low_stock_qty: 5, opening_qty: 20, location: 'Rack A1' },
]);
export const partyTemplate = () => buildXlsx('parties-template', PARTY_COLS, [
  { name: 'Sample Customer', type: 'customer', phone: '9876543210', state: 'Tamil Nadu', opening_balance: 0 },
]);

export async function exportItems() {
  const [items, cats, stock] = await Promise.all([db.items.filter((i) => !i.deleted && !!i.active).toArray(), db.categories.toArray(), stockTotals()]);
  const cat = new Map(cats.map((c) => [c.id, c.name]));
  const rows = items.sort((a, b) => a.name.localeCompare(b.name)).map((i) => ({
    name: i.name, sku: i.sku, barcode: i.barcode, category: i.categoryId ? cat.get(i.categoryId) ?? '' : '', unit: i.unit, hsn: i.hsn,
    gst_rate: i.gstRate, purchase_price: i.purchasePrice, sale_price: i.salePrice, mrp: i.mrp ?? 0, low_stock_qty: i.lowStockQty,
    opening_qty: stock.get(i.id) ?? 0, location: i.location,
  }));
  return buildXlsx('items', ITEM_COLS.map(([k, h]) => [k, k === 'opening_qty' ? 'Current Stock' : h] as const), rows);
}

export async function exportParties() {
  const rows = (await db.parties.filter((p) => !p.deleted && !!p.active).toArray()).sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({
    name: p.name, type: p.type, phone: p.phone, email: p.email, gstin: p.gstin, state: p.state, address: p.address, opening_balance: p.openingBalance,
  }));
  return buildXlsx('parties', PARTY_COLS, rows);
}

// ---------------- imports ----------------
export interface ImportResult { created: number; updated: number; errors: string[] }

/** Items: rows with an existing Item Code (or same name) update that item; others are added with opening stock. */
export async function importItems(rows: Record<string, any>[], storeId: string, userId: string): Promise<ImportResult> {
  const out: ImportResult = { created: 0, updated: 0, errors: [] };
  const existing = await db.items.filter((i) => !i.deleted).toArray();
  const cats = await db.categories.filter((c) => !c.deleted).toArray();
  const catId = async (name: string) => {
    if (!name) return null;
    let c = cats.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!c) { const id = await addRecord(db.categories, { name }); c = { id, name } as Category; cats.push(c); }
    return c.id;
  };
  for (const r of rows) {
    try {
      const input: ItemInput = {
        ...blankItem(), name: str(r.name), sku: str(r.sku), barcode: str(r.barcode), categoryId: await catId(str(r.category)),
        unit: str(r.unit).toUpperCase() || 'PCS', hsn: str(r.hsn), gstRate: num(r.gst_rate), purchasePrice: num(r.purchase_price),
        salePrice: num(r.sale_price), mrp: num(r.mrp), lowStockQty: num(r.low_stock_qty), location: str(r.location),
      };
      const match = existing.find((i) => (input.sku && i.sku.toLowerCase() === input.sku.toLowerCase()) || (!input.sku && i.name.toLowerCase() === input.name.toLowerCase()));
      if (match) { await updateItem(match.id, input); out.updated++; continue; }
      const qty = num(r.opening_qty);
      const id = await createItem(input, qty > 0 ? { storeId, qty, userId } : undefined);
      existing.push({ ...input, id } as any);
      out.created++;
    } catch (e: any) {
      out.errors.push(`Row ${r._row}: ${e.message}`);
    }
  }
  return out;
}

/** Parties: rows with the same name update the existing party; others are added. */
export async function importParties(rows: Record<string, any>[], defaultState: string): Promise<ImportResult> {
  const out: ImportResult = { created: 0, updated: 0, errors: [] };
  const existing = await db.parties.filter((p) => !p.deleted).toArray();
  for (const r of rows) {
    try {
      const type = str(r.type).toLowerCase();
      const gstin = str(r.gstin).toUpperCase();
      const input: PartyInput = {
        ...blankParty(), name: str(r.name), type: (['customer', 'supplier', 'both'].includes(type) ? type : 'customer') as PartyInput['type'],
        phone: str(r.phone), email: str(r.email), gstin, state: str(r.state) || stateFromGstin(gstin) || defaultState, address: str(r.address),
        openingBalance: num(r.opening_balance),
      };
      const match = existing.find((p) => p.name.toLowerCase() === input.name.toLowerCase());
      if (match) { await updateParty(match.id, input); out.updated++; }
      else { const id = await createParty(input); existing.push({ ...input, id } as any); out.created++; }
    } catch (e: any) {
      out.errors.push(`Row ${r._row}: ${e.message}`);
    }
  }
  return out;
}
