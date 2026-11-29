import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addRecord, InstoreDb, useDatabase, db, setSetting } from '../src/data/db';
import { createItem, bulkEdit } from '../src/services/items';
import { createUser, setupOwner, setUserRole, AuthError } from '../src/services/auth';
import { createEntry, stockOf, nextEntryNo, receive, StockError } from '../src/services/stock';
import { addAccount, updateAccount, accountBalances, createPayment, ensureAccounts } from '../src/services/payments';
import { createParty, blankParty } from '../src/services/parties';
import { saveDocument } from '../src/services/documents';
import { stockSummary, stockByStore, dailyStock, priceList, allTransactions } from '../src/services/reports';
import { importItems, importParties, exportItems, itemTemplate, readSheet, parseCsv, ITEM_COLS, PARTY_COLS } from '../src/services/io';

let n = 0;
let owner = '', main = '', godown = '', rice = '';
const today = new Date().toISOString().slice(0, 10);
const base = { sku: '', barcode: '', categoryId: null, unit: 'PCS', hsn: '', location: '', lowStockQty: 0, gstRate: 5 };

beforeEach(async () => {
  useDatabase(new InstoreDb(`parity-${++n}`));
  owner = await setupOwner('Owner', '1234', 'Shop');
  await setSetting('business_state', 'Tamil Nadu');
  await ensureAccounts();
  main = (await db.stores.toCollection().first())!.id;
  godown = await addRecord(db.stores, { name: 'Godown', kind: 'godown', active: 1 });
  rice = await createItem({ ...base, name: 'Rice', sku: 'R1', purchasePrice: 40, salePrice: 50, mrp: 55 }, { storeId: main, qty: 10, userId: owner });
});

describe('roles', () => {
  it('managers can be created and the last owner is protected', async () => {
    const m = await createUser('Mani', '1111', 'manager');
    expect((await db.users.get(m))?.role).toBe('manager');
    await setUserRole(m, 'staff');
    expect((await db.users.get(m))?.role).toBe('staff');
    await expect(setUserRole(owner, 'manager')).rejects.toBeInstanceOf(AuthError);
  });
});

describe('multi-item stock entries', () => {
  it('in, out and transfer share one receipt number per entry', async () => {
    const oil = await createItem({ ...base, name: 'Oil', purchasePrice: 100, salePrice: 120 });
    const a = await createEntry({ kind: 'in', storeId: main, person: 'Supplier', lines: [{ itemId: rice, qty: 5 }, { itemId: oil, qty: 3 }] }, owner);
    expect(a.entryNo).toBe('SIN-0001');
    const moves = await db.moves.where('ref').equals(a.ref).toArray();
    expect(moves.map((m) => m.entryNo)).toEqual(['SIN-0001', 'SIN-0001']);
    expect(await stockOf(rice, main)).toBe(15);
    const t = await createEntry({ kind: 'transfer', storeId: main, toStoreId: godown, lines: [{ itemId: rice, qty: 4 }] }, owner);
    expect(t.entryNo).toBe('TRF-0001');
    expect(await stockOf(rice, main)).toBe(11);
    expect(await stockOf(rice, godown)).toBe(4);
    await createEntry({ kind: 'out', storeId: main, lines: [{ itemId: oil, qty: 1 }] }, owner);
    expect(await nextEntryNo('out')).toBe('SOUT-0002');
    await expect(createEntry({ kind: 'transfer', storeId: main, toStoreId: main, lines: [{ itemId: rice, qty: 1 }] }, owner)).rejects.toBeInstanceOf(StockError);
  });
});

describe('bulk edit', () => {
  it('changes fields and prices by percent', async () => {
    const oil = await createItem({ ...base, name: 'Oil', purchasePrice: 100, salePrice: 200 });
    await bulkEdit([rice, oil], { gstRate: 12, salePricePct: 10, location: 'Rack 2' });
    const [r, o] = await Promise.all([db.items.get(rice), db.items.get(oil)]);
    expect([r?.gstRate, r?.salePrice, r?.location, r?.purchasePrice]).toEqual([12, 55, 'Rack 2', 40]);
    expect(o?.salePrice).toBe(220);
  });
});

