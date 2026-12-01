'use client';

import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldGroup } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Textarea } from '@/components/ui/input';
import { JalaliDatePicker } from '@/components/ui/jalali-date-picker';
import { RecordTable, type RecordColumn } from '@/components/ui/record-table';
import { RecordAction } from '@/components/ui/record-row';
import { buildViewHref } from '@/components/app-routes';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { recordsById } from '@/lib/domain/indexes';
import { inventoryAvailability } from '@/lib/domain/quote-reservations';
import { notify } from '@/lib/feedback';
import { formatPersianDate, todayIso } from '@/lib/standards';
import { useAccountingStore } from '@/lib/store';
import type { StockMovement } from '@/lib/types';
import { money, normalizeDateKey } from '@/lib/utils';

export function ProjectMaterialsCard({ projectId, materialCost }: { projectId: string; materialCost: number }) {
  const { products, movements, invoices, quotes, currency, postProjectMaterial } = useAccountingStore(useShallow((state) => ({
    products: state.products, movements: state.stockMovements, invoices: state.invoices, quotes: state.quotes,
    currency: state.settings.currency, postProjectMaterial: state.postProjectMaterial,
  })));
  const byProduct = recordsById(products);
  const [dialog, setDialog] = useState<{ source?: StockMovement } | null>(null);
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState<number | null>(null);
  const [date, setDate] = useState(todayIso);
  const [note, setNote] = useState('');
  const { run, busy, error, setError } = usePersistedAction();
  const movementsForProject = movements.filter((movement) => movement.projectId === projectId);
  const creditable = (movement: StockMovement) => -movement.quantity - movementsForProject
    .filter((item) => item.returnFromMovementId === movement.id).reduce((sum, item) => sum + item.quantity, 0);
  const source = dialog?.source;
  const available = source ? creditable(source) : productId ? inventoryAvailability({ products, invoices, quotes }, productId).available : 0;
  const start = (original?: StockMovement) => {
    setProductId(original?.productId || '');
    setQuantity(original ? creditable(original) : null);
    setDate(todayIso());
    setNote('');
    setError('');
    setDialog({ source: original });
  };
  const columns: RecordColumn<StockMovement>[] = [
    { id: 'product', title: 'کالا', sortValue: (row) => byProduct.get(row.productId)?.name ?? '', cell: (row) => <RecordAction href={buildViewHref('inventory', { recordId: row.productId })}>{byProduct.get(row.productId)?.name ?? 'کالا'}</RecordAction> },
    { id: 'date', title: 'تاریخ', sortValue: (row) => normalizeDateKey(row.date), cell: (row) => formatPersianDate(row.date) },
    { id: 'direction', title: 'نوع گردش', cell: (row) => row.action === 'project-consumption' ? 'مصرف' : 'برگشت به انبار' },
    { id: 'quantity', title: 'مقدار', sortValue: (row) => Math.abs(row.quantity), cell: (row) => <>{money(Math.abs(row.quantity), 4)} {byProduct.get(row.productId)?.unit}</> },
    { id: 'cost', title: 'اثر بر هزینه', sortValue: (row) => -row.quantity * row.unitCost, cell: (row) => <bdi>{money(-row.quantity * row.unitCost, 4)} {currency}</bdi> },
    { id: 'notes', title: 'شرح', cell: (row) => row.note || '—' },
  ];
  return <Card>
    <CardHeader className="flex-wrap">
      <div><CardTitle>مصرف مصالح پروژه</CardTitle><p className="text-sm text-slate-600">هزینهٔ خالص {money(materialCost, 4)} {currency}</p></div>
      <Button type="button" variant="outline" size="sm" onClick={() => start()}>ثبت مصرف کالا</Button>
    </CardHeader>
    <RecordTable tableId="project-materials" rows={movementsForProject.slice().reverse()} columns={columns} rowId={(row) => row.id}
      emptyText="مصرف کالایی برای این پروژه ثبت نشده است."
      actions={(row) => row.action === 'project-consumption' && creditable(row) > 0.0001 && <Button type="button" variant="outline" size="sm" onClick={() => start(row)}>برگشت کالا</Button>} />
    <Dialog open={!!dialog} onOpenChange={(open) => { if (!open && !busy) setDialog(null); }}>
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{source ? 'برگشت مصالح به انبار' : 'ثبت مصرف مصالح پروژه'}</DialogTitle>
          <DialogDescription>{source ? 'برگشت با بهای ثبت‌شدهٔ مصرف اولیه انجام می‌شود.' : 'کالا از موجودی آزاد کسر و بهای آن در هزینهٔ پروژه ثبت می‌شود.'}</DialogDescription>
        </DialogHeader>
        <FieldGroup className="sm:grid-cols-2">
          <Field label="کالا"><select className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm" disabled={busy || !!source}
            value={productId} onChange={(event) => { setProductId(event.target.value); setQuantity(null); }}>
            <option value="">انتخاب کالا</option>
            {products.filter((product) => product.id === source?.productId || (product.kind === 'product' && !product.archived))
              .map((product) => <option key={product.id} value={product.id}>{product.code} · {product.name}</option>)}
          </select></Field>
          <Field label="مقدار" description={'حداکثر ' + money(Math.max(0, available), 4)}><FormattedInput min={0} value={quantity} onValueChange={setQuantity} onClear={() => setQuantity(null)} disabled={busy} /></Field>
          <Field label="تاریخ"><JalaliDatePicker value={date} onChange={setDate} maxDate={todayIso()} disabled={busy} /></Field>
        </FieldGroup>
        <Field label="شرح ثبت"><Textarea value={note} onChange={(event) => setNote(event.target.value)} disabled={busy} /></Field>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <DialogFooter>
          <Button type="button" disabled={busy || !date || !productId || quantity === null || quantity <= 0 || quantity > available || !note.trim()} onClick={() => void run(
            () => postProjectMaterial(projectId, { productId, quantity: quantity!, date, note, returnFromMovementId: source?.id }),
            () => { notify('گردش مصالح ثبت شد.', 'success'); setDialog(null); },
          )}>ثبت گردش</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setDialog(null)}>انصراف</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </Card>;
}
