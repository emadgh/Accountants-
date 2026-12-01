import type { ComponentPropsWithoutRef, CSSProperties } from 'react';
import { cn } from '@/lib/utils';

export type DataTableProps = ComponentPropsWithoutRef<'table'> & {
  variant?: 'management' | 'invoice';
  minWidth?: number;
  viewportClassName?: string;
};
export type TableDensity = 'normal' | 'condensed' | 'extra-condensed';

export function DataTable({ className, variant = 'management', minWidth, viewportClassName, style, ...props }: DataTableProps) {
  if (variant === 'invoice') return <table className={cn('app-data-table', className)} style={style} {...props} />;
  const sizing = minWidth === undefined ? style : { ...style, '--table-min-width': minWidth + 'px' } as CSSProperties;
  return <div className={cn('table-wrap', viewportClassName)}>
    <table className={cn('app-data-table data-table', className)} style={sizing} {...props} />
  </div>;
}

export function EmptyRow({ cols, text }: { cols: number; text: string }) {
  return <tr><td colSpan={cols} className="!py-12 text-center text-slate-500" role="status">{text}</td></tr>;
}