describe('cash & bank accounts', () => {
  it('extra accounts and opening balances count in balances', async () => {
    const hdfc = await addAccount('HDFC', 'bank', 1000);
    await updateAccount('cash', { openingBalance: 500 });
    const cust = await createParty({ ...blankParty('customer'), name: 'C' });
    await createPayment({ direction: 'in', date: today, partyId: cust, accountId: hdfc, amount: 250 }, owner);
    const acc = await accountBalances();
    expect(acc.find((a) => a.id === hdfc)?.balance).toBe(1250);
    expect(acc.find((a) => a.id === 'cash')?.balance).toBe(500);
  });
});

describe('reports', () => {
  it('stock summary, store-wise, daily flow, price list and all transactions', async () => {
    await receive(rice, godown, 6, owner);
    const cust = await createParty({ ...blankParty('customer'), name: 'Kumar' });
    await saveDocument('sales_invoice', { date: today, partyId: cust, storeId: main, isGst: false, lines: [{ itemId: rice, qty: 3, rate: 50 }] }, owner);
    const sum = (await stockSummary(today, today)).find((r) => r.id === rice)!;
    expect([sum.opening, sum.qtyIn, sum.qtyOut, sum.closing, sum.value]).toEqual([0, 16, 3, 13, 520]);
    const mainOnly = (await stockSummary(today, today, main)).find((r) => r.id === rice)!;
    expect(mainOnly.closing).toBe(7);
    const byStore = await stockByStore();
    expect(byStore.rows[0].per).toEqual({ [main]: 7, [godown]: 6 });
    expect((await dailyStock(today, today))[0]).toMatchObject({ item: 'Rice', qtyIn: 16, qtyOut: 3 });
    expect((await priceList())[0]).toMatchObject({ name: 'Rice', salePrice: 50, mrp: 55 });
    const tx = await allTransactions(today, today);
    expect(tx.some((t) => t.kind === 'sales_invoice' && t.amount === 150)).toBe(true);
    expect(tx.some((t) => t.kind === 'stock_in')).toBe(true);
  });
});

describe('Excel / CSV import & export', () => {
  it('parses CSV with quotes', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
  });
  it('imports items from CSV (updates by code, adds new with opening stock, new categories)', async () => {
    const csv = 'Item Name*,Item Code,Category,Unit,GST %,Purchase Price,Sale Price,MRP,Opening Stock\nRice Premium,R1,Grains,KG,5,42,52,60,99\nSugar,S1,Grains,KG,5,38,45,,25\n,,,,,,,,\n';
    const rows = await readSheet(new File([csv], 'items.csv'), ITEM_COLS);
    const r = await importItems(rows, main, owner);
    expect(r).toMatchObject({ created: 1, updated: 1, errors: [] });
    expect((await db.items.get(rice))?.name).toBe('Rice Premium');
    expect(await stockOf(rice)).toBe(10); // updates don't add stock
    const sugar = (await db.items.toArray()).find((i) => i.name === 'Sugar')!;
    expect(await stockOf(sugar.id, main)).toBe(25);
    expect((await db.categories.toArray()).map((c) => c.name)).toEqual(['Grains']);
  });
  it('imports parties and fills the state from GSTIN', async () => {
    const csv = 'Party Name*,Type (customer/supplier/both),Phone,GSTIN\nBlr Traders,supplier,99,29AABCB5678M1Z9\n';
    const r = await importParties(await readSheet(new File([csv], 'p.csv'), PARTY_COLS), 'Tamil Nadu');
    expect(r.created).toBe(1);
    expect((await db.parties.toArray())[0]).toMatchObject({ name: 'Blr Traders', type: 'supplier', state: 'Karnataka' });
  });
  it('round-trips an .xlsx export and reads the template', async () => {
    const blob = await exportItems();
    const rows = await readSheet(new File([await blob.arrayBuffer()], 'items.xlsx'), ITEM_COLS);
    expect(rows[0]).toMatchObject({ name: 'Rice', sku: 'R1', mrp: 55 });
    const tpl = await readSheet(new File([await (await itemTemplate()).arrayBuffer()], 't.xlsx'), ITEM_COLS);
    expect(tpl[0].name).toBe('Sample Item');
  }, 60_000);
});
