'use client';

import { useId, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CardHeader } from './card';
import { Input, Select } from './input';
import { JalaliDatePicker, JalaliDateRangePicker } from './jalali-date-picker';

export function FilterChoices<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
}) {
  const name = useId();
  return <fieldset className="min-w-0">
    <legend className="sr-only">{label}</legend>
    <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
      {options.map((option) => <label key={option.value} className="max-w-full">
        <input type="radio" name={name} value={option.value} checked={value === option.value}
          onChange={() => onChange(option.value)} className="peer sr-only" />
        <span className="inline-flex min-h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 py-1 text-sm font-semibold text-slate-600 hover:bg-white hover:text-slate-900 peer-checked:bg-sky-600 peer-checked:text-white peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-sky-600 [&>svg]:size-4">
          {option.label}
        </span>
      </label>)}
    </div>
  </fieldset>;
}

export const archiveFilterOptions = [
  { value: 'active', label: 'فعال' },
  { value: 'archived', label: 'آرشیو' },
  { value: 'all', label: 'همه' },
] as const;

export function TableToolbar({ choices, children, className }: { choices?: ReactNode; children?: ReactNode; className?: string }) {
  return <CardHeader className={cn('flex-col items-stretch gap-3 px-4 py-3', className)}>
    {choices && <div className="flex flex-wrap items-center gap-2">{choices}</div>}
    {children && <div className="flex flex-wrap items-end gap-2 [&>:is(label,[data-field])]:w-full sm:[&>:is(label,[data-field])]:w-auto">{children}</div>}
  </CardHeader>;
}

export function FilterSearch({ value, onChange, placeholder = 'جست‌وجو…' }: { value: string; onChange: (value: string) => void; placeholder?: string }) {
  return <div className="relative w-full sm:max-w-xs">
    <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
    <Input type="search" aria-label={placeholder} className="ps-9" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
  </div>;
}

export function FilterSelect({ className, ...props }: ComponentPropsWithoutRef<'select'>) {
  return <Select className={cn('sm:w-auto sm:max-w-64', className)} {...props} />;
}

export function FilterDate({ className, ...props }: ComponentPropsWithoutRef<typeof JalaliDatePicker>) {
  return <JalaliDatePicker className={cn('sm:max-w-40', className)} {...props} />;
}

export function FilterDateRange({ className, ...props }: ComponentPropsWithoutRef<typeof JalaliDateRangePicker>) {
  return <JalaliDateRangePicker className={cn('sm:max-w-72', className)} {...props} />;
}
