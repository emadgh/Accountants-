'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { useAccountingStore } from '@/lib/store';
import type { Project } from '@/lib/types';
import { money } from '@/lib/utils';

export function ProjectBudgetCard({ project, spent, currency }: { project: Project; spent: number; currency: string }) {
  const [amount, setAmount] = useState<number | null>(project.costBudget ?? null);
  const save = useAccountingStore((state) => state.upsertProject);
  const { run, busy, error } = usePersistedAction();
  const difference = project.costBudget === undefined ? undefined : project.costBudget - spent;
  return <Card>
    <CardHeader><CardTitle>بودجه هزینهٔ پروژه</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <span>هزینهٔ ثبت‌شده <b>{money(spent)} {currency}</b></span>
        {difference !== undefined && <span className={difference < 0 ? 'text-rose-700' : 'text-emerald-700'}>
          {difference < 0 ? 'بیش از بودجه' : 'باقی‌ماندهٔ بودجه'} <b>{money(Math.abs(difference))} {currency}</b>
        </span>}
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        void run(() => save({ ...project, costBudget: amount ?? undefined }));
      }}>
        <Field label="بودجهٔ کل"><FormattedInput min={0} value={amount} onValueChange={setAmount} onClear={() => setAmount(null)} disabled={busy} /></Field>
        <Button type="submit" variant="outline" disabled={busy || (amount ?? undefined) === project.costBudget}>ذخیرهٔ بودجه</Button>
      </form>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    </CardContent>
  </Card>;
}
