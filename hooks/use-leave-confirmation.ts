'use client';

import { useEffect } from 'react';
import { confirmDialog } from '@/lib/feedback';

const leaveEvent = 'accounting:leave-current-form';

export function requestPageLeave(leave: () => void) {
  if (window.dispatchEvent(new CustomEvent(leaveEvent, { cancelable: true, detail: leave }))) leave();
}

export function useLeaveConfirmation(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    let confirming = false;
    const confirmLeave = async (event: Event) => {
      event.preventDefault();
      if (confirming) return;
      confirming = true;
      try {
        if (await confirmDialog('تغییرات هنوز ذخیره نشده‌اند. از این صفحه خارج می‌شوید؟', {
          title: 'تغییرات ذخیره‌نشده', confirmLabel: 'خروج بدون ذخیره', cancelLabel: 'ادامه ویرایش', danger: true,
        })) (event as CustomEvent<() => void>).detail();
      } finally {
        confirming = false;
      }
    };
    window.addEventListener('beforeunload', warn);
    window.addEventListener(leaveEvent, confirmLeave);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener(leaveEvent, confirmLeave);
    };
  }, [dirty]);
}
