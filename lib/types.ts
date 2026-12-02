export type CustomerKind = 'customer' | 'supplier' | 'both';
export type CustomerStatus = 'active' | 'archived';
export type ProductKind = 'product' | 'service';
export type InvoiceKind = 'sale' | 'purchase';
export type InvoiceTemplateId = 'classic' | 'modern' | 'compact' | 'blue-ledger' | 'violet-ledger' | 'official' | 'storefront' | 'green-brand';
export type InvoicePaperSize = 'A4' | 'A5';
export type ReturnKind = 'sale-return' | 'purchase-return';
export type ReturnStatus = 'draft' | 'final' | 'void';
export type InvoiceStatus = 'draft' | 'final' | 'partial' | 'settled' | 'void';
export type PaymentMethod = 'cash' | 'card' | 'check' | 'return-credit' | 'opening-credit';
export type PaymentDirection = 'receipt' | 'payment';
export type CheckStatus = 'pending' | 'cleared' | 'bounced';
export type DocumentSequenceKey = 'sale' | 'purchase' | 'receipt' | 'payment' | 'check' | 'quote';
export type QuoteStatus = 'draft' | 'issued' | 'accepted' | 'rejected' | 'converted' | 'cancelled' | 'expired';
export type ProjectStatus = 'in-progress' | 'awaiting-approval' | 'completed' | 'cancelled';

export interface DocumentSequenceConfig {
  prefix: string;
  next: number;
  padding: number;
}

export type DocumentNumberingSettings = Record<DocumentSequenceKey, DocumentSequenceConfig>;

export interface Customer {
  id: string;
  code: string;
  name: string;
  kind: CustomerKind;
  status: CustomerStatus;
  phone: string;
  address: string;
  nationalId: string;
  economicCode: string;
  postalCode: string;
  openingBalance: number;
  notes?: string;
  priceGroup?: string;
}

export interface Product {
  id: string;
  code: string;
  name: string;
  kind: ProductKind;
  /** Server-maintained classification of existing posted invoices when kind changes. */
  invoiceKinds?: Record<string, ProductKind>;
  unit: string;
  salePrice: number;
  buyPrice: number;
  averageCost: number;
  stock: number;
  minStock: number;
  sku?: string;
  barcode?: string;
  category?: string;
  archived?: boolean;
  customerPrices?: Record<string, number>;
  customerGroupPrices?: Record<string, number>;
  notes?: string;
}

export interface InvoiceItem {
  id: string;
  productId?: string;
  description: string;
  details?: string;
  unit: string;
  qty: number;
  unitPrice: number;
  discount?: number;
  discountPercent?: number;
}

export type InvoiceAuditAction = 'created' | 'draft_saved' | 'finalized' | 'revised' | 'voided' | 'template_changed' | 'paper_size_changed';

export interface InvoiceAuditEntry {
  id: string;
  action: InvoiceAuditAction;
  at: string;
  revision: number;
  note?: string;
}

export interface Invoice {
  id: string;
  number: string;
  businessProfileId: string;
  templateId: InvoiceTemplateId;
  paperSize?: InvoicePaperSize;
  kind: InvoiceKind;
  status: InvoiceStatus;
  date: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerNationalId?: string;
  customerEconomicCode?: string;
  customerPostalCode?: string;
  items: InvoiceItem[];
  discount: number;
  tax: number;
  shipping: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
  revision?: number;
  postingVersion?: 2;
  finalizedAt?: string;
  voidedAt?: string;
  voidReason?: string;
  auditTrail?: InvoiceAuditEntry[];
  migrationReview?: { status: 'needs-review'; reason: string };
  projectId?: string;
  projectMilestoneId?: string;
  quoteId?: string;
  dueDate?: string;
  collectionFollowUp?: { note: string; nextDate?: string };
  installments?: Array<{ id: string; dueDate: string; amount: number }>;
}

export interface Quote {
  id: string;
  number: string;
  status: QuoteStatus;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  businessProfileId: string;
  date: string;
  validUntil?: string;
  /** Opt-in reservation; legacy quotes default to false. */
  reserveStock?: boolean;
  items: InvoiceItem[];
  discount: number;
  tax: number;
  shipping: number;
  notes: string;
  projectId?: string;
  linkedInvoiceId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  customerId: string;
  title: string;
  status: ProjectStatus;
  dueDate?: string;
  agreedAmount: number;
  costBudget?: number;
  notes: string;
  milestones?: Array<{ id: string; title: string; dueDate?: string; approvedAt?: string; invoiceId?: string; billingAmount?: number }>;
  invoiceAllocations?: Array<{ invoiceId: string; lineIds: string[] }>;
  createdAt: string;
  updatedAt: string;
}

export interface AttachmentMetadata {
  id: string;
  projectId: string;
  filename: string;
  mimeType: 'application/pdf' | 'image/webp';
  size: number;
  storageKey: string;
  thumbnailKey?: string;
  createdAt: string;
}

