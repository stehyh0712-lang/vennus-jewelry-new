-- P6: checkout details, order confirmation token and immutable shipping snapshot

ALTER TABLE "Order" ADD COLUMN     "confirmationToken" TEXT;
ALTER TABLE "Order" ADD COLUMN     "shippingEmail" TEXT;
ALTER TABLE "Order" ADD COLUMN     "shippingPhone" TEXT;
ALTER TABLE "Order" ADD COLUMN     "shippingFirstName" TEXT;
ALTER TABLE "Order" ADD COLUMN     "shippingLastName" TEXT;
ALTER TABLE "Order" ADD COLUMN     "shippingAddressLine1" TEXT;
ALTER TABLE "Order" ADD COLUMN     "shippingAddressLine2" TEXT;
ALTER TABLE "Order" ADD COLUMN     "shippingCity" TEXT;
ALTER TABLE "Order" ADD COLUMN     "shippingProvince" TEXT;
ALTER TABLE "Order" ADD COLUMN     "shippingPostalCode" TEXT;
ALTER TABLE "Order" ADD COLUMN     "shippingCountryCode" VARCHAR(2);

CREATE UNIQUE INDEX "Order_confirmationToken_key" ON "Order"("confirmationToken");
