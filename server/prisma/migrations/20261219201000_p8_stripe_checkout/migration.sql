-- P8：Stripe Checkout 自动收款。
-- 只新增可空列，不改写 P7 人工收款数据；两列唯一索引阻止同一 Checkout Session / PaymentIntent 复用。
-- 回滚：DROP INDEX 后 DROP COLUMN；不影响订单、库存、客户与 P7 字段。

ALTER TABLE "Payment"
  ADD COLUMN "stripeSessionId" TEXT,
  ADD COLUMN "stripePaymentIntentId" TEXT,
  ADD COLUMN "stripeCheckoutUrl" TEXT,
  ADD COLUMN "stripeMode" VARCHAR(8),
  ADD COLUMN "stripeEventId" TEXT;

CREATE UNIQUE INDEX "Payment_stripeSessionId_key" ON "Payment"("stripeSessionId");
CREATE UNIQUE INDEX "Payment_stripePaymentIntentId_key" ON "Payment"("stripePaymentIntentId");

ALTER TABLE "PaymentWebhookEvent" ADD COLUMN "error" TEXT;
