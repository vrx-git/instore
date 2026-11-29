/** Multi-item Stock In / Out / Transfer with a numbered, printable receipt (as in the PC app). */
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus, Printer, Trash2 } from 'lucide-react';
import { db } from '../data/db';
import type { Item } from '../data/models';
import { createEntry, stockTotals, type EntryKind } from '../services/stock';
import { useStores } from '../hooks/data';
import { useBusiness } from '../hooks/billing';
import { useUserId } from '../hooks/session';
import { fmtDate, money, qty as fq } from '../lib/format';
import { Empty, Field, List, Page, Row, Segmented, useToast } from '../components/ui';
import { AddItemSheet } from './BillEditor';

const TITLE: Record<EntryKind, string> = { in: 'Stock In', out: 'Stock Out', transfer: 'Stock Transfer' };
const RECEIPT: Record<string, string> = { in: 'STOCK RECEIVE RECEIPT', out: 'STOCK ISSUE RECEIPT', transfer: 'STOCK TRANSFER NOTE' };

export function StockEntryScreen() {
  const { kind: k = 'in' } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const userId = useUserId();
  const stores = useStores();
  const [kind, setKind] = useState<EntryKind>((['in', 'out', 'transfer'].includes(k) ? k : 'in') as EntryKind);
  const [storeId, setStoreId] = useState('');
  const [toStoreId, setToStoreId] = useState('');
  const [person, setPerson] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<{ item: Item; qty: number }[]>([]);
  const [adding, setAdding] = useState(false);
  const sid = storeId || stores?.[0]?.id || '';
  const tid = toStoreId && toStoreId !== sid ? toStoreId : stores?.find((s) => s.id !== sid)?.id || '';
  const stock = useLiveQuery(() => stockTotals(sid), [sid]);
  const multi = (stores?.length ?? 0) > 1;

  const add = (item: Item) => setLines((ls) => {
    const i = ls.findIndex((l) => l.item.id === item.id);
    return i >= 0 ? ls.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l)) : [...ls, { item, qty: 1 }];
  });

  const save = async () => {
    try {
      const { ref, entryNo } = await createEntry({ kind, storeId: sid, toStoreId: tid, person, note, lines: lines.map((l) => ({ itemId: l.item.id, qty: l.qty })) }, userId);
      toast(`${TITLE[kind]} ${entryNo} saved`);
      nav(`/stock/receipt/${ref}`, { replace: true });
    } catch (e: any) { toast(e.message, 'error'); }
  };

  return (
    <Page title={TITLE[kind]} back large={false} action={<button className="tap px-1 font-semibold text-primary disabled:opacity-40" disabled={!lines.length} onClick={save}>Save</button>}>
      <div className="space-y-3 pt-3">
        <Segmented options={[{ id: 'in', label: 'Stock in' }, { id: 'out', label: 'Stock out' }, ...(multi ? [{ id: 'transfer' as EntryKind, label: 'Transfer' }] : [])]} value={kind} onChange={setKind} />
        {multi && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={kind === 'transfer' ? 'From' : 'Store'} className={kind === 'transfer' ? '' : 'col-span-2'}>
              <select className="field" value={sid} onChange={(e) => setStoreId(e.target.value)}>{stores?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            </Field>
            {kind === 'transfer' && (
              <Field label="To"><select className="field" value={tid} onChange={(e) => setToStoreId(e.target.value)}>{stores?.filter((s) => s.id !== sid).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            )}
          </div>
        )}
        <Field label={kind === 'out' ? 'Issued to' : kind === 'in' ? 'Received from' : 'Person'}><input className="field" value={person} onChange={(e) => setPerson(e.target.value)} /></Field>
        <List>
          {lines.map((l, i) => {
            const have = stock?.get(l.item.id) ?? 0;
            return (
              <Row key={l.item.id}>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{l.item.name}</div>
                  <div className={`text-xs ${kind !== 'in' && l.qty > have ? 'text-[#8D6E00]' : 'text-muted'}`}>Available {fq(have)} {l.item.unit}</div>
                </div>
                <input className="field w-20 py-2 text-right" type="number" inputMode="decimal" min="0" value={l.qty} aria-label={`Quantity of ${l.item.name}`}
                  onFocus={(e) => e.target.select()} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.valueAsNumber || 0 } : x)))} />
                <button className="flex h-9 w-8 items-center justify-center text-muted" aria-label="Remove" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
              </Row>
            );
          })}
          <Row onClick={() => setAdding(true)} className="text-primary"><Plus size={18} /><span className="flex-1 font-medium">Add items (search or scan)</span></Row>
        </List>
        <Field label="Note"><input className="field" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <button className="btn-primary w-full text-[17px]" disabled={!lines.length || lines.some((l) => !(l.qty > 0))} onClick={save}>Save {TITLE[kind]}</button>
      </div>
      <AddItemSheet open={adding} onClose={() => setAdding(false)} onPick={add} stock={stock} priceField="purchasePrice" />
    </Page>
  );
}

