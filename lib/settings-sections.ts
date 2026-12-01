import { VIEW_PATHS } from './app-features';

export const settingsSections = [
  { value: 'workspace', label: 'ظاهر و چیدمان', description: 'چیدمان منو و جلوه‌های بصری این دستگاه', anchor: 'workspace' },
  { value: 'documents', label: 'اسناد و شماره‌گذاری', description: 'واحد پول، مالیات، قالب و شمارهٔ اسناد', anchor: 'document-settings' },
  { value: 'backup', label: 'پشتیبان‌گیری و بازیابی', description: 'بستهٔ پشتیبان و نسخه‌های ذخیره‌شده روی سرور', anchor: 'backup' },
  { value: 'maintenance', label: 'مدیریت داده', description: 'ابزارهای ورود و پاک‌سازی داده‌های حسابداری', anchor: 'maintenance' },
] as const;

export type SettingsSection = typeof settingsSections[number]['value'];
export const defaultSettingsSection: SettingsSection = 'workspace';

export function settingsHref(section: SettingsSection) {
  return VIEW_PATHS.settings + '?section=' + section;
}
