'use client';

import { useEffect, useState } from 'react';
import { Save, Trash2 } from 'lucide-react';
import { AppNavbarContent } from '@/components/app-navbar';
import { StorageBackupPanel } from '@/components/storage-backup-panel';
import { YasImporterPanel } from '@/components/yas-importer-panel';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup } from '@/components/ui/field';
import { FormattedInput } from '@/components/ui/formatted-input';
import { Input, Select } from '@/components/ui/input';
import { FilterChoices, TableToolbar } from '@/components/ui/table-toolbar';
import { usePersistedAction } from '@/hooks/use-persisted-action';
import { useUrlValue } from '@/hooks/use-url-value';
import { useWorkspacePreferences, type MenuPreset } from '@/hooks/use-workspace-preferences';
import { confirmDialog, notify } from '@/lib/feedback';
import { INVOICE_PAPER_SIZES, INVOICE_TEMPLATES } from '@/lib/invoice-templates';
import { defaultSettingsSection, settingsHref, settingsSections, type SettingsSection } from '@/lib/settings-sections';
import { clearApplicationDatabase } from '@/lib/storage';
import { useAccountingStore } from '@/lib/store';
import type { BusinessSettings, DocumentSequenceKey } from '@/lib/types';
import { cn } from '@/lib/utils';

type Sequence = BusinessSettings['numbering'][DocumentSequenceKey];
type DocumentOptions = Pick<BusinessSettings, 'currency' | 'defaultTax' | 'defaultInvoiceTemplateId' | 'defaultInvoicePaperSize'>;

const sequenceLabels: Record<DocumentSequenceKey, string> = {
  sale: 'فاکتور فروش', purchase: 'فاکتور خرید', quote: 'پیش‌فاکتور', receipt: 'دریافت', payment: 'پرداخت', check: 'چک',
};

export function SettingsView() {
  const [section, setSection] = useUrlValue<SettingsSection>('section', defaultSettingsSection,
    (value) => settingsSections.find((item) => item.value === value)?.value ?? defaultSettingsSection);
  const sectionInfo = settingsSections.find((item) => item.value === section)!;
  const settings = useAccountingStore((state) => state.settings);
  const setSettings = useAccountingStore((state) => state.setSettings);
  const [options, setOptions] = useState<Partial<DocumentOptions>>({});
  const [sequences, setSequences] = useState<Partial<Record<DocumentSequenceKey, Partial<Sequence>>>>({});
  const submission = usePersistedAction();
  const draft = { ...settings, ...options };
  const numbering = { ...settings.numbering };
  for (const key of Object.keys(sequences) as DocumentSequenceKey[]) {
    numbering[key] = { ...numbering[key], ...sequences[key] };
  }
  const dirty = Object.keys(options).length > 0 || Object.keys(sequences).length > 0;

  useEffect(() => {
    const upgradeAnchor = () => {
      const oldSection = settingsSections.find((item) => '#' + item.anchor === window.location.hash);
      if (oldSection) window.history.replaceState(null, '', settingsHref(oldSection.value));
    };
    upgradeAnchor();
    window.addEventListener('hashchange', upgradeAnchor);
    return () => window.removeEventListener('hashchange', upgradeAnchor);
  }, []);

  const save = () => void submission.run(() => setSettings({ ...draft, numbering }), () => {
    setOptions({});
    setSequences({});
    notify('تنظیمات اسناد ذخیره شد.', 'success');
  });

  return <div dir="rtl" className="flex flex-col gap-5">
    {section !== 'backup' && <AppNavbarContent title="تنظیمات" subtitle={sectionInfo.description}
      actions={section === 'documents' && <Button disabled={!dirty || submission.busy} onClick={save}><Save data-icon="inline-start" /> {submission.busy ? 'در حال ذخیره…' : 'ذخیرهٔ تنظیمات اسناد'}</Button>} />}
    <Card>
      <TableToolbar choices={<FilterChoices label="بخش تنظیمات" value={section} options={settingsSections} onChange={setSection} />} />
    </Card>
    {section === 'workspace' && <WorkspaceSettings />}
    {section === 'documents' && <>
      {submission.error && <Alert variant="destructive"><AlertDescription>{submission.error}</AlertDescription></Alert>}
      <DocumentSettings value={draft} busy={submission.busy} onChange={(changes) => setOptions((current) => ({ ...current, ...changes }))} />
      <NumberingSettings value={numbering} busy={submission.busy} onChange={(key, change) => setSequences((current) => ({
        ...current, [key]: { ...current[key], ...change },
      }))} />
    </>}
    {section === 'backup' && <StorageBackupPanel subtitle={sectionInfo.description} />}
    {section === 'maintenance' && <DataMaintenance />}
  </div>;
}

