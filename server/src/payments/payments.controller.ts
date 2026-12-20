import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotImplementedException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common'
import {
  InvoiceStatus,
  PaymentStatus,
  PaymentVerificationStatus,
} from '@prisma/client'
import { Public } from '../auth/decorators/public.decorator'
import { CurrentAdmin, type AdminPayload } from '../auth/decorators/current-admin.decorator'
import { parseOrderEnvironment } from '../common/order-environment'
import { Roles } from '../common/decorators/roles.decorator'
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe'
import {
  attachInvoiceSchema,
  correctTransactionIdSchema,
  markMismatchSchema,
  recordRefundSchema,
  updateInvoiceSchema,
  updatePaymentNoteSchema,
  verifyPaymentSchema,
  type AttachInvoiceDto,
  type CorrectTransactionIdDto,
  type MarkMismatchDto,
  type RecordRefundDto,
  type UpdateInvoiceDto,
  type UpdatePaymentNoteDto,
  type VerifyPaymentDto,
} from './payment.dto'
import { PaymentsService } from './payments.service'

function parseEnum<T extends string>(values: readonly T[], raw: string | undefined, label: string): T | undefined {
  if (!raw) return undefined
  const value = values.find((item) => item === raw)
  if (!value) throw new BadRequestException(`Invalid ${label}`)
  return value
}

const intParam = (raw: string | undefined, fallback: number, max: number) => {
  const value = Number(raw ?? fallback)
  if (!Number.isInteger(value) || value < 0) throw new BadRequestException('Invalid pagination parameter')
  return Math.min(value, max)
}

@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** P7 的 PayPal 人工通道不接入 Webhook；P8 自动收款走 /stripe/webhook。 */
  @Public()
  @Post('payments/webhook')
  webhook() {
    throw new NotImplementedException('PayPal webhook is disabled; Stripe webhook is the only automated path')
  }

  @Roles('ADMIN', 'STAFF')
  @Get('admin/payments/pending')
  pendingOrders(
    @Query('environment') environment = '',
    @Query('take') take = '20',
    @Query('skip') skip = '0',
  ) {
    return this.payments.listPendingOrders({
      environment: parseOrderEnvironment(environment, 'LIVE'),
      take: Math.max(intParam(take, 20, 100), 1),
      skip: intParam(skip, 0, 100_000),
    })
  }

  @Roles('ADMIN', 'STAFF')
  @Get('admin/payments/finance')
  finance() {
    return this.payments.financeSummary()
  }

  @Roles('ADMIN', 'STAFF')
  @Get('admin/payments')
  list(
    @Query('environment') environment = '',
    @Query('paymentStatus') paymentStatus = '',
    @Query('invoiceStatus') invoiceStatus = '',
    @Query('verificationStatus') verificationStatus = '',
    @Query('search') search = '',
    @Query('take') take = '20',
    @Query('skip') skip = '0',
  ) {
    return this.payments.listPayments({
      environment: parseOrderEnvironment(environment, 'LIVE'),
      paymentStatus: parseEnum(Object.values(PaymentStatus), paymentStatus, 'payment status'),
      invoiceStatus: parseEnum(Object.values(InvoiceStatus), invoiceStatus, 'invoice status'),
      verificationStatus: parseEnum(Object.values(PaymentVerificationStatus), verificationStatus, 'verification status'),
      search,
      take: Math.max(intParam(take, 20, 100), 1),
      skip: intParam(skip, 0, 100_000),
    })
  }

  @Roles('ADMIN')
  @Post('admin/payments/expire-unpaid')
  expireUnpaid(@CurrentAdmin() admin?: AdminPayload) {
    return this.payments.expireUnpaidOrders(admin)
  }

  @Roles('ADMIN', 'STAFF')
  @Get('admin/payments/order/:orderId')
  byOrder(@Param('orderId') orderId: string) {
    return this.payments.getByOrderId(orderId)
  }

  @Roles('ADMIN', 'STAFF')
  @Get('admin/payments/:id')
  getOne(@Param('id') id: string) {
    return this.payments.getById(id)
  }

  @Roles('ADMIN')
  @Post('admin/payments/order/:orderId/invoice')
  attachInvoice(
    @Param('orderId') orderId: string,
    @Body(new ZodValidationPipe(attachInvoiceSchema)) dto: AttachInvoiceDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    return this.payments.attachInvoice(orderId, dto, admin)
  }

  @Roles('ADMIN')
  @Patch('admin/payments/:id/invoice')
  updateInvoice(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateInvoiceSchema)) dto: UpdateInvoiceDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    return this.payments.updateInvoice(id, dto, admin)
  }

  @Roles('ADMIN')
  @Post('admin/payments/:id/confirm')
  confirm(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(verifyPaymentSchema)) dto: VerifyPaymentDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    return this.payments.verifyPayment(id, dto, admin)
  }

  @Roles('ADMIN')
  @Patch('admin/payments/:id/transaction-id')
  correctTransactionId(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(correctTransactionIdSchema)) dto: CorrectTransactionIdDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    return this.payments.correctTransactionId(id, dto, admin)
  }

  @Roles('ADMIN')
  @Patch('admin/payments/:id/mismatch')
  mismatch(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(markMismatchSchema)) dto: MarkMismatchDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    return this.payments.markMismatch(id, dto, admin)
  }

  @Roles('ADMIN')
  @Post('admin/payments/:id/refund')
  refund(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(recordRefundSchema)) dto: RecordRefundDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    return this.payments.recordRefund(id, dto, admin)
  }

  @Roles('ADMIN')
  @Patch('admin/payments/:id/note')
  note(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updatePaymentNoteSchema)) dto: UpdatePaymentNoteDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    return this.payments.updateNote(id, dto, admin)
  }
}
