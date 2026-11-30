'use client';

import { useSearchParams } from 'next/navigation';

export function replaceUrlQuery(update: (params: URLSearchParams) => void) {
  const url = new URL(window.location.href);
  const previous = url.href;
  update(url.searchParams);
  if (url.href !== previous) window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

export function useUrlValue<T extends string>(key: string, fallback: T, parse?: (value: string) => T) {
  const raw = useSearchParams().get(key);
  const value = raw === null ? fallback : parse ? parse(raw) : raw as T;
  const setValue = (next: T) => replaceUrlQuery((params) => {
    if (next === fallback) params.delete(key);
    else params.set(key, next);
  });
  return [value, setValue] as const;
}