function WorkspaceSettings() {
  const { preferences, update } = useWorkspacePreferences();
  return <Card>
    <CardHeader><div><CardTitle>ترجیحات این دستگاه</CardTitle><CardDescription>تغییرات بلافاصله در همین مرورگر اعمال می‌شوند.</CardDescription></div></CardHeader>
    <CardContent>
      <FieldGroup className="sm:grid-cols-2">
        <Field label="چیدمان منو">
          <Select value={preferences.menuPreset} onChange={(event) => update({ menuPreset: event.target.value as MenuPreset })}>
            <option value="services">خدمات و طراحی</option><option value="individual">فردی و فریلنسر</option><option value="retail">فروشگاهی</option>
          </Select>
        </Field>
        <label className="flex items-center gap-2 self-end rounded-xl border border-slate-200 px-3 py-2 text-sm">
          <input type="checkbox" className="size-4 accent-sky-600" checked={preferences.reducedEffects} onChange={(event) => update({ reducedEffects: event.target.checked })} />
          کاهش افکت‌های بصری و حرکت
        </label>
      </FieldGroup>
    </CardContent>
  </Card>;
}

function DocumentSettings({ value, onChange, busy }: { value: DocumentOptions; onChange: (changes: Partial<DocumentOptions>) => void; busy: boolean }) {
  return <Card>
    <CardHeader><div><CardTitle>پیش‌فرض فاکتور</CardTitle><CardDescription>قالب و اندازهٔ کاغذ برای فاکتورهای جدید استفاده می‌شوند.</CardDescription></div></CardHeader>
    <CardContent className="flex flex-col gap-5">
      <FieldGroup className="sm:grid-cols-3">
        <Field label="واحد پول">
          <Select disabled={busy} value={value.currency} onChange={(event) => onChange({ currency: event.target.value === 'ریال' ? 'ریال' : 'تومان' })}>
            <option value="تومان">تومان</option><option value="ریال">ریال</option>
          </Select>
        </Field>
        <Field label="مالیات پیش‌فرض"><FormattedInput disabled={busy} min={0} value={value.defaultTax} onValueChange={(defaultTax) => onChange({ defaultTax })} /></Field>
        <Field label="اندازهٔ کاغذ">
          <Select disabled={busy} value={value.defaultInvoicePaperSize || 'A4'} onChange={(event) => onChange({ defaultInvoicePaperSize: event.target.value === 'A5' ? 'A5' : 'A4' })}>
            {INVOICE_PAPER_SIZES.map((size) => <option key={size.id} value={size.id}>{size.label}</option>)}
          </Select>
        </Field>
      </FieldGroup>
      <fieldset disabled={busy} className="min-w-0">
        <legend className="mb-2 text-sm font-bold text-slate-700">قالب فاکتور</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {INVOICE_TEMPLATES.map((template) => {
            const selected = value.defaultInvoiceTemplateId === template.id;
            return <label key={template.id} className={cn('invoice-template-choice relative block cursor-pointer text-right focus-within:ring-2 focus-within:ring-sky-500',
              selected && 'invoice-template-choice-selected')}>
              <input type="radio" name="invoice-template" value={template.id} checked={selected} className="sr-only" onChange={() => onChange({ defaultInvoiceTemplateId: template.id })} />
              <InvoiceTemplateThumbnail templateId={template.id} />
              <span className="mt-2 block text-sm font-bold">{template.label}</span>
              <span className="mt-1 block text-xs leading-5 text-slate-500">{template.description}</span>
            </label>;
          })}
        </div>
      </fieldset>
    </CardContent>
  </Card>;
}