export interface ReturnItem {
  id: string;
  originalItemId: string;
  productId?: string;
  description: string;
  unit: string;
  qty: number;
  unitPrice: number;
}

export type ReturnAuditAction = 'created' | 'draft_saved' | 'finalized' | 'voided';

export interface ReturnAuditEntry {
  id: string;
  action: ReturnAuditAction;
  at: string;
  note?: string;
}

export interface ReturnDocument {
  id: string;
  number: string;
  kind: ReturnKind;
  status: ReturnStatus;
  originalInvoiceId: string;
  originalInvoiceNumber: string;
  customerId: string;
  customerName: string;
  date: string;
  items: ReturnItem[];
  totalAmount: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
  finalizedAt?: string;
  voidedAt?: string;
  voidReason?: string;
  auditTrail?: ReturnAuditEntry[];
}

export interface PaymentAllocation {
  invoiceId: string;
  amount: number;
}

export interface Payment {
  id: string;
  documentNumber: string;
  invoiceId?: string;
  allocations?: PaymentAllocation[];
  openingAllocation?: number;
  refundOfReturnId?: string;
  returnCredit?: { returnId: string; sourceInvoiceId: string };
  projectId?: string;
  settlementAccountId?: string;
  customerId: string;
  direction: PaymentDirection;
  method: PaymentMethod;
  checkId?: string;
  amount: number;
  date: string;
  reference?: string;
  notes?: string;
}

export interface CheckRecord {
  id: string;
  documentNumber: string;
  direction: 'received' | 'issued';
  customerId: string;
  amount: number;
  dueDate: string;
  number: string;
  bank: string;
  owner: string;
  status: CheckStatus;
  statusHistory?: Array<{ date: string; status: CheckStatus }>;
  notes?: string;
}

export type StockMovementType = 'opening' | 'purchase' | 'sale' | 'sale-return' | 'purchase-return' | 'reversal' | 'adjustment';
export type StockMovementAction =
  | 'migration-opening'
  | 'product-opening'
  | 'finalize'
  | 'revision-reversal'
  | 'revision'
  | 'void-reversal'
  | 'return-finalize'
  | 'return-void-reversal'
  | 'count'
  | 'project-consumption'
  | 'project-material-return'
  | 'manual-adjustment';

export interface StockMovement {
  id: string;
  productId: string;
  warehouseId: string;
  date: string;
  createdAt: string;
  quantity: number;
  balanceAfter: number;
  averageCostAfter: number;
  unitCost: number;
  type: StockMovementType;
  action: StockMovementAction;
  sourceType: 'invoice' | 'return' | 'adjustment' | 'system';
  sourceId: string;
  sourceReference?: string;
  sourceKind?: InvoiceKind | ReturnKind;
  sourceLineId?: string;
  projectId?: string;
  returnFromMovementId?: string;
  note?: string;
}

export interface StockAdjustmentInput {
  productId: string;
  date: string;
  mode: 'count' | 'delta';
  quantity: number;
  note: string;
}

export type BalanceClosureKind = 'small-difference' | 'forgiveness' | 'bad-debt';
export interface BalanceClosureInput {
  customerId: string;
  date: string;
  kind: BalanceClosureKind;
  note: string;
  allocations: PaymentAllocation[];
}

export type CreditClosureKind = 'tip' | 'rounding' | 'other';
export interface CreditClosureInput {
  customerId: string;
  date: string;
  kind: CreditClosureKind;
  note: string;
  amount: number;
}

export interface AccountAdjustment {
  id: string;
  customerId: string;
  date: string;
  amount: number;
  note: string;
  createdAt: string;
  closure?: { invoiceId: string; kind: BalanceClosureKind; reversalOf?: string };
  creditClosure?: { kind: CreditClosureKind; receipts: Array<{ paymentId: string; amount: number }>; reversalOf?: string };
}

export type LedgerEntryKind =
  | 'opening'
  | 'sale'
  | 'purchase'
  | 'sale-return'
  | 'purchase-return'
  | 'receipt'
  | 'payment'
  | 'check'
  | 'adjustment'
  | 'balance-closure'
  | 'void';

export interface CustomerLedgerEntry {
  id: string;
  customerId: string;
  date: string;
  sortKey: string;
  kind: LedgerEntryKind;
  title: string;
  reference?: string;
  debit: number;
  credit: number;
  balance: number;
  nominalAmount?: number;
  effective: boolean;
  status?: string;
  note?: string;
  invoiceId?: string;
  invoiceKind?: InvoiceKind;
  returnId?: string;
  returnKind?: ReturnKind;
  paymentId?: string;
  checkId?: string;
  adjustmentId?: string;
}

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type NormalBalance = 'debit' | 'credit';

