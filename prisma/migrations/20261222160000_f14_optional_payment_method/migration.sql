-- F14: the payment method is optional; null = not recorded. The CHECK "SalaryPaymentBatch_method_known" stays as it
-- is: NULL passes it, and any other value must still be GPAY, BANK_TRANSFER or CASH. No existing row changes.

-- AlterTable
ALTER TABLE "SalaryPaymentBatch" ALTER COLUMN "method" DROP NOT NULL;
