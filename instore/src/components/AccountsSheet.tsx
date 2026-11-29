import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { useAccounts } from '../hooks/billing';
import { addAccount, updateAccount } from '../services/payments';
import { money } from '../lib/format';
import { Field, List, Row, Segmented, Sheet, useToast } from './ui';

/** Cash & bank accounts: balances, opening balances, add more banks / UPI. */
export function AccountsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const accounts = useAccounts();
  const [edit, setEdit] = useState<{ id?: string; name: string; kind: 'cash' | 'bank'; opening: string } | null>(null);

  const save = async () => {
    if (!edit) return;
    try {
      const opening = Number(edit.opening) || 0;
      if (edit.id) await updateAccount(edit.id, { name: edit.name.trim(), openingBalance: opening });
      else await addAccount(edit.name, edit.kind, opening);
      toast('Saved');
      setEdit(null);
    } catch (e: any) { toast(e.message, 'error'); }
  };

  return (
    <Sheet open={open} onClose={() => { setEdit(null); onClose(); }} title={edit ? (edit.id ? 'Edit account' : 'Add account') : 'Cash & bank accounts'}>
      {edit ? (
        <div className="space-y-3">
          <Field label="Name"><input className="field" autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. HDFC Current, PhonePe" /></Field>
          {!edit.id && <Segmented options={[{ id: 'bank', label: 'Bank / UPI' }, { id: 'cash', label: 'Cash' }]} value={edit.kind} onChange={(kind) => setEdit({ ...edit, kind })} />}
          <Field label="Opening balance ₹ (money in it before using INSTORE)"><input className="field" type="number" inputMode="decimal" value={edit.opening} onChange={(e) => setEdit({ ...edit, opening: e.target.value })} /></Field>
          <div className="flex gap-2">
            <button className="btn-outline flex-1" onClick={() => setEdit(null)}>Back</button>
            <button className="btn-primary flex-1" disabled={!edit.name.trim()} onClick={save}>Save</button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <List>
            {accounts?.map((a) => (
              <Row key={a.id} onClick={() => setEdit({ id: a.id, name: a.name, kind: a.kind, opening: String(a.openingBalance || '') })}>
                <div className="min-w-0 flex-1"><div className="font-medium">{a.name}</div><div className="text-xs capitalize text-muted">{a.kind} · opening {money(a.openingBalance)}</div></div>
                <span className="font-semibold tabular-nums">{money(a.balance)}</span>
                <Pencil size={14} className="text-muted" />
              </Row>
            ))}
          </List>
          <button className="btn-soft w-full" onClick={() => setEdit({ name: '', kind: 'bank', opening: '' })}>Add bank / UPI account</button>
          <p className="text-xs text-muted">Balance = opening + payments received − payments made − expenses (cash sales go to Cash).</p>
        </div>
      )}
    </Sheet>
  );
}
