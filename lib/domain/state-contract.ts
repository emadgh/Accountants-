import type {
  Account,
  AccountAdjustment,
  AccountingData,
  AttachmentMetadata,
  BusinessProfile,
  BusinessSettings,
  BalanceClosureInput,
  CreditClosureInput,
  CheckRecord,
  Customer,
  DocumentSequenceKey,
  Invoice,
  InvoicePaperSize,
  MoneyTransaction,
  OperationResult,
  Payment,
  PaymentAllocation,
  Product,
  Project,
  Quote,
  RecurringTransaction,
  ReturnDocument,
  ReturnOperationResult,
  StockAdjustmentInput,
  StoreOperationResult
} from '../types';
import type { RegisterCount } from './register-closing';

export type AccountingState = AccountingData & {
  hydrated: boolean;
  setHydrated: (v: boolean) => void;
  reserveDocumentNumber: (key: DocumentSequenceKey) => string;
  expireQuotes: () => OperationResult;
  upsertQuote: (quote: Quote) => OperationResult;
  setQuoteStatus: (id: string, status: Quote['status']) => OperationResult;
  convertQuoteToInvoice: (id: string) => StoreOperationResult;
  upsertProject: (project: Project) => OperationResult;
  addAttachment: (attachment: AttachmentMetadata) => OperationResult;
  removeAttachment: (id: string) => void;
  createBusinessProfile: (profile: BusinessProfile) => OperationResult & { profile?: BusinessProfile };
  upsertBusinessProfile: (profile: BusinessProfile) => OperationResult;
  deleteBusinessProfile: (id: string) => OperationResult;
  setDefaultBusinessProfile: (id: string) => OperationResult;
  upsertCustomer: (customer: Customer) => void;
  deleteCustomer: (id: string) => OperationResult;
  upsertProduct: (product: Product) => OperationResult;
  deleteProduct: (id: string) => OperationResult;
  saveInvoiceDraft: (invoice: Invoice) => StoreOperationResult;
  setInvoiceTemplate: (id: string, templateId: Invoice['templateId']) => StoreOperationResult;
  setInvoicePaperSize: (id: string, paperSize: InvoicePaperSize) => StoreOperationResult;
  setPurchaseDueDate: (id: string, dueDate: string) => StoreOperationResult;
  setCollectionFollowUp: (id: string, followUp: NonNullable<Invoice['collectionFollowUp']>) => OperationResult;
  setFinancialPeriodLock: (through: string, reason: string) => OperationResult;
  reconcileBank: (input: { accountId: string; through: string; closingBalance: number; lineKeys: string[]; reference?: string }) => OperationResult;
  reverseBankReconciliation: (id: string, reason: string) => OperationResult;
  finalizeInvoice: (invoice: Invoice) => StoreOperationResult;
  finalizeInvoiceWithPayment: (invoice: Invoice, payment?: Payment | Payment[]) => StoreOperationResult;
  reviseInvoice: (invoice: Invoice, reason: string) => StoreOperationResult;
  voidInvoice: (id: string, reason: string) => StoreOperationResult;
  deleteInvoice: (id: string) => StoreOperationResult;
  saveReturnDraft: (document: ReturnDocument) => ReturnOperationResult;
  finalizeReturn: (document: ReturnDocument) => ReturnOperationResult;
  voidReturn: (id: string, reason: string) => ReturnOperationResult;
  deleteReturn: (id: string) => OperationResult;
  addPayment: (payment: Payment) => OperationResult;
  applyReturnCredit: (returnId: string, invoiceId: string, amount: number) => OperationResult;
  applyOpeningCredit: (invoiceId: string, amount: number) => OperationResult;
  refundReturn: (returnId: string, input: { method: 'cash' | 'card'; amount: number; date: string; reference?: string; settlementAccountId?: string }) => OperationResult;
  linkPaymentToInvoice: (paymentId: string, invoiceId: string) => OperationResult;
  allocatePayment: (paymentId: string, allocations: PaymentAllocation[], openingAllocation?: number) => OperationResult;
  repairPaymentInvoiceLinks: (links: Array<{ paymentId: string; invoiceId: string }>) => OperationResult & { updated?: number };
  deletePayment: (id: string, reason: string) => OperationResult;
  addAdjustment: (adjustment: AccountAdjustment) => OperationResult;
  closeInvoiceBalances: (input: BalanceClosureInput) => OperationResult;
  closeCustomerCredit: (input: CreditClosureInput) => OperationResult;
  reverseBalanceClosure: (id: string, reason: string) => OperationResult;
  addStockAdjustment: (input: StockAdjustmentInput) => OperationResult;
  postProjectMaterial: (projectId: string, input: { productId: string; quantity: number; date: string; note: string; returnFromMovementId?: string }) => OperationResult;
  upsertAccount: (account: Account) => OperationResult;
  deleteAccount: (id: string) => OperationResult;
  addMoneyTransaction: (transaction: MoneyTransaction) => OperationResult;
  addRecurringTransaction: (template: RecurringTransaction) => OperationResult;
  pauseRecurringTransaction: (id: string, paused: boolean) => OperationResult;
  postRecurringTransaction: (id: string, expectedDate: string) => OperationResult;
  closeRegister: (input: RegisterCount) => OperationResult;
  reverseRegisterClosing: (id: string, reason: string) => OperationResult;
  voidMoneyTransaction: (id: string, reason: string) => OperationResult;
  upsertCheck: (check: CheckRecord, statusDate?: string) => OperationResult;
  deleteCheck: (id: string) => OperationResult;
  setSettings: (settings: BusinessSettings) => void;
  replaceAll: (data: AccountingData) => void;
  resetAll: () => void;
};

