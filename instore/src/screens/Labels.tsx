/** Barcode sticker labels (ported from the PC app's BarcodeLabels page). */
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus, Printer, Trash2 } from 'lucide-react';
import { db } from '../data/db';
import type { Item } from '../data/models';
import { stockTotals } from '../services/stock';
import { useBusiness } from '../hooks/billing';
import { money } from '../lib/format';
import { Field, List, Page, Row, Segmented } from '../components/ui';
import { AddItemSheet } from './BillEditor';

const SIZES = { small: { w: '38mm', h: '25mm', bar: 26 }, medium: { w: '50mm', h: '25mm', bar: 28 }, large: { w: '64mm', h: '34mm', bar: 40 } };
const codeOf = (i: Item) => i.barcode || i.sku || `IS${i.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

export default function Labels() {
  const [params] = useSearchParams();
  const biz = useBusiness();
  const stock = useLiveQuery(() => stockTotals());
  const [rows, setRows] = useState<{ item: Item; count: number }[]>([]);
  const [size, setSize] = useState<keyof typeof SIZES>('medium');
  const [show, setShow] = useState({ name: true, price: true, mrp: false, shop: false });
  const [adding, setAdding] = useState(false);
  const itemParam = params.get('item');
  const preset = useLiveQuery(async (): Promise<Item | undefined> => (itemParam ? db.items.get(itemParam) : undefined), [itemParam]);
  useEffect(() => { if (preset && !rows.length) setRows([{ item: preset, count: Math.max(1, Math.min(60, Math.floor(stock?.get(preset.id) ?? 1))) }]); }, [preset, stock]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = (item: Item) => setRows((r) => (r.some((x) => x.item.id === item.id) ? r : [...r, { item, count: Math.max(1, Math.min(60, Math.floor(stock?.get(item.id) ?? 1))) }]));
  const labels = rows.flatMap((r) => Array.from({ length: r.count }, () => r.item));
  const sz = SIZES[size];

  return (
    <Page title="Barcode labels" back large={false}>
      <div className="space-y-3 pt-3">
        <List>
          {rows.map((r, i) => (
            <Row key={r.item.id}>
              <div className="min-w-0 flex-1"><div className="truncate font-medium">{r.item.name}</div><div className="text-xs text-muted">{codeOf(r.item)}</div></div>
              <input className="field w-20 py-2 text-right" type="number" inputMode="numeric" min="1" value={r.count} aria-label={`Labels for ${r.item.name}`}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, count: Math.max(1, Math.min(500, e.target.valueAsNumber || 1)) } : x)))} />
              <button className="flex h-9 w-8 items-center justify-center text-muted" aria-label="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
            </Row>
          ))}
          <Row onClick={() => setAdding(true)} className="text-primary"><Plus size={18} /><span className="flex-1 font-medium">Add items</span></Row>
        </List>
        <Field label="Label size"><Segmented options={[{ id: 'small', label: '38×25mm' }, { id: 'medium', label: '50×25mm' }, { id: 'large', label: '64×34mm' }]} value={size} onChange={setSize} /></Field>
        <div className="flex flex-wrap gap-2">
          {(['name', 'price', 'mrp', 'shop'] as const).map((k) => (
            <button key={k} onClick={() => setShow({ ...show, [k]: !show[k] })} className={`tap rounded-full border px-3 text-sm ${show[k] ? 'border-primary bg-mint text-primary' : 'border-line bg-white text-muted'}`}>
              {show[k] ? '✓ ' : ''}{k === 'shop' ? 'Shop name' : k === 'mrp' ? 'MRP' : k[0].toUpperCase() + k.slice(1)}
            </button>
          ))}
        </div>
        <button className="btn-primary w-full" disabled={!labels.length} onClick={() => window.print()}><Printer size={18} /> Print {labels.length} labels</button>
        <p className="text-xs text-muted">Print on A4 sticker sheets or a label printer. Items without a barcode use their item code.</p>
        <div id="bill-print" className="flex flex-wrap gap-[2mm] rounded-2xl border border-line bg-white p-2">
          <style>{'@page { size: A4; margin: 8mm; } @media print { body * { visibility: hidden; } #bill-print, #bill-print * { visibility: visible; } #bill-print { position: absolute; left: 0; top: 0; width: 100%; border: 0; } }'}</style>
          {labels.map((item, i) => (
            <div key={i} className="flex flex-col items-center justify-center overflow-hidden border border-dashed border-line px-1 text-center text-[8px] leading-tight text-black" style={{ width: sz.w, height: sz.h }}>
              {show.shop && <div className="w-full truncate font-semibold">{biz?.business_name}</div>}
              {show.name && <div className="w-full truncate font-medium">{item.name}</div>}
              <Barcode value={codeOf(item)} height={sz.bar} />
              <div className="flex gap-2">
                {show.price && <b className="text-[9px]">{money(item.salePrice)}</b>}
                {show.mrp && !!item.mrp && <span>MRP {money(item.mrp)}</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
      <AddItemSheet open={adding} onClose={() => setAdding(false)} onPick={add} stock={stock} priceField="salePrice" />
    </Page>
  );
}

function Barcode({ value, height }: { value: string; height: number }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let cancelled = false;
    import('jsbarcode').then(({ default: JsBarcode }) => {
      if (cancelled || !ref.current) return;
      const opts = { height, width: 1.2, fontSize: 9, margin: 0, displayValue: true };
      try { JsBarcode(ref.current, value, { ...opts, format: /^\d{13}$/.test(value) ? 'EAN13' : 'CODE128' }); }
      catch { JsBarcode(ref.current, value, { ...opts, format: 'CODE128' }); }
    });
    return () => { cancelled = true; };
  }, [value, height]);
  return <svg ref={ref} className="max-w-full" />;
}
