import { HealthService } from './health.service'

const originalDatabaseUrl = process.env.DATABASE_URL

describe('HealthService (unit)', () => {
  beforeEach(() => {
    delete process.env.DATABASE_URL
  })

  afterAll(() => {
    if (originalDatabaseUrl) process.env.DATABASE_URL = originalDatabaseUrl
    else delete process.env.DATABASE_URL
  })

  it('reports degraded when database is unavailable', async () => {
    const prisma = {
      ping: jest.fn().mockResolvedValue(false),
    } as never
    const service = new HealthService(prisma)
    const result = await service.check()

    expect(result.status).toBe('degraded')
    expect(result.database.connected).toBe(false)
    expect(result.database.status).toBe('unavailable')
    expect(result.version).toBe('0.1.0')
  })

  it('reports ok when database ping succeeds', async () => {
    const prisma = {
      ping: jest.fn().mockResolvedValue(true),
    } as never
    const service = new HealthService(prisma)
    const result = await service.check()

    expect(result.status).toBe('ok')
    expect(result.database.connected).toBe(true)
    expect(result.database.status).toBe('up')
  })
})
