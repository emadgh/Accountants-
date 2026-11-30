'use client';

import { useUrlValue } from './use-url-value';

export function useRecordId() {
  const [id, setId] = useUrlValue<string>('recordId', '');
  return [id || null, (next: string | null) => setId(next ?? '')] as const;
}
