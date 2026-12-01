'use client';

import { useEffect, useState } from 'react';
import { replaceUrlQuery } from '@/hooks/use-url-value';

export interface RecordSort {
  column: string;
  descending: boolean;
}

export function readRecordSortQuery(query: Pick<URLSearchParams, 'get'>): RecordSort | undefined {
  const column = query.get('sort');
  const direction = query.get('direction');
  if (!column || (direction !== null && direction !== 'asc' && direction !== 'desc')) return;
  return { column, descending: direction === 'desc' };
}

export function replaceRecordSortQuery(sort: RecordSort | undefined) {
  replaceUrlQuery((query) => {
    query.delete('page');
    if (sort) {
      query.set('sort', sort.column);
      query.set('direction', sort.descending ? 'desc' : 'asc');
    } else {
      query.delete('sort');
      query.delete('direction');
    }
  });
}

export function equalRecordSort(a?: RecordSort, b?: RecordSort) {
  return a?.column === b?.column && a?.descending === b?.descending;
}

export function useRecordTableSort(tableId: string) {
  const key = 'accountants:table-sort:' + tableId;
  const [stored, setStored] = useState<{ key: string; sort?: RecordSort }>();

  useEffect(() => {
    const read = () => {
      let sort: RecordSort | undefined;
      try {
        const raw = window.localStorage.getItem(key);
        const value = raw ? JSON.parse(raw) as Partial<RecordSort> | null : null;
        if (typeof value?.column === 'string' && typeof value.descending === 'boolean') {
          sort = { column: value.column, descending: value.descending };
        }
      } catch {
        // A blocked or invalid preference should leave the default order usable.
      }
      setStored({ key, sort });
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) read();
    };
    read();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);

  const save = (sort?: RecordSort) => {
    setStored({ key, sort });
    try {
      if (sort) window.localStorage.setItem(key, JSON.stringify(sort));
      else window.localStorage.removeItem(key);
    } catch {
      // The order still applies for this visit when persistence is unavailable.
    }
  };

  return { savedSort: stored?.key === key ? stored.sort : undefined, saveSort: save };
}
