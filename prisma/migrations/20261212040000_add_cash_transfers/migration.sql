-- CreateTable
CREATE TABLE "CashTransfer" (
    "id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "fromMethod" "PaymentMethod" NOT NULL DEFAULT 'NEQUI',
    "fromNequiAccount" TEXT,
    "toMethod" "PaymentMethod" NOT NULL DEFAULT 'EFECTIVO',
    "toNequiAccount" TEXT,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashTransfer_date_idx" ON "CashTransfer"("date");

-- CreateIndex
CREATE INDEX "CashTransfer_fromMethod_date_idx" ON "CashTransfer"("fromMethod", "date");

-- CreateIndex
CREATE INDEX "CashTransfer_fromNequiAccount_date_idx" ON "CashTransfer"("fromNequiAccount", "date");
