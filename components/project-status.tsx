import { Badge } from '@/components/ui/badge';
import type { ProjectStatus } from '@/lib/types';

export const projectStatusLabels: Record<ProjectStatus, string> = {
  'in-progress': 'در حال انجام',
  'awaiting-approval': 'منتظر تأیید',
  completed: 'تکمیل‌شده',
  cancelled: 'لغوشده',
};

const statusTones: Record<ProjectStatus, string> = {
  'in-progress': 'bg-sky-50 text-sky-800',
  'awaiting-approval': 'bg-amber-50 text-amber-800',
  completed: 'bg-emerald-50 text-emerald-800',
  cancelled: 'bg-rose-50 text-rose-800',
};

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  return <Badge className={statusTones[status]}>{projectStatusLabels[status]}</Badge>;
}
