import { z } from 'zod'
import { isInvoiceNumber, isPaypalInvoiceUrl, isPaypalTransactionId } from './payment-status'

const currency = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, 'currency must be a 3-letter code')
  .transform((value) => value.toUpperCase())

const positiveMinorUnits = z.coerce.number().int().positive().max(2_147_483_647)

const isoDateTime = z.string().refine(
  (value) => /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && !Number.isNaN(Date.parse(value)),
  'must be an ISO date-time with timezone',
)

/** 管理员把真实 PayPal Invoice 关联到订单；金额一律为整数最小货币单位。 */
export const attachInvoiceSchema = z
  .object({
    invoiceNumber: z.string().trim().refine(isInvoiceNumber, 'invalid PayPal invoice number'),
    invoiceUrl: z.string().trim().refine(isPaypalInvoiceUrl, 'invoiceUrl must be an https PayPal invoice link'),
    invoiceCurrency: currency,
    exchangeRate: z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,8})?$/, 'exchangeRate must be a positive decimal string')
      .optional()
      .nullable(),
    convertedAmount: positiveMinorUnits.optional().nullable(),
    internalNote: z.string().trim().max(2000).optional().nullable(),
  })
  .strict()
export type AttachInvoiceDto = z.infer<typeof attachInvoiceSchema>

export const updateInvoiceSchema = z
  .object({
    invoiceStatus: z.enum(['CREATED', 'SENT', 'CANCELLED']),
    internalNote: z.string().trim().max(2000).optional().nullable(),
  })
  .strict()
export type UpdateInvoiceDto = z.infer<typeof updateInvoiceSchema>

/** 到账核对：管理员必须确认已在 PayPal 后台看到真实交易。 */
export const verifyPaymentSchema = z
  .object({
    paypalTransactionId: z.string().trim().refine(isPaypalTransactionId, 'invalid PayPal transaction id'),
    receivedAmount: positiveMinorUnits,
    receivedCurrency: currency,
    paidAt: isoDateTime,
    verifiedInPayPal: z.literal(true, {
      errorMap: () => ({ message: 'you must verify the transaction in PayPal before confirming' }),
    }),
    internalNote: z.string().trim().max(2000).optional().nullable(),
  })
  .strict()
export type VerifyPaymentDto = z.infer<typeof verifyPaymentSchema>

export const markMismatchSchema = z
  .object({
    reason: z.string().trim().min(5).max(1000),
  })
  .strict()
export type MarkMismatchDto = z.infer<typeof markMismatchSchema>

export const recordRefundSchema = z
  .object({
    refundStatus: z.enum(['REQUESTED', 'PROCESSING', 'COMPLETED', 'FAILED']),
    refundedAmount: positiveMinorUnits.optional().nullable(),
    refundTransactionId: z.string().trim().min(8).max(100).optional().nullable(),
    refundedAt: isoDateTime.optional().nullable(),
    verifiedInPayPal: z.literal(true).optional(),
    internalNote: z.string().trim().max(2000).optional().nullable(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.refundStatus !== 'COMPLETED') return
    if (!value.refundedAmount) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['refundedAmount'], message: 'required for completed refund' })
    }
    if (!value.refundTransactionId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['refundTransactionId'], message: 'required for completed refund' })
    }
    if (!value.refundedAt) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['refundedAt'], message: 'required for completed refund' })
    }
    if (value.verifiedInPayPal !== true) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['verifiedInPayPal'], message: 'must verify refund in PayPal' })
    }
  })
export type RecordRefundDto = z.infer<typeof recordRefundSchema>

/** 管理员发现交易号录入错误时的纠错入口；必须说明原因且不得复用已关联交易号。 */
export const correctTransactionIdSchema = z
  .object({
    paypalTransactionId: z.string().trim().refine(isPaypalTransactionId, 'invalid PayPal transaction id'),
    reason: z.string().trim().min(5).max(1000),
    verifiedInPayPal: z.literal(true, {
      errorMap: () => ({ message: 'you must re-check the corrected transaction in PayPal' }),
    }),
  })
  .strict()
export type CorrectTransactionIdDto = z.infer<typeof correctTransactionIdSchema>

export const updatePaymentNoteSchema = z
  .object({
    internalNote: z.string().trim().max(2000).nullable(),
  })
  .strict()
export type UpdatePaymentNoteDto = z.infer<typeof updatePaymentNoteSchema>

export const lookupOrderSchema = z
  .object({
    orderNumber: z.string().trim().min(6).max(64),
    email: z.string().trim().email().max(200),
  })
  .strict()
export type LookupOrderDto = z.infer<typeof lookupOrderSchema>
