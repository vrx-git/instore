import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, CheckSquare, Square, Pencil, Barcode, ArrowLeftRight, FileSpreadsheet } from 'lucide-react';
import { useCategories, useItems, useStores } from '../hooks/data';
import { useSession } from '../hooks/session';
import { bulkEdit, type BulkChanges } from '../services/items';
import { qty, money, GST_RATES, UNITS } from '../lib/format';
import { Chips, Empty, Field, List, Page, Row, SearchBar, Sheet, StockBadge, useToast } from '../components/ui';

export default function Items() {
  const nav = useNavigate();
  const toast = useToast();
  const { canManage } = useSession();
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') as 'all' | 'low' | 'out') || 'all';
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [storeId, setStoreId] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const cats = useCategories();
  const stores = useStores();
  const items = useItems({ search, status, categoryId: categoryId || null, storeId: storeId || null });

  const setStatus = (s: string) => setParams(s === 'all' ? {} : { status: s }, { replace: true });
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allSelected = !!items?.length && items.every((i) => selected.has(i.id));

  return (
    <Page title="Items" action={canManage && (
      <>
        <button className="tap flex w-11 items-center justify-center text-primary" onClick={() => { setSelecting(!selecting); setSelected(new Set()); }} aria-label={selecting ? 'Done selecting' : 'Select items'}>
          {selecting ? <span className="text-sm font-semibold">Done</span> : <CheckSquare size={22} />}
        </button>
        <button className="tap flex w-11 items-center justify-center text-primary" onClick={() => nav('/items/new')} aria-label="Add item"><Plus size={26} /></button>
      </>
    )}>
      <div className="pb-1 pt-2">
        <SearchBar value={search} onChange={setSearch} placeholder="Name, SKU, barcode or shelf" />
        <Chips<string>
          options={[{ id: 'all', label: 'All' }, { id: 'low', label: 'Low stock' }, { id: 'out', label: 'Out of stock' },
            ...(cats ?? []).map((c) => ({ id: `c${c.id}`, label: c.name }))]}
          value={categoryId ? `c${categoryId}` : status}
          onChange={(v) => { if (v.startsWith('c')) { setCategoryId(categoryId === v.slice(1) ? '' : v.slice(1)); } else { setCategoryId(''); setStatus(v); } }} />
        {(stores?.length ?? 0) > 1 && (
          <select className="field mb-1 py-2" value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="Store">
            <option value="">All stores</option>
            {stores?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        {!selecting && (
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pt-1">
            <button className="btn-soft min-h-9 shrink-0 px-3 text-sm" onClick={() => nav('/stock/new/in')}><ArrowLeftRight size={15} /> Stock in / out</button>
            <button className="btn-soft min-h-9 shrink-0 px-3 text-sm" onClick={() => nav('/labels')}><Barcode size={15} /> Labels</button>
            {canManage && <button className="btn-soft min-h-9 shrink-0 px-3 text-sm" onClick={() => nav('/import')}><FileSpreadsheet size={15} /> Excel</button>}
          </div>
        )}
      </div>

      {selecting && (
        <div className="-mx-4 mt-1 flex items-center gap-2 border-y border-line bg-mint px-4 py-2 text-sm">
          <button className="font-medium text-primary" onClick={() => setSelected(allSelected ? new Set() : new Set(items?.map((i) => i.id)))}>{allSelected ? 'Clear' : 'Select all'}</button>
          <span className="flex-1 text-muted">{selected.size} selected</span>
          <button className="btn-primary min-h-9 px-3 text-sm" disabled={!selected.size} onClick={() => setBulkOpen(true)}><Pencil size={15} /> Bulk edit</button>
        </div>
      )}

      {items === undefined ? null : items.length ? (
        <>
          <div className="px-1 pb-2 pt-2 text-xs text-muted">{items.length} {items.length === 1 ? 'item' : 'items'} · {money(items.reduce((s, i) => s + Math.max(0, i.value), 0))}</div>
          <List>
            {items.map((i) => (
              <Row key={i.id} onClick={() => (selecting ? toggle(i.id) : nav(`/items/${i.id}`))}>
                {selecting && (selected.has(i.id) ? <CheckSquare size={20} className="text-primary" /> : <Square size={20} className="text-line" />)}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{i.name}</div>
                  <div className="truncate text-xs text-muted">{[i.sku, i.categoryName, i.location].filter(Boolean).join(' · ') || '—'}</div>
                </div>
                <StockBadge status={i.status} qty={qty(i.stock)} unit={i.unit} />
              </Row>
            ))}
          </List>
        </>
      ) : (
        <Empty title={search || status !== 'all' || categoryId ? 'No matching items' : 'No items yet'}>
          {search || status !== 'all' || categoryId ? 'Try a different search or filter.' : canManage ? <button className="btn-primary mt-2" onClick={() => nav('/items/new')}><Plus size={18} /> Add your first item</button> : 'Ask an owner to add items.'}
        </Empty>
      )}

      <BulkEditSheet open={bulkOpen} count={selected.size} onClose={() => setBulkOpen(false)}
        onApply={async (c) => {
          try { const n = await bulkEdit([...selected], c); toast(`${n} items updated`); setBulkOpen(false); setSelecting(false); setSelected(new Set()); }
          catch (e: any) { toast(e.message, 'error'); }
        }} />
    </Page>
  );
}

function BulkEditSheet({ open, count, onClose, onApply }: { open: boolean; count: number; onClose: () => void; onApply: (c: BulkChanges) => void }) {
  const cats = useCategories();
  const [f, setF] = useState<Record<string, string>>({});
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const apply = () => {
    const c: BulkChanges = {};
    if (f.categoryId) c.categoryId = f.categoryId === 'none' ? null : f.categoryId;
    if (f.unit) c.unit = f.unit.toUpperCase();
    if (f.gstRate) c.gstRate = Number(f.gstRate);
    if (f.hsn) c.hsn = f.hsn;
    if (f.lowStockQty) c.lowStockQty = Number(f.lowStockQty);
    if (f.location) c.location = f.location;
    if (f.active) c.active = f.active === '1' ? 1 : 0;
    if (f.salePricePct) c.salePricePct = Number(f.salePricePct);
    if (f.purchasePricePct) c.purchasePricePct = Number(f.purchasePricePct);
    onApply(c);
    setF({});
  };
  return (
    <Sheet open={open} onClose={onClose} title={`Bulk edit ${count} items`}>
      <div className="space-y-3">
        <p className="text-sm text-muted">Leave a field empty to keep it as it is.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category"><select className="field" value={f.categoryId ?? ''} onChange={set('categoryId')}><option value="">—</option><option value="none">No category</option>{cats?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="GST %"><select className="field" value={f.gstRate ?? ''} onChange={set('gstRate')}><option value="">—</option>{GST_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}</select></Field>
          <Field label="Unit"><input className="field" list="bulk-units" value={f.unit ?? ''} onChange={set('unit')} /><datalist id="bulk-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist></Field>
          <Field label="HSN"><input className="field" inputMode="numeric" value={f.hsn ?? ''} onChange={set('hsn')} /></Field>
          <Field label="Low alert at"><input className="field" type="number" inputMode="decimal" value={f.lowStockQty ?? ''} onChange={set('lowStockQty')} /></Field>
          <Field label="Location"><input className="field" value={f.location ?? ''} onChange={set('location')} /></Field>
          <Field label="Sale price ± %"><input className="field" type="number" inputMode="decimal" placeholder="e.g. 5 or -10" value={f.salePricePct ?? ''} onChange={set('salePricePct')} /></Field>
          <Field label="Purchase price ± %"><input className="field" type="number" inputMode="decimal" value={f.purchasePricePct ?? ''} onChange={set('purchasePricePct')} /></Field>
          <Field label="Status" className="col-span-2"><select className="field" value={f.active ?? ''} onChange={set('active')}><option value="">—</option><option value="1">Active</option><option value="0">Archived</option></select></Field>
        </div>
        <button className="btn-primary w-full" onClick={apply}>Apply to {count} items</button>
      </div>
    </Sheet>
  );
}
