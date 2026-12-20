-- P7 最终业务验收修复（仅本地 dev/test）
-- 1) 同一 PayPal Invoice URL 不得关联到多笔订单；
-- 2) 退款状态补充 PROCESSING，区分申请、处理中与实际完成；
-- 3) 交易号纠错通过 API 审计完成，不在此迁移中改写历史数据。

-- 唯一约束：invoiceUrl 已在 DTO 层 trim；重复 URL 由数据库兜底阻止。
CREATE UNIQUE INDEX "Payment_invoiceUrl_key" ON "Payment"("invoiceUrl");

-- PostgreSQL 枚举追加值。既有 REQUESTED / COMPLETED 数据保持原义。
ALTER TYPE "RefundStatus" ADD VALUE IF NOT EXISTS 'PROCESSING';

-- 回滚说明（仅在本地 dev/test 且确认无数据需要保留时手工执行）：
-- DROP INDEX "Payment_invoiceUrl_key";
-- 注意：PostgreSQL 枚举值无法直接删除；回滚需重建枚举列，本地可通过恢复备份完成。
