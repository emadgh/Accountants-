import { FormattedInput, formatCardNumber, formatIranIban, formatPostalCode, type TextInputFormat } from '@/components/ui/formatted-input';
import { NumberEdit } from './document-number-edit';
import { money } from '@/lib/utils';

type IdentifierFormat = Exclude<TextInputFormat, 'card'>;

function formatIdentifierForPrint(value: string, format?: IdentifierFormat) {
  if (!value) return '—';
  if (format === 'postalCode') return formatPostalCode(value);
  if (format === 'iban') return formatIranIban(value);
  return value;
}

export function hasText(value: string | null | undefined) {
  return Boolean(value?.trim());
}

export function EditableText({ value, onChange, className = '', readOnly = false, valueDirection, format }: { value: string; onChange?: (v: string) => void; className?: string; readOnly?: boolean; valueDirection?: 'rtl'; format?: IdentifierFormat }) {
  return <>{format
    ? <FormattedInput format={format} dir="ltr" readOnly={readOnly || !onChange} unstyled className={`screen-editor invoice-inline-input ${className}`} value={value} onValueChange={(next) => onChange?.(next)} />
    : <input dir={valueDirection} readOnly={readOnly || !onChange} className={`screen-editor invoice-inline-input ${className}`} value={value} onChange={(e) => onChange?.(e.target.value)} />}
    <span className={`print-only ${className}`} dir={format ? 'ltr' : valueDirection}>{formatIdentifierForPrint(value, format)}</span></>;
}
export function EditableArea({ value, onChange, placeholder }: { value: string; onChange?: (v: string) => void; placeholder?: string }) {
  return <><textarea readOnly={!onChange} className="screen-editor invoice-inline-textarea" value={value} placeholder={placeholder} onChange={(e) => onChange?.(e.target.value)} /><div className="print-only print-block whitespace-pre-wrap leading-6">{value}</div></>;
}
export function MiniEdit({ value, onChange, placeholder, format }: { value: string; onChange?: (v: string) => void; placeholder: string; format?: IdentifierFormat }) {
  return format
    ? <FormattedInput readOnly={!onChange} format={format} dir="ltr" unstyled className="invoice-inline-input !border-slate-200 text-[10px]" value={value} onValueChange={(next) => onChange?.(next)} placeholder={placeholder} />
    : <input readOnly={!onChange} className="invoice-inline-input !border-slate-200 text-[10px]" value={value} onChange={(e) => onChange?.(e.target.value)} placeholder={placeholder} />;
}

export function InfoLine({ label, value, onChange, readOnly = false, valueDirection, format, hideWhenEmptyForPrint = false }: { label: string; value: string; onChange?: (v: string) => void; readOnly?: boolean; valueDirection?: 'rtl'; format?: IdentifierFormat; hideWhenEmptyForPrint?: boolean }) {
  return <div className="invoice-info-line flex min-h-7 items-center gap-1" data-print-empty={hideWhenEmptyForPrint && !hasText(value) ? 'true' : undefined}>
    <span className="invoice-info-line-label shrink-0 font-bold">{label}:</span>
    <EditableText value={value} onChange={onChange} readOnly={readOnly || !onChange} valueDirection={valueDirection} format={format} />
  </div>;
}
export function CardNumberLine({ value, onChange, hideWhenEmptyForPrint = false }: { value: string; onChange?: (value: string) => void; hideWhenEmptyForPrint?: boolean }) {
  return <div className="invoice-info-line flex min-h-7 items-center gap-1" data-print-empty={hideWhenEmptyForPrint && !hasText(value) ? 'true' : undefined}>
    <span className="shrink-0 font-bold">شماره کارت:</span>
    <FormattedInput readOnly={!onChange} format="card" value={value} onValueChange={(next) => onChange?.(next)} unstyled className="screen-editor invoice-inline-input" />
    <span className="print-only" dir="ltr">{formatCardNumber(value) || '—'}</span>
  </div>;
}
export function AmountLine({ label, value, onChange, fixed }: { label: string; value: number; onChange?: (v: number) => void; fixed?: boolean }) {
  return <div className="flex min-h-8 items-center justify-between gap-4" data-zero-adjustment={(!fixed && Number(value ?? 0) === 0) || undefined}>
    <span className="font-bold text-slate-600">{label}</span>
    {fixed ? <span className="font-bold" dir="ltr">{money(value)}</span> : <div className="w-36"><NumberEdit value={value} onChange={onChange!} formatted /></div>}
  </div>;
}
