import { useState } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useStores } from '../hooks/data';
import { useBusiness } from '../hooks/billing';
import { useUserId } from '../hooks/session';
import { exportItems, exportParties, importItems, importParties, itemTemplate, ITEM_COLS, PARTY_COLS, partyTemplate, readSheet, type ImportResult } from '../services/io';
import { Field, List, Page, Row, Segmented, useToast } from '../components/ui';

async function saveBlob(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: any) => boolean };
  if (nav.canShare?.({ files: [file] })) { try { await nav.share({ files: [file], title: name }); } catch { /* cancelled */ } return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

/** Excel import / export for items and parties (same columns as the PC app). */
export default function ImportExport() {
  const toast = useToast();
  const userId = useUserId();
  const stores = useStores();
  const biz = useBusiness();
  const [tab, setTab] = useState<'items' | 'parties'>('items');
  const [storeId, setStoreId] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const sid = storeId || stores?.[0]?.id || '';

  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); } };
  const doImport = (file?: File) => file && run(async () => {
    setResult(null);
    const rows = await readSheet(file, tab === 'items' ? ITEM_COLS : PARTY_COLS);
    const r = tab === 'items' ? await importItems(rows, sid, userId) : await importParties(rows, biz?.business_state ?? '');
    setResult(r);
    toast(`Imported: ${r.created} new, ${r.updated} updated`);
  });

  return (
    <Page title="Excel import / export" back large={false}>
      <div className="space-y-4 pt-3">
        <Segmented options={[{ id: 'items', label: 'Items' }, { id: 'parties', label: 'Customers & suppliers' }]} value={tab} onChange={(t) => { setTab(t); setResult(null); }} />
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>Download the template and fill one {tab === 'items' ? 'item' : 'party'} per row (keep the first row).</li>
          <li>{tab === 'items' ? 'Rows with an existing Item Code (or same name) update that item. New items get their Opening Stock.' : 'Rows with the same party name update that party; others are added.'}</li>
          <li>Upload the file (.xlsx or .csv). Sheets from the PC Stock Register app work too.</li>
        </ol>
        <List>
          <Row onClick={() => !busy && run(async () => saveBlob(await (tab === 'items' ? itemTemplate() : partyTemplate()), `${tab}-template.xlsx`))}>
            <FileSpreadsheet size={18} className="text-primary" /><span className="flex-1">Download template</span>
          </Row>
          <Row onClick={() => !busy && run(async () => saveBlob(await (tab === 'items' ? exportItems() : exportParties()), `instore-${tab}.xlsx`))}>
            <Download size={18} className="text-primary" /><span className="flex-1">Export current {tab === 'items' ? 'items (with stock)' : 'parties'}</span>
          </Row>
        </List>
        {tab === 'items' && (stores?.length ?? 0) > 1 && (
          <Field label="Opening stock goes to"><select className="field" value={sid} onChange={(e) => setStoreId(e.target.value)}>{stores?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        )}
        <label className={`btn-primary w-full cursor-pointer ${busy ? 'opacity-50' : ''}`}>
          <Upload size={18} /> {busy ? 'Working…' : 'Choose file to import'}
          <input type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="sr-only" disabled={busy}
            onChange={(e) => { doImport(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {result && (
          <div className="card p-4 text-sm">
            <b>{result.created}</b> added, <b>{result.updated}</b> updated{result.errors.length ? `, ${result.errors.length} rows skipped` : ''}.
            {result.errors.length > 0 && <ul className="mt-2 list-disc pl-5 text-out">{result.errors.slice(0, 20).map((e) => <li key={e}>{e}</li>)}</ul>}
          </div>
        )}
      </div>
    </Page>
  );
}
