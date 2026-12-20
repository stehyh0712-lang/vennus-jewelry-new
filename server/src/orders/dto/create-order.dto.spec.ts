import { createOrderSchema } from './create-order.dto'

describe('createOrderSchema (unit)', () => {
  const valid = {
    currency: 'USD',
    email: 'buyer@example.com',
    items: [{ productId: 'prod_1', quantity: 2 }],
    shippingFee: 0,
  }

  it('accepts a valid order request', () => {
    expect(createOrderSchema.safeParse(valid).success).toBe(true)
  })

  it('rejects client-provided price fields (unknown keys stripped, price never trusted)', () => {
    const withPrice = { ...valid, totalAmount: 1, price: 1, shippingFee: 99_999 }
    const parsed = createOrderSchema.parse(withPrice)
    expect(parsed).not.toHaveProperty('totalAmount')
    expect(parsed).not.toHaveProperty('price')
    expect(parsed).not.toHaveProperty('shippingFee')
  })

  it('rejects invalid currency and non-positive quantity', () => {
    expect(createOrderSchema.safeParse({ ...valid, currency: 'usd' }).success).toBe(false)
    expect(
      createOrderSchema.safeParse({
        ...valid,
        items: [{ productId: 'p', quantity: 0 }],
      }).success,
    ).toBe(false)
  })

  it('rejects duplicate product ids to keep inventory deduction unambiguous', () => {
    expect(
      createOrderSchema.safeParse({
        ...valid,
        items: [
          { productId: 'prod_1', quantity: 1 },
          { productId: 'prod_1', quantity: 2 },
        ],
      }).success,
    ).toBe(false)
  })
})
