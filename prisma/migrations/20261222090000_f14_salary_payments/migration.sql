-- F14: salary payments. Additive only: one nullable Settings column, two new tables, and three CHECK
-- constraints that Prisma cannot express (they exist only here). No existing row changes.

-- AlterTable
ALTER TABLE "Settings" ADD COLUMN     "paymentsTrackedFromWeekStart" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SalaryPaymentBatch" (
    "id" TEXT NOT NULL,
    "paymentDate" TIMESTAMP(3) NOT NULL,
    "method" TEXT NOT NULL,
    "payrollWeekStartDate" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalaryPaymentBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalaryPayment" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "transactionReference" TEXT,
    "paidTo" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,

    CONSTRAINT "SalaryPayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SalaryPayment_employeeId_idx" ON "SalaryPayment"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "SalaryPayment_batchId_employeeId_key" ON "SalaryPayment"("batchId", "employeeId");

-- AddForeignKey
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "SalaryPaymentBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CheckConstraints
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "SalaryPaymentBatch" ADD CONSTRAINT "SalaryPaymentBatch_method_known" CHECK ("method" IN ('GPAY', 'BANK_TRANSFER', 'CASH'));
ALTER TABLE "SalaryPayment" ADD CONSTRAINT "SalaryPayment_void_fields_together" CHECK (("voidedAt" IS NULL) = ("voidReason" IS NULL));
