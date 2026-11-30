'use client';

import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';

const actionClass = 'rounded font-semibold text-sky-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-600 print:text-inherit print:no-underline';

export function RecordAction({ children, label, onOpen, href }: {
  children: ReactNode;
  label?: string;
  onOpen?: () => void;
  href?: string;
}) {
  if (href) return <Link href={href} prefetch={false} className={actionClass} aria-label={label}>{children}</Link>;
  if (onOpen) return <button type="button" className={actionClass} aria-label={label} onClick={onOpen}>{children}</button>;
  return <>{children}</>;
}

export function RecordRow({ onOpen, href, className, ...props }: Omit<ComponentPropsWithoutRef<'tr'>, 'onClick'> & { onOpen?: () => void; href?: string }) {
  const router = useRouter();
  const clickable = !!(onOpen || href);
  return <tr
    {...props}
    className={cn(clickable && 'cursor-pointer focus-within:bg-sky-50 [&:hover]:bg-sky-50', className)}
    onClick={clickable ? (event) => {
      const target = event.target;
      if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
      if (target.closest('a, button, input, select, textarea, label, summary, [role="button"], [role="link"], [data-row-action]')) return;
      const selection = window.getSelection();
      if (selection?.anchorNode && event.currentTarget.contains(selection.anchorNode) && !selection.isCollapsed) return;
      if (href) router.push(href);
      else onOpen?.();
    } : undefined}
  />;
}
