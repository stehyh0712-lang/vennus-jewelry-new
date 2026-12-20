describe('P13.5-A environment validation', () => {
  const originalNodeEnv = process.env.NODE_ENV

  afterEach(() => {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = originalNodeEnv
    jest.resetModules()
  })

  it('normalizes configured CORS origins and defaults local uploads off', () => {
    process.env.NODE_ENV = 'development'
    jest.resetModules()
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { validateEnv } = require('./env') as typeof import('./env')
    const env = validateEnv({
      NODE_ENV: 'development',
      JWT_ACCESS_SECRET: 'dev-access-secret',
      JWT_REFRESH_SECRET: 'dev-refresh-secret',
      CORS_ORIGINS: ' HTTPS://Allowed.Example.COM/ , http://localhost:5173/ ',
    })
    expect(env.corsOrigins).toEqual(['https://allowed.example.com', 'http://localhost:5173'])
    expect(env.LOCAL_UPLOADS_ENABLED).toBe('false')
  })

  it('requires a real production hostname, not just localhost', () => {
    process.env.NODE_ENV = 'production'
    jest.resetModules()
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { validateEnv } = require('./env') as typeof import('./env')
    const base = {
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'x'.repeat(48),
      JWT_REFRESH_SECRET: 'y'.repeat(48),
      CORS_ORIGINS: 'http://127.0.0.1:5173',
    }
    expect(() => validateEnv(base)).toThrow(/RENDER_EXTERNAL_HOSTNAME/)
    expect(() =>
      validateEnv({ ...base, RENDER_EXTERNAL_HOSTNAME: 'svc.onrender.com' }),
    ).not.toThrow()
  })
})
