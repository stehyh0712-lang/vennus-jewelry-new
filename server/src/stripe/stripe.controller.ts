import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common'
import type { RawBodyRequest } from '@nestjs/common'
import type { Request } from 'express'
import type Stripe from 'stripe'
import { PaymentStatus } from '@prisma/client'
import { Public } from '../auth/decorators/public.decorator'
import { Roles } from '../common/decorators/roles.decorator'
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe'
import { parseOrderEnvironment } from '../common/order-environment'
import { createCheckoutSchema, type CreateCheckoutDto } from './stripe.dto'
import { StripeService } from './stripe.service'

const intParam = (raw: string | undefined, fallback: number, max: number) => {
  const value = Number(raw ?? fallback)
  if (!Number.isInteger(value) || value < 0) throw new BadRequestException('Invalid pagination parameter')
  return Math.min(value, max)
}

@Controller()
export class StripeController {
  constructor(private readonly stripeService: StripeService) {}

  /** 消费者：创建 Checkout Session，只用下单 token，不接收任何金额。 */
  @Public()
  @Post('stripe/checkout')
  checkout(@Body(new ZodValidationPipe(createCheckoutSchema)) dto: CreateCheckoutDto) {
    return this.stripeService.createCheckoutSession(dto.token)
  }

  /** 消费者：确认页轮询 Stripe 付款状态。 */
  @Public()
  @Get('stripe/checkout/:token')
  publicStatus(@Param('token') token: string) {
    return this.stripeService.publicCheckout(token)
  }

  /**
   * Stripe Webhook：唯一自动确认入口。必须验签 + 幂等 + 金额币种校验。
   * 原始 body 由 main.ts 的 rawBody:true 提供。
   */
  @Public()
  @Post('stripe/webhook')
  webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature: string | undefined,
  ) {
    if (!signature) throw new BadRequestException('Missing Stripe signature')
    const raw = req.rawBody
    if (!raw) throw new BadRequestException('Missing raw request body')
    const event: Stripe.Event = this.stripeService.verifyEvent(raw, signature)
    return this.stripeService.handleEvent(event)
  }

  @Roles('ADMIN', 'STAFF')
  @Get('admin/stripe/payments')
  adminList(
    @Query('environment') environment = '',
    @Query('paymentStatus') paymentStatus = '',
    @Query('search') search = '',
    @Query('take') take = '20',
    @Query('skip') skip = '0',
  ) {
    const parsedStatus = paymentStatus
      ? Object.values(PaymentStatus).find((value) => value === paymentStatus)
      : undefined
    if (paymentStatus && !parsedStatus) throw new BadRequestException('Invalid payment status')
    return this.stripeService.adminList({
      environment: parseOrderEnvironment(environment, 'LIVE'),
      paymentStatus: parsedStatus,
      search,
      take: Math.max(intParam(take, 20, 100), 1),
      skip: intParam(skip, 0, 100_000),
    })
  }

  @Roles('ADMIN', 'STAFF')
  @Get('admin/stripe/finance')
  adminFinance() {
    return this.stripeService.adminFinance()
  }
}
