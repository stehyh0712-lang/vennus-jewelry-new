-- P7: PayPal Personal Invoice 人工收款管理
-- 只扩展现有 Payment 模型，不新建重复支付表；不接入任何 PayPal API/Webhook。
-- 本迁移仅用于本地 dev/test 数据库，生产库不在本阶段操作范围内。

-- ---------------------------------------------------------------------------
-- 1. 订单支付期限（用于人工释放超时未付款订单库存）
-- ---------------------------------------------------------------------------
ALTER TABLE "Order" ADD COLUMN "paymentDueAt" TIMESTAMP(3);
CREATE INDEX "Order_paymentDueAt_idx" ON "Order"("paymentDueAt");

-- ---------------------------------------------------------------------------
-- 2. 支付状态枚举
-- ---------------------------------------------------------------------------
CREATE TYPE "InvoiceStatus" AS ENUM ('NONE', 'CREATED', 'SENT', 'PAID', 'CANCELLED');
CREATE TYPE "PaymentVerificationStatus" AS ENUM ('UNVERIFIED', 'VERIFIED', 'MISMATCH');
CREATE TYPE "RefundStatus" AS ENUM ('NONE', 'REQUESTED', 'COMPLETED', 'FAILED');

-- ---------------------------------------------------------------------------
-- 3. 复用并扩展 Payment 表
-- ---------------------------------------------------------------------------
ALTER TABLE "Payment" RENAME COLUMN "amount" TO "expectedAmount";
ALTER TABLE "Payment" RENAME COLUMN "status" TO "paymentStatus";

DROP INDEX IF EXISTS "Payment_status_idx";
CREATE INDEX "Payment_paymentStatus_idx" ON "Payment"("paymentStatus");

ALTER TABLE "Payment"
  ADD COLUMN "invoiceNumber" TEXT,
  ADD COLUMN "invoiceUrl" TEXT,
  ADD COLUMN "invoiceCurrency" VARCHAR(3),
  ADD COLUMN "exchangeRate" TEXT,
  ADD COLUMN "convertedAmount" INTEGER,
  ADD COLUMN "receivedAmount" INTEGER,
  ADD COLUMN "invoiceStatus" "InvoiceStatus" NOT NULL DEFAULT 'NONE',
  ADD COLUMN "verificationStatus" "PaymentVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN "paypalTransactionId" TEXT,
  ADD COLUMN "invoiceCreatedAt" TIMESTAMP(3),
  ADD COLUMN "invoiceSentAt" TIMESTAMP(3),
  ADD COLUMN "paidAt" TIMESTAMP(3),
  ADD COLUMN "verifiedByAdminId" TEXT,
  ADD COLUMN "verifiedBy" TEXT,
  ADD COLUMN "verifiedAt" TIMESTAMP(3),
  ADD COLUMN "refundStatus" "RefundStatus" NOT NULL DEFAULT 'NONE',
  ADD COLUMN "refundedAmount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "refundTransactionId" TEXT,
  ADD COLUMN "refundedAt" TIMESTAMP(3),
  ADD COLUMN "internalNote" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- 历史行（当前为空）也要有合法账单币种；不得伪造 Invoice / Transaction / paidAt。
UPDATE "Payment" SET "invoiceCurrency" = "currency" WHERE "invoiceCurrency" IS NULL;
ALTER TABLE "Payment" ALTER COLUMN "invoiceCurrency" SET NOT NULL;
ALTER TABLE "Payment" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "Payment" ALTER COLUMN "provider" SET DEFAULT 'PAYPAL_PERSONAL_INVOICE';

CREATE UNIQUE INDEX "Payment_provider_invoiceNumber_key" ON "Payment"("provider", "invoiceNumber");
CREATE UNIQUE INDEX "Payment_provider_paypalTransactionId_key" ON "Payment"("provider", "paypalTransactionId");
CREATE INDEX "Payment_invoiceStatus_idx" ON "Payment"("invoiceStatus");
CREATE INDEX "Payment_verificationStatus_idx" ON "Payment"("verificationStatus");
CREATE INDEX "Payment_currency_idx" ON "Payment"("currency");
CREATE INDEX "Payment_createdAt_idx" ON "Payment"("createdAt");

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_verifiedByAdminId_fkey"
  FOREIGN KEY ("verifiedByAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 4. 支付操作事件（只追加，用于支付历史与操作日志）
-- ---------------------------------------------------------------------------
CREATE TABLE "PaymentEvent" (
  "id" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "adminId" TEXT,
  "adminEmail" TEXT,
  "action" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PaymentEvent_paymentId_createdAt_idx" ON "PaymentEvent"("paymentId", "createdAt");
CREATE INDEX "PaymentEvent_action_createdAt_idx" ON "PaymentEvent"("action", "createdAt");
ALTER TABLE "PaymentEvent" ADD CONSTRAINT "PaymentEvent_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentEvent" ADD CONSTRAINT "PaymentEvent_adminId_fkey"
  FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 回滚说明（仅在本地 dev/test 且确认无数据需要保留时手工执行）
-- DROP TABLE "PaymentEvent";
-- DROP INDEX "Payment_createdAt_idx"; DROP INDEX "Payment_currency_idx";
-- DROP INDEX "Payment_verificationStatus_idx"; DROP INDEX "Payment_invoiceStatus_idx";
-- DROP INDEX "Payment_provider_invoiceNumber_key"; DROP INDEX "Payment_provider_paypalTransactionId_key";
-- ALTER TABLE "Payment" DROP CONSTRAINT "Payment_verifiedByAdminId_fkey";
-- ALTER TABLE "Payment" DROP COLUMN "invoiceNumber", DROP COLUMN "invoiceUrl", DROP COLUMN "invoiceCurrency",
--   DROP COLUMN "exchangeRate", DROP COLUMN "convertedAmount", DROP COLUMN "receivedAmount",
--   DROP COLUMN "invoiceStatus", DROP COLUMN "verificationStatus", DROP COLUMN "paypalTransactionId",
--   DROP COLUMN "invoiceCreatedAt", DROP COLUMN "invoiceSentAt", DROP COLUMN "paidAt",
--   DROP COLUMN "verifiedByAdminId", DROP COLUMN "verifiedBy", DROP COLUMN "verifiedAt",
--   DROP COLUMN "refundStatus", DROP COLUMN "refundedAmount", DROP COLUMN "refundTransactionId",
--   DROP COLUMN "refundedAt", DROP COLUMN "internalNote", DROP COLUMN "updatedAt";
-- ALTER TABLE "Payment" RENAME COLUMN "expectedAmount" TO "amount";
-- ALTER TABLE "Payment" RENAME COLUMN "paymentStatus" TO "status";
-- DROP INDEX "Payment_paymentStatus_idx"; CREATE INDEX "Payment_status_idx" ON "Payment"("status");
-- DROP INDEX "Order_paymentDueAt_idx"; ALTER TABLE "Order" DROP COLUMN "paymentDueAt";
-- DROP TYPE "InvoiceStatus"; DROP TYPE "PaymentVerificationStatus"; DROP TYPE "RefundStatus";
-- ---------------------------------------------------------------------------
