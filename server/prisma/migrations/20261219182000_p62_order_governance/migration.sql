-- P6.2: order environment isolation, stock ledger, idempotent cancellation and status events.
-- No existing order, customer, order item, inventory row or audit row is deleted.

CREATE TYPE "OrderEnvironment" AS ENUM ('TEST', 'LIVE');
CREATE TYPE "StockMovementType" AS ENUM ('ORDER_DEDUCT', 'ORDER_RESTORE', 'MANUAL_ADJUSTMENT');

ALTER TABLE "Order" ADD COLUMN     "environment" "OrderEnvironment" NOT NULL DEFAULT 'LIVE';
ALTER TABLE "Order" ADD COLUMN     "inventoryRestoredAt" TIMESTAMP(3);

-- The two orders created during P6 browser verification are test data.
-- Mark them explicitly; never identify test orders by email domain alone.
UPDATE "Order" SET "environment" = 'TEST'
WHERE "orderNumber" IN ('VN-MXU8FPZA-DDDEE990', 'VN-MXU8FQB1-07AC06F4');

CREATE TABLE "StockMovement" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "skuSnapshot" TEXT,
    "orderId" TEXT,
    "orderNumber" TEXT,
    "previousQuantity" INTEGER NOT NULL,
    "delta" INTEGER NOT NULL,
    "newQuantity" INTEGER NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "reason" TEXT,
    "operatorAdminId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OrderStatusEvent" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "fromStatus" "FulfillmentStatus" NOT NULL,
    "toStatus" "FulfillmentStatus" NOT NULL,
    "operatorAdminId" TEXT,
    "operatorEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderStatusEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Order_environment_createdAt_idx" ON "Order"("environment", "createdAt");
CREATE INDEX "StockMovement_productId_createdAt_idx" ON "StockMovement"("productId", "createdAt");
CREATE INDEX "StockMovement_orderId_idx" ON "StockMovement"("orderId");
CREATE INDEX "StockMovement_type_createdAt_idx" ON "StockMovement"("type", "createdAt");
CREATE INDEX "OrderStatusEvent_orderId_createdAt_idx" ON "OrderStatusEvent"("orderId", "createdAt");
CREATE INDEX "OrderStatusEvent_createdAt_idx" ON "OrderStatusEvent"("createdAt");

ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_operatorAdminId_fkey" FOREIGN KEY ("operatorAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OrderStatusEvent" ADD CONSTRAINT "OrderStatusEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OrderStatusEvent" ADD CONSTRAINT "OrderStatusEvent_operatorAdminId_fkey" FOREIGN KEY ("operatorAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;
