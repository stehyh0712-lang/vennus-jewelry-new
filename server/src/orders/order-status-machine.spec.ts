import { ALLOWED_TRANSITIONS, assertTransition, canTransition, nextStatuses } from './order-status-machine'

describe('P6.2 fulfillment state machine', () => {
  it('allows forward transitions only', () => {
    expect(canTransition('UNFULFILLED', 'PACKED')).toBe(true)
    expect(canTransition('UNFULFILLED', 'SHIPPED')).toBe(true)
    expect(canTransition('UNFULFILLED', 'CANCELLED')).toBe(true)
    expect(canTransition('PACKED', 'SHIPPED')).toBe(true)
    expect(canTransition('PACKED', 'CANCELLED')).toBe(true)
    expect(canTransition('SHIPPED', 'DELIVERED')).toBe(true)
  })

  it('treats same status as an idempotent no-op', () => {
    for (const status of Object.keys(ALLOWED_TRANSITIONS) as Array<keyof typeof ALLOWED_TRANSITIONS>) {
      expect(canTransition(status, status)).toBe(true)
    }
  })

  it('forbids illegal rollback and cancelled/delivered revival', () => {
    expect(canTransition('SHIPPED', 'UNFULFILLED')).toBe(false)
    expect(canTransition('SHIPPED', 'PACKED')).toBe(false)
    expect(canTransition('DELIVERED', 'SHIPPED')).toBe(false)
    expect(canTransition('CANCELLED', 'UNFULFILLED')).toBe(false)
    expect(canTransition('CANCELLED', 'PACKED')).toBe(false)
    expect(() => assertTransition('CANCELLED', 'UNFULFILLED')).toThrow(
      'Illegal fulfillment transition: CANCELLED -> UNFULFILLED',
    )
  })

  it('exposes only valid next statuses to the admin console', () => {
    expect(nextStatuses('UNFULFILLED')).toEqual(['PACKED', 'SHIPPED', 'CANCELLED'])
    expect(nextStatuses('DELIVERED')).toEqual([])
    expect(nextStatuses('CANCELLED')).toEqual([])
  })
})
