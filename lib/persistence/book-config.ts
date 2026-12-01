import 'server-only';

const name = process.env.ACCOUNTING_BOOK;
if (name !== undefined && !/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) {
  throw new Error('Invalid ACCOUNTING_BOOK.');
}

export const accountingBook = name;
