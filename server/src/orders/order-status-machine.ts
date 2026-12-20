import { BadRequestException } from '@nestjs/common'
import { FulfillmentStatus } from '@prisma/client'

/**
 * P6.2 履约状态机。
 * 只允许向前流转；同一状态视为幂等空操作；DELIVERED 与 CANCELLED 为终态。
 *
 *   UNFULFILLED ──► PACKED ──► SHIPPED ──► DELIVERED
 *        │             │
 *        └─────────────┴──────► CANCELLED
 */
export const ALLOWED_TRANSITIONS: Record<FulfillmentStatus, readonly FulfillmentStatus[]> = {
  UNFULFILLED: ['PACKED', 'SHIPPED', 'CANCELLED'],
  PACKED: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
}

export function canTransition(from: FulfillmentStatus, to: FulfillmentStatus): boolean {
  if (from === to) return true
  return ALLOWED_TRANSITIONS[from].includes(to)
}

export function assertTransition(from: FulfillmentStatus, to: FulfillmentStatus): void {
  if (!canTransition(from, to)) {
    throw new BadRequestException(`Illegal fulfillment transition: ${from} -> ${to}`)
  }
}

export function nextStatuses(from: FulfillmentStatus): FulfillmentStatus[] {
  return [...ALLOWED_TRANSITIONS[from]]
}
