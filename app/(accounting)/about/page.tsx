'use client';

import { AppNavbarContent } from '@/components/app-navbar';
import { Badge } from '@/components/ui/badge';
import { Card,CardContent,CardHeader,CardTitle } from '@/components/ui/card';
import { capabilities } from '@/lib/app-features';
import packageInfo from '@/package.json';
import {
BadgeCheck,
Database
} from 'lucide-react';
import { motion,useReducedMotion } from 'motion/react';

const cardsContainerVariants = {
  hidden: { opacity: 1 },
  visible: { opacity: 1, transition: { delayChildren: 0.05, staggerChildren: 0.08 } },
};

const cardVariants = {
  hidden: { opacity: 0, y: 16, scale: 0.98 },
  visible: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.34, ease: 'easeOut' as const } },
};

export default function AboutPage() {
  const reduceMotion = useReducedMotion();

  return (
    <div className="flex flex-col gap-5" dir="rtl">
      <AppNavbarContent title="دربارهٔ برنامه" subtitle="امکانات نرم‌افزار حسابداری"
        actions={<Badge className="gap-1.5 bg-sky-50 text-sky-800"><BadgeCheck className="size-4" /> نسخهٔ {packageInfo.version}</Badge>} />

      <Card className="overflow-hidden">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-l from-sky-50 to-white p-6 sm:p-8">
          <div className="flex items-center gap-4">
            <div className="grid h-14 w-14 place-items-center rounded-2xl bg-sky-600 text-white shadow-lg shadow-sky-600/20">
              <Database className="h-7 w-7" />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-900">حسابداری</h2>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
                ابزار یکپارچه برای مدیریت فاکتورهای خدماتی و کالایی، پروژه‌ها، دریافت‌ها و هزینه‌های کسب‌وکار.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <motion.div
        className="grid gap-4 sm:grid-cols-2"
        variants={cardsContainerVariants}
        initial={reduceMotion ? false : 'hidden'}
        animate="visible"
      >
        {capabilities.map(({ title, features, icon: Icon }) => (
          <motion.div key={title} variants={cardVariants}>
            <Card className="h-full">
              <CardHeader className="justify-start gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-700">
                  <Icon className="h-5 w-5" />
                </div>
                <CardTitle>{title}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="list-inside list-disc space-y-1.5 text-sm leading-6 text-slate-600 marker:text-sky-500">
                  {features.map((feature) => <li key={feature}>{feature}</li>)}
                </ul>
              </CardContent>
            </Card>
          </motion.div>
        ))}
      </motion.div>

      <Card>
        <CardHeader><CardTitle>ذخیره و پشتیبان‌گیری</CardTitle></CardHeader>
        <CardContent className="flex items-start gap-3 text-sm leading-6 text-slate-600">
          <Database className="mt-1 h-5 w-5 shrink-0 text-slate-500" />
          <p>اطلاعات و پیوست‌ها در فضای ذخیره‌سازی سرور برنامه نگهداری می‌شوند. از بخش تنظیمات، نسخهٔ پشتیبان تهیه کنید و امکان بازیابی آن را بررسی کنید.</p>
        </CardContent>
      </Card>
    </div>
  );
}
