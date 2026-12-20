# Vennus Jewelry backend (P1 + P2 local database)

独立部署的电商 API，与前端仓库同目录但完全独立。运行 `npm install` / `npm run build` 都在本 `server/` 目录内进行，**不影响现有前端站点**。

P2 增加：本地 PostgreSQL 方案、管理员初始化命令、库存原子扣减、事务化下单和真实数据库集成测试。详见 [`docs/LOCAL_DATABASE.md`](docs/LOCAL_DATABASE.md)。

## 技术栈

NestJS 11 · TypeScript 5.9 · Prisma 6 · PostgreSQL · Zod 3 · Argon2id · JWT。均为稳定版本，未使用 RC / 实验版。

## 本地启动

```bash
cd server
npm install
cp .env.example .env          # 然后按需填写；JWT 密钥必须替换为强随机值
npm run prisma:generate       # 生成 Prisma Client
npm run start:dev
```

无数据库也能启动骨架：不填 `DATABASE_URL` 时服务正常监听，`/api/health` 会如实报告 `database.status = unavailable`。

本地数据库完整启动、建库、迁移、管理员初始化与停止步骤见 [`docs/LOCAL_DATABASE.md`](docs/LOCAL_DATABASE.md)。本机已安装 PostgreSQL 19，服务 `postgresql-x64-19` 正在运行；`server/.env` 已写入真实路径和占位密码，需用户自行填写本机 `postgres` 密码后再继续。脚本不会擅自安装任何软件。

## 环境变量

见 `.env.example`。要点：

- `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`：必须环境变量注入，禁止硬编码；生产强制至少 32 字符且两者不同。
- `DATABASE_URL`：本地 PostgreSQL 连接串，优先使用 `127.0.0.1`；未配置时服务降级运行。
- `PG_BIN_DIR` / `PGDATA` / `PGLOG` / `PGPORT`：仅用于本机 `pg_ctl` 启动与停止脚本。
- `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_ROLE`：本地管理员初始化命令使用。
- `RUN_DB_INTEGRATION_TESTS` / `DATABASE_URL_TEST`：真实数据库集成测试开关与测试库连接串。
- `CORS_ORIGINS`：逗号分隔白名单，默认仅 `http://localhost:5173`。
- 支付与 R2 变量均为预留占位，本阶段留空即可。

`.env` 已加入 `.gitignore`，任何密钥都不会入库。

## API 路由（统一前缀 `/api`）

### 已真实实现

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| GET | `/api/health` | 公开 | 服务状态、版本、数据库连接状态 |
| POST | `/api/auth/login` | 公开 | Argon2id 校验 + 签发 JWT（需数据库中存在管理员账号） |
| GET | `/api/products` | 公开 | 商品列表（数据库不可用时返回 503） |
| GET | `/api/products/:slug` | 公开 | 商品详情 |
| GET | `/api/categories` | 公开 | 分类列表 |
| POST | `/api/orders` | 公开 | 下单：服务端重算金额、原子检查并扣减库存，订单落库为 PENDING |
| GET | `/api/admin/orders` | JWT + STAFF/ADMIN | 订单列表 |
| GET | `/api/admin/products` | JWT + STAFF/ADMIN | 商品列表 |
| POST | `/api/admin/products` | JWT + ADMIN | 创建商品 |
| PATCH | `/api/admin/products/:id` | JWT + ADMIN | 更新商品 |
| GET | `/api/admin/inventory` | JWT + STAFF/ADMIN | 库存列表 |

### 仅预留（不模拟成功）

- `POST /api/payments/webhook`：返回 501，明确不处理支付状态。
- `PayPalProvider`：所有方法抛 `NotImplementedException`。
- 客户管理：`CustomersService.findByEmail` 供后续使用，暂无对外路由。

## 安全设计

- 密码仅以 Argon2id 存储（`AuthService.hashPassword` 为唯一写入路径）。
- JWT 密钥来自环境变量；全局 `JwtAuthGuard` + `RolesGuard`（RBAC）。
- Zod 校验所有输入，失败返回 400。
- 下单金额由服务端从 `ProductPrice` 重算，客户端价格字段被剥离。
- Prisma 参数化查询防 SQL 注入；订单号唯一约束、Webhook 事件幂等约束。
- CORS 白名单仅允许授权域名。

## 数据库

`prisma/schema.prisma` 定义 12 个模型：Category、Product、ProductImage、ProductPrice、Inventory、Customer、CustomerAddress、Order、OrderItem、AdminUser、Payment、PaymentWebhookEvent。金额均为整数最小货币单位；关系、索引、唯一约束与删除规则已配置。

初始迁移位于 `prisma/migrations/`，可直接用于空的新 PostgreSQL 库。`seed.ts` 仅幂等写入 4 个基础分类，**不创建默认管理员、不伪造商品/价格/图片**。管理员需通过 `npm run admin:create` 显式初始化。

## 测试与校验

```bash
npm run prisma:validate   # schema 校验（无需数据库）
npm run prisma:generate   # 生成 Client
npm run build             # tsc + nest build
npm test                  # 基础单元测试（无需数据库）
```

真实数据库集成测试默认跳过。安装本地 PostgreSQL、创建 `vennus_test` 库并执行迁移后，按 `docs/LOCAL_DATABASE.md` 配置 `RUN_DB_INTEGRATION_TESTS=1` 和 `DATABASE_URL_TEST`，再运行：

```bash
npm run test:integration
```

集成测试只接受本地且名称以 `_test` 结尾的数据库，会清空测试库业务表，禁止连接正式库。

## P3 管理后台

React 管理后台位于现有前端项目的 `/admin/*`，与消费者网站使用独立布局和深色视觉。本地运行前端时请在项目根目录 `.env` 设置：

```dotenv
VITE_API_BASE_URL=http://localhost:3000/api
```

安全模型：

- `POST /api/auth/login` 返回 access token（仅存前端内存），refresh token 只写入 HttpOnly Cookie。
- `POST /api/auth/refresh` / `logout` 要求 `x-admin-client` 请求头，防止跨站误用。
- `AdminSession` 表保存 refresh token 哈希；退出登录会撤销会话，access token 立即失效。
- 后台没有公开注册接口，密码只以 Argon2id 哈希存储。

P3 新增真实数据库集成测试：

```bash
npm run test:p3
```

覆盖登录、登录失败、未登录访问、退出失效、商品创建/编辑/上下架、搜索筛选、库存调整、订单查询、客户查询。