function InvoiceTemplateThumbnail({ templateId }: { templateId: DocumentOptions['defaultInvoiceTemplateId'] }) {
  return <span className={'invoice-template-thumbnail invoice-template-thumbnail-' + templateId} aria-hidden="true">
    <span className="invoice-template-thumbnail-heading" />
    <span className="invoice-template-thumbnail-meta"><i /><i /></span>
    <span className="invoice-template-thumbnail-row" />
    <span className="invoice-template-thumbnail-row short" />
    <span className="invoice-template-thumbnail-total" />
  </span>;
}

function NumberingSettings({ value, onChange, busy }: {
  value: BusinessSettings['numbering']; onChange: (key: DocumentSequenceKey, changes: Partial<Sequence>) => void; busy: boolean;
}) {
  return <Card>
    <CardHeader><CardTitle>الگوی شماره‌گذاری اسناد</CardTitle></CardHeader>
    <CardContent className="grid gap-3 md:grid-cols-2">
      {(Object.keys(sequenceLabels) as DocumentSequenceKey[]).map((key) => <fieldset key={key} disabled={busy} className="min-w-0 rounded-xl border border-slate-200 px-3 pb-3">
        <legend className="px-1 text-sm font-semibold text-slate-700">{sequenceLabels[key]}</legend>
        <FieldGroup className="mt-2 sm:grid-cols-3">
          <Field label="پیشوند"><Input value={value[key].prefix} onChange={(event) => onChange(key, { prefix: event.target.value })} /></Field>
          <Field label="شمارهٔ بعدی"><FormattedInput allowDecimal={false} min={1} value={value[key].next} onValueChange={(next) => onChange(key, { next })} /></Field>
          <Field label="تعداد رقم"><FormattedInput allowDecimal={false} min={1} max={12} value={value[key].padding} onValueChange={(padding) => onChange(key, { padding })} /></Field>
        </FieldGroup>
      </fieldset>)}
    </CardContent>
  </Card>;
}

function DataMaintenance() {
  const [busy, setBusy] = useState(false);
  const reset = async () => {
    if (!await confirmDialog(
      'اسناد و تنظیمات حسابداری پاک می‌شوند. پیش از پاک‌سازی یک نسخهٔ کامل از وضعیت فعلی ثبت می‌شود. حساب مدیر و نسخه‌های پشتیبان باقی می‌مانند.',
      { title: 'پاک‌کردن داده‌های حسابداری', confirmLabel: 'پاک‌کردن و شروع دوباره', danger: true },
    )) return;
    setBusy(true);
    try {
      await clearApplicationDatabase();
      window.location.reload();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'پاک‌سازی داده‌ها انجام نشد.', 'error');
      setBusy(false);
    }
  };
  return <div className="flex flex-col gap-5">
    <YasImporterPanel />
    <Card>
      <CardHeader className="flex-wrap"><div><CardTitle className="text-rose-700">پاک‌کردن داده‌های حسابداری</CardTitle>
        <CardDescription>قبل از پاک‌سازی، نسخهٔ کامل داده و پیوست‌ها ذخیره می‌شود.</CardDescription></div>
        <Button variant="danger" disabled={busy} onClick={() => void reset()}><Trash2 data-icon="inline-start" /> پاک‌کردن و شروع دوباره</Button>
      </CardHeader>
    </Card>
  </div>;
}
