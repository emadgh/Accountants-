<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## قرارداد رابط جدول‌ها و فیلترها

- عنوان، توضیح کوتاه و عملیات اصلی هر صفحه را با `AppNavbarContent` در نوبار مشترک ثبت کن. از عنوان تکراری یا نوار عملیات اصلی دوم در بدنه پرهیز کن. دکمه‌های مربوط به یک ردیف، فرم، کارت یا ابزار فاکتور در همان بخش قرار می‌گیرند.
- بخش‌های چندحالته از کنترل مشترک `FilterChoices` استفاده می‌کنند. برای انتخاب‌های فرم از `Select` و برای فیلترهای جدول از `FilterSelect` استفاده کن تا سبک پایه یک مرجع داشته باشد.
- پیش از ایجاد یا تغییر جدول مدیریتی یا فیلتر بالای فهرست، [راهنمای جدول‌ها و فیلترها](docs/ui-tables.md) را بخوان.
- فهرست‌های رکوردی از `RecordTable` و جدول‌های تخصصی از `DataTable` استفاده می‌کنند. `RecordTable` خودش بر پایهٔ `DataTable` است.
- فیلترها از `TableToolbar` و کنترل‌های مشترک `FilterChoices`، `FilterSearch`، `FilterSelect`، `FilterDate` و `FilterDateRange` عبور می‌کنند. ظاهر و چیدمان پایه را در همان کامپوننت تغییر بده.
- صفحهٔ کاغذ فاکتور از `DataTable` با `variant="invoice"` استفاده می‌کند. اندازه و جزئیات قالب چاپی در کد قالب فاکتور تعریف می‌شوند.
