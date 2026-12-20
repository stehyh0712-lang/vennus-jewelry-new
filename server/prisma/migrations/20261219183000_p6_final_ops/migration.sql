-- P6 最终运营能力迁移：商品规格字段、订单折扣/税费/备注、客户备注、
-- 管理员操作审计日志、登录失败记录。
--
-- 执行：npx prisma migrate deploy（仅本地 vennus_dev / vennus_test）
-- 回滚：本迁移只做 ADD COLUMN / CREATE TABLE，均为可空或带默认值，不修改也不删除历史数据。
--       如需回退，可在备份数据库上执行文末 ROLLBACK 段；切勿在生产库执行。
--
-- 数据安全：不 UPDATE 任何既有业务数据，不删除订单/客户/库存/审计记录；
--           新增字段默认 NULL 或 0，绝不编造材质、尺寸、颜色、折扣、税费等真实资料。

-- 商品结构化规格（历史 78 件商品保持 NULL，等待逐件录入真实资料）
ALTER TABLE "Product" ADD COLUMN     "material" TEXT;
ALTER TABLE "Product" ADD COLUMN     "size" TEXT;
ALTER TABLE "Product" ADD COLUMN     "color" TEXT;

-- 订单金额拆分与内部备注（默认 0，不伪造折扣或税费）
ALTER TABLE "Order" ADD COLUMN     "discountAmount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN     "taxAmount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN     "notes" TEXT;

-- 客户内部备注
ALTER TABLE "Customer" ADD COLUMN     "notes" TEXT;

-- 管理员操作审计日志（只追加，不修改历史）
CREATE TABLE "AdminAuditLog" (
    "id" TEXT NOT NULL,
    "adminId" TEXT,
    "adminEmail" TEXT,
    "action" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT,
    "summary" TEXT NOT NULL,
    "metadata" JSONB,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

-- 登录失败记录
CREATE TABLE "LoginAttempt" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "succeeded" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoginAttempt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AdminAuditLog_createdAt_idx" ON "AdminAuditLog"("createdAt");
CREATE INDEX "AdminAuditLog_adminId_createdAt_idx" ON "AdminAuditLog"("adminId", "createdAt");
CREATE INDEX "AdminAuditLog_action_createdAt_idx" ON "AdminAuditLog"("action", "createdAt");
CREATE INDEX "AdminAuditLog_resourceType_resourceId_idx" ON "AdminAuditLog"("resourceType", "resourceId");
CREATE INDEX "LoginAttempt_ip_createdAt_idx" ON "LoginAttempt"("ip", "createdAt");
CREATE INDEX "LoginAttempt_email_createdAt_idx" ON "LoginAttempt"("email", "createdAt");

ALTER TABLE "AdminAuditLog" ADD CONSTRAINT "AdminAuditLog_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ===========================================================================
-- ROLLBACK（仅在明确需要撤销本迁移且已有备份时手动执行）
-- DROP TABLE "LoginAttempt";
-- DROP TABLE "AdminAuditLog";
-- ALTER TABLE "Customer" DROP COLUMN "notes";
-- ALTER TABLE "Order" DROP COLUMN "notes", DROP COLUMN "taxAmount", DROP COLUMN "discountAmount";
-- ALTER TABLE "Product" DROP COLUMN "color", DROP COLUMN "size", DROP COLUMN "material";
-- 警告：回滚会丢失本迁移之后写入的备注/审计记录，执行前请先备份。