export function StockReceipt() {
  const { ref = '' } = useParams();
  const biz = useBusiness();
  const data = useLiveQuery(async () => {
    const moves = (await db.moves.where('ref').equals(ref).toArray()).filter((m) => !m.deleted);
    if (!moves.length) return null;
    const [items, stores, users] = await Promise.all([db.items.toArray(), db.stores.toArray(), db.users.toArray()]);
    const it = new Map(items.map((i) => [i.id, i])), st = new Map(stores.map((s) => [s.id, s.name])), us = new Map(users.map((u) => [u.id, u.name]));
    const main = moves.filter((m) => m.type !== 'transfer_in');
    const kind = main[0].type === 'transfer_out' ? 'transfer' : main[0].type;
    const d = new Date(main[0].at);
    return {
      kind, entryNo: main[0].entryNo ?? '', date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      from: st.get(main[0].storeId) ?? '', to: kind === 'transfer' ? st.get(moves.find((m) => m.type === 'transfer_in')?.storeId ?? '') ?? '' : '',
      note: main[0].note, by: us.get(main[0].userId) ?? '',
      lines: main.map((m) => { const i = it.get(m.itemId); return { name: i?.name ?? '(deleted item)', unit: i?.unit ?? '', qty: Math.abs(m.qty), rate: i?.purchasePrice ?? 0 }; }),
    };
  }, [ref]);
  if (data === undefined || !biz) return null;
  if (data === null) return <Page title="Receipt" back><Empty title="Receipt not found" /></Page>;
  const totalQty = data.lines.reduce((s, l) => s + l.qty, 0);
  const value = data.lines.reduce((s, l) => s + l.qty * l.rate, 0);
  return (
    <Page title={data.entryNo || 'Receipt'} back large={false}>
      <div className="space-y-3 pt-3">
        <button className="btn-primary w-full" onClick={() => window.print()}><Printer size={18} /> Print / PDF</button>
        <div id="bill-print" className="card bg-white p-4 text-[11px] text-[#263238]">
          <style>{'@page { size: A4; margin: 12mm; } @media print { body * { visibility: hidden; } #bill-print, #bill-print * { visibility: visible; } #bill-print { position: absolute; left: 0; top: 0; width: 100%; border: 0; } }'}</style>
          <div className="flex items-start justify-between border-b-2 border-[#388E3C] pb-2">
            <div>
              <div className="text-base font-bold text-[#388E3C]">{biz.business_name || 'My Shop'}</div>
              {biz.business_address && <div className="whitespace-pre-line">{biz.business_address}</div>}
              {biz.business_phone && <div>Ph: {biz.business_phone}</div>}
            </div>
            <div className="text-right font-bold tracking-wide">{RECEIPT[data.kind] ?? 'STOCK ENTRY'}</div>
          </div>
          <div className="my-2 grid grid-cols-2 gap-1">
            <div>No: <b>{data.entryNo || '—'}</b></div><div className="text-right">Date: <b>{fmtDate(data.date)}</b></div>
            <div>{data.kind === 'transfer' ? 'From' : 'Store'}: <b>{data.from}</b></div>{data.to && <div className="text-right">To: <b>{data.to}</b></div>}
            {data.note && <div className="col-span-2">Note: {data.note}</div>}
          </div>
          <table className="w-full border-collapse">
            <thead><tr className="border-y border-[#C8E6C9] text-left"><th className="p-1">#</th><th className="p-1">Item</th><th className="p-1 text-right">Qty</th><th className="p-1 text-right">Rate</th><th className="p-1 text-right">Value</th></tr></thead>
            <tbody>{data.lines.map((l, i) => <tr key={i} className="border-b border-[#E8F5E9]"><td className="p-1">{i + 1}</td><td className="p-1">{l.name}</td><td className="p-1 text-right">{fq(l.qty)} {l.unit}</td><td className="p-1 text-right">{money(l.rate)}</td><td className="p-1 text-right">{money(l.qty * l.rate)}</td></tr>)}</tbody>
            <tfoot><tr className="font-semibold"><td className="p-1" colSpan={2}>Total</td><td className="p-1 text-right">{fq(totalQty)}</td><td /><td className="p-1 text-right">{money(value)}</td></tr></tfoot>
          </table>
          <div className="mt-10 grid grid-cols-2 text-center text-[10px] text-[#607D8B]">
            <div><div className="mx-auto w-32 border-t border-[#607D8B] pt-1">{data.kind === 'out' ? 'Received by' : 'Delivered by'}</div></div>
            <div><div className="mx-auto w-32 border-t border-[#607D8B] pt-1">Entered by {data.by}</div></div>
          </div>
        </div>
      </div>
    </Page>
  );
}
