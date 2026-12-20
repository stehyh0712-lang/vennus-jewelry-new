import { ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { AdminProductsController } from '../products/admin-products.controller'
import { assertLocalUploadsAllowed } from './upload-policy'

const fakeFile = {
  originalname: 'test.webp',
  mimetype: 'image/webp',
  size: 12,
  buffer: Buffer.from('fake-webp-bytes'),
}

function makeController(isConnected = false) {
  return new AdminProductsController(
    { isConnected, product: { findUnique: jest.fn().mockResolvedValue(null) } } as never,
    { record: jest.fn().mockResolvedValue(undefined) } as never,
  )
}

describe('P13.5-A local upload policy', () => {
  const originalNodeEnv = process.env.NODE_ENV
  const originalSwitch = process.env.LOCAL_UPLOADS_ENABLED

  beforeEach(() => {
    delete process.env.LOCAL_UPLOADS_ENABLED
    process.env.NODE_ENV = 'development'
  })

  afterAll(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalNodeEnv
    if (originalSwitch === undefined) delete process.env.LOCAL_UPLOADS_ENABLED
    else process.env.LOCAL_UPLOADS_ENABLED = originalSwitch
  })

  it('keeps development uploads available by default', () => {
    expect(() => assertLocalUploadsAllowed()).not.toThrow()
  })

  it('allows explicit development opt-out', () => {
    process.env.LOCAL_UPLOADS_ENABLED = 'false'
    expect(() => assertLocalUploadsAllowed()).toThrow(ForbiddenException)
  })

  it('rejects production uploads by default even when database is not connected', async () => {
    process.env.NODE_ENV = 'production'
    const controller = makeController(false)
    await expect(controller.uploadImage('product-1', fakeFile)).rejects.toThrow(
      ServiceUnavailableException,
    )
  })

  it('still rejects production uploads when the switch is mistakenly enabled', async () => {
    process.env.NODE_ENV = 'production'
    process.env.LOCAL_UPLOADS_ENABLED = 'true'
    const controller = makeController(true)
    await expect(controller.uploadImage('product-1', fakeFile)).rejects.toThrow(
      ServiceUnavailableException,
    )
  })

  it('lets development requests reach the existing controller flow', async () => {
    const controller = makeController(true)
    // 守卫放行后进入原有业务逻辑：这里用 stub 的 findUnique 返回 null 验证流程未被拦截。
    await expect(controller.uploadImage('product-1', fakeFile)).rejects.toThrow(NotFoundException)
  })
})