export type SystemAccountKey =
  | 'cash'
  | 'bank'
  | 'accounts-receivable'
  | 'inventory'
  | 'accounts-payable'
  | 'opening-equity'
  | 'sales-revenue'
  | 'sales-returns'
  | 'other-income'
  | 'cogs'
  | 'general-expense'
  | 'purchase-service-expense'
  | 'sale-tax'
  | 'purchase-tax'
  | 'shipping-revenue'
  | 'installment-income'
  | 'purchase-price-variance'
  | 'project-material-expense'
  | BalanceClosureKind;

export interface Account {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  normalBalance: NormalBalance;
  parentId?: string;
  systemKey?: SystemAccountKey;
  settlementKind?: 'bank' | 'cash';
  active: boolean;
}

export interface JournalLine {
  id: string;
  accountId: string;
  debit: number;
  credit: number;
  memo?: string;
}

export type JournalSourceType = 'invoice' | 'return' | 'payment' | 'money-transaction' | 'system';
export type JournalAction = 'post' | 'revision-reversal' | 'revision-post' | 'void-reversal' | 'status-post' | 'status-reversal';

export interface JournalEntry {
  id: string;
  date: string;
  description: string;
  sourceType: JournalSourceType;
  sourceId: string;
  sourceReference?: string;
  action: JournalAction;
  reversalOf?: string;
  createdAt: string;
  lines: JournalLine[];
}

export type MoneyTransactionKind = 'income' | 'expense' | 'transfer';
export type MoneyTransactionStatus = 'final' | 'void';

export interface MoneyTransaction {
  id: string;
  kind: MoneyTransactionKind;
  status: MoneyTransactionStatus;
  date: string;
  amount: number;
  settlementAccountId: string;
  categoryAccountId: string;
  description: string;
  reference?: string;
  createdAt: string;
  updatedAt: string;
  voidedAt?: string;
  voidReason?: string;
  projectId?: string;
}

export type RecurringSchedule = { intervalDays: number; jalaliMonthDay?: never } | { intervalDays?: never; jalaliMonthDay: number };

export type RecurringTransaction = RecurringSchedule & {
  id: string;
  transaction: Pick<MoneyTransaction, 'kind' | 'amount' | 'description' | 'reference' | 'settlementAccountId' | 'categoryAccountId'>;
  nextDate: string;
  paused: boolean;
};

export interface BusinessProfile {
  id: string;
  label: string;
  businessName: string;
  ownerName: string;
  phone: string;
  address: string;
  nationalId: string;
  economicCode: string;
  postalCode: string;
  cardNumber: string;
  iban: string;
  bankName: string;
  invoiceTitle: string;
  footer: string;
  logoImage?: string;
  signatureImage?: string;
  showSignature?: boolean;
}

export interface BusinessSettings {
  businessName: string;
  ownerName: string;
  phone: string;
  address: string;
  nationalId: string;
  economicCode: string;
  postalCode: string;
  cardNumber: string;
  iban: string;
  bankName: string;
  invoiceTitle: string;
  footer: string;
  currency: 'تومان' | 'ریال';
  defaultTax: number;
  numbering: DocumentNumberingSettings;
  businessProfiles: BusinessProfile[];
  defaultBusinessProfileId: string;
  defaultInvoiceTemplateId: InvoiceTemplateId;
  defaultInvoicePaperSize: InvoicePaperSize;
  financialPeriodLock?: Array<{ through: string; reason: string; at: string }>;
  bankReconciliations?: BankReconciliation[];
  recurringTransactions?: RecurringTransaction[];
  registerClosings?: RegisterClosing[];
}

export interface RegisterClosing {
  id: string;
  date: string;
  cashAccountId: string;
  cardAccountId: string;
  countedCash: number;
  countedCard: number;
  expectedCash: number;
  expectedCard: number;
  note: string;
  createdAt: string;
  voidedAt?: string;
  voidReason?: string;
}

export interface BankReconciliation {
  id: string;
  accountId: string;
  through: string;
  closingBalance: number;
  lineKeys: string[];
  reference?: string;
  createdAt: string;
  voidedAt?: string;
  voidReason?: string;
}

export interface AccountingData {
  customers: Customer[];
  products: Product[];
  invoices: Invoice[];
  returns: ReturnDocument[];
  payments: Payment[];
  checks: CheckRecord[];
  adjustments: AccountAdjustment[];
  stockMovements: StockMovement[];
  accounts: Account[];
  journalEntries: JournalEntry[];
  moneyTransactions: MoneyTransaction[];
  quotes: Quote[];
  projects: Project[];
  attachments: AttachmentMetadata[];
  settings: BusinessSettings;
}

export interface OperationResult {
  ok: boolean;
  message?: string;
  code?: string;
  fieldErrors?: Record<string, string>;
  revision?: number;
}

export interface StoreOperationResult extends OperationResult {
  invoice?: Invoice;
}

export interface ReturnOperationResult extends OperationResult {
  returnDocument?: ReturnDocument;
}
