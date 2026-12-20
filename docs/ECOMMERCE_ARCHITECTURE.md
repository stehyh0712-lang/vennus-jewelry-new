# Vennus Jewelry 独立电商后台架构方案（第一阶段：检查与设计）

> 状态：设计稿。本阶段不改动现有源码、不删除任何商品资料与图片、不接入真实支付、不含任何真实密钥。
> 日期：2026-12-19

---

## 一、现有项目检查结果

### 1.1 项目类型与技术栈

| 项 | 现状 |
|---|---|
| 类型 | 纯前端静态站点，无后端、无数据库、无服务端逻辑 |
| 框架 | React 19.3 + Vite 8.4 + React Router 7.18（BrowserRouter） |
| 依赖 | 仅 react / react-dom / react-router-dom；dev 依赖为 vite/eslint 及插件 |
| 构建 | `npm run build` → `dist/`，Vite base = `/vennus-jewelry-new/` |
| 部署 | GitHub Pages（Actions 工作流 `npm ci → lint → build → deploy`） |
| 网络请求 | 源码中**没有任何** `fetch` / axios / 外部 API 调用 |
| 环境变量 | 无 `.env` 文件，无密钥硬编码 |

### 1.2 商品数据（`src/data/products.js`，1735 行）

- 真实商品 **103 款**：Akoya 13 / Tahitian 45 / Australian White 23 / Freshwater 22。
- 其中 101 款带 `supplierCode`（供应商编码），字段与金山文档原始资料对应。
- 2 款示例商品（`freshwater-lumi-necklace`、`freshwater-lumi-bracelet`）价格为 `—`，属于演示款。
- 商品对象字段：

| 字段 | 示例 | 说明 |
|---|---|---|
| `slug` | `akoya-sterling-silver-necklace` | URL 标识，唯一 |
| `name` | `Akoya Pearl Necklace, Sterling Silver` | 英文名 |
| `category` | `akoya` | 4 大分类 slug |
| `productType` | `necklace` | 二级类型：necklace / bracelet / ring / earrings |
| `supplierCode` | `SJK8006` | 供应商 SKU |
| `image` / `gallery` | 导入的 WebP | 图片为本地静态资源 |
| `price` | `'$366'` | **字符串**，含 `$` 符号，需迁移为数值 + 货币 |
| `tag` | `Tahitian pearl` | 展示标签 |
| `description` / `details` | 文本 / 数组 | 描述与卖点 |

- 分类 `CATEGORIES`：slug / name / image / origin / tagline 五个字段，共 4 类。
- 图片资源：`src/assets/images/products_real/` 144 张 WebP + 顶层 48 张图片，共约 409 张纳入 Git。

### 1.3 购物车与本地存储

- `src/context/CartContext.jsx` + `cartStore.js` + `cartUtils.js` + `useCart.js`。
- 存储键：`localStorage['vennus-cart-v1']`，结构为数组 `[{ slug, name, image, price, qty }]`。
- 金额：`priceToNumber()` 用正则从 `'$366'` 提取数字；`formatPrice()` 用 `$${...}` 显示。
- **购物车是纯前端演示**：`CartDrawer.jsx` 明确写着 "Shopping bag is a demonstration — no checkout is processed."，结算按钮跳转到 `/contact` 做询价，没有下单、支付、库存扣减。
- Newsletter 与 Contact 表单均为前端演示，不提交到任何服务器。

### 1.4 路由（6 条）

`/`、`/shop`、`/shop/:slug`、`/our-story`、`/pearl-guide`、`/contact`，另有 `*` 404 页。SPA 深层路由靠 `public/404.html` 恢复。

### 1.5 结论

前端结构清晰、数据与 UI 已解耦（注释明确写着"接入 CMS / 后端时只需替换本文件的导出数据，组件无需改动"），适合做前后端分离改造。但**当前完全没有服务端**：价格由前端静态数据提供、购物车存在浏览器本地、无订单与客户概念、无鉴权。这些都必须在新后端中重新建立，且**价格一律不能信任客户端**。

---

## 二、总体架构：前后端分离

```
浏览器 / 手机
   │  静态资源（商品图、JS/CSS）
   ▼
GitHub Pages  ── 现有 React 前端（保持不变，仅替换数据来源）
   │  HTTPS / JSON（VITE_API_BASE_URL 指向后端）
   ▼
API 网关 / 后端服务（独立部署，Node.js + TypeScript）
   ├── 公开 API：商品列表 / 详情 / 分类（只读、可缓存）
   ├── 交易 API：购物车校验 / 下单 / 订单查询
   ├── 管理 API：商品 / 订单 / 库存 / 客户（JWT + 角色守卫）
   └── 支付适配层：PaymentProvider 接口 + PayPal 实现 + Webhook 验签
        │
        ├── PostgreSQL（商品 / 订单 / 客户 / 管理员 / 支付意图）
        ├── Cloudflare R2（商品图片，零出站流量费 + CDN）
        └── 邮件服务（订单确认，可选）
```

**部署边界**：GitHub Pages 只托管前端静态文件；后端是独立进程 + 独立数据库，二者通过 HTTPS 通信。前端仓库继续保有 `_redirects` 与 Pages 配置，不受影响。

**关键原则**：
1. 前端展示数据与后端 API 解耦，先让现有组件通过一层 `src/lib/api.js` 取数，组件本身不改。
2. 任何价格、库存、订单金额都由服务端从数据库计算，客户端传入的价格一律忽略。
3. 支付只做"接口预留 + 状态机"，不模拟付款成功。

---

## 三、数据库规划

金额统一用**最小货币单位的整数**（美分）存储，例如 `$366` → `36600`，配合 `currency='USD'`，避免浮点误差。时间统一 UTC 存储（`timestamptz`）。

### 3.1 商品域

| 表 | 关键字段 |
|---|---|
| `categories` | id, slug(unique), name, origin, tagline, image_url, sort_order |
| `product_types` | id, slug(unique), label（necklace / bracelet / ring / earrings） |
| `products` | id, slug(unique), name, description, details(jsonb), category_id(FK), product_type_id(FK), supplier_code(唯一，对应现有 supplierCode), status(draft/active/archived), created_at, updated_at |
| `product_prices` | id, product_id(FK), currency(ISO 4217), amount_minor(int), effective_from —— 支持多币种与历史价 |
| `product_images` | id, product_id(FK), url(R2), alt, sort_order —— 对应现有 gallery |
| `inventory` | product_id(PK/FK), on_hand(int), reserved(int), updated_at —— available = on_hand − reserved |

> 迁移映射：`price='$366'` → `product_prices(currency='USD', amount_minor=36600)`；`supplierCode` → `supplier_code`；`gallery` → `product_images`；`productType` → `product_types`。2 款 `—` 示例商品设为 `status=draft` 或不迁移。

### 3.2 订单域

| 表 | 关键字段 |
|---|---|
| `customers` | id, email(unique), first_name, last_name, phone, created_at |
| `addresses` | id, customer_id(FK), label, line1, line2, city, region, postal_code, country_code(ISO 3166), is_default |
| `orders` | id, order_number(unique, 如 `VN-20261219-0001`), customer_id(FK), currency, subtotal_minor, shipping_minor, tax_minor, total_minor, payment_status(pending/authorized/paid/failed/refunded), fulfillment_status(unfulfilled/packed/shipped/delivered/cancelled), placed_at(UTC), client_timezone(IANA) |
| `order_items` | id, order_id(FK), product_id(FK, nullable), sku_snapshot, name_snapshot, unit_price_minor, currency, qty, line_total_minor —— **快照字段防止商品改价后历史订单金额漂移** |
| `shipping_addresses`（订单快照） | order_id(FK), 结构化字段 + 原始格式化字符串 |

### 3.3 支付与管理域

| 表 | 关键字段 |
|---|---|
| `admins` | id, email(unique), password_hash(argon2id), role(admin/staff), is_active, created_at |
| `payment_intents` | id, order_id(FK), provider(`paypal`), provider_order_id, amount_minor, currency, status(created/approved/captured/failed), created_at |
| `webhook_events` | id, provider, event_id(unique), payload(jsonb), received_at —— **幂等去重**，防止重复处理支付回调 |

### 3.4 ER 关系（文字版）

- category 1 ── N product；product_type 1 ── N product
- product 1 ── N product_price / product_image；product 1 ── 1 inventory
- customer 1 ── N address / N order；order 1 ── N order_item
- order 1 ── N payment_intent；provider+event_id 唯一约束保证回调幂等

---

## 四、客户管理

- 客户由下单时创建或按 email 复用；后台可按姓名 / 邮箱 / 电话检索。
- 客户详情展示：基本资料、默认收货地址、地址簿、订单历史（复用 `orders` 按 customer_id 查询）、累计消费。
- 前期不做注册登录前台（避免增加转化摩擦），客户身份以 email + 订单号作为查询凭据；后续可接 OTP/账户体系。

---

## 五、管理员后台

- **登录**：email + 密码，argon2id 哈希校验；签发短期 JWT（access 15 分钟）+ refresh token（httpOnly / Secure / SameSite cookie）。
- **角色**：`admin`（全权限）、`staff`（订单与库存，不可改价/删商品）。
- **模块**：
  1. 商品管理：增删改查、上下架、多图上传至 R2、多币种价格维护。
  2. 订单管理：列表/筛选、详情、支付状态、发货状态、手动标记支付（仅记录，不伪造支付网关结果）。
  3. 库存管理：on_hand 调整、低库存预警、reserved 释放。
  4. 客户管理：查询与客户订单历史。
- 后台可以是同仓库的独立前端应用（`admin/`），构建后单独部署；复用 API，不混入面向公众的 GitHub Pages 站点。

---

## 六、支付接口预留层（关键）

**设计成适配器模式，本阶段只定义接口与状态机，不实现真实支付、不模拟付款成功。**

```
interface PaymentProvider {
  createOrder(order): Promise<{ providerOrderId, approveUrl }>
  capture(providerOrderId): Promise<{ captured, amountMinor, currency }>
  verifyWebhook(rawBody, headers): Promise<{ eventId, type, orderId, status }>
}
```

- 第一阶段仅提供 `PayPalProvider` 的**骨架**：方法抛出 `NotImplemented`，`PAYPAL_*` 环境变量缺失时服务启动即明确报错，不允许走通"付款成功"路径。
- 订单状态机：`pending → (webhook 验签通过) authorized → (capture 成功) paid → fulfilled`；任何失败进 `failed`，可重试。
- Webhook 必须验签（PayPal 证书/签名 + event_id 幂等），只有服务端确认后才把 `payment_status` 改为 `paid`。
- 后台"手动标记已付款"仅用于线下汇款对账，记录操作人与备注，与 PayPal 状态严格区分。

---

## 七、安全机制

| 项 | 方案 |
|---|---|
| 密码存储 | argon2id（或 bcrypt cost≥12），绝不明文 |
| 鉴权 | JWT access + refresh，httpOnly/Secure/SameSite；退出即失效 refresh |
| 权限 | RBAC 守卫，管理接口按角色放行 |
| 输入校验 | Zod schema 校验所有请求体/参数；服务端白名单字段 |
| 价格防篡改 | 下单接口只接收 `{ productId, qty }`，金额全部服务端重算 |
| SQL 注入 | Prisma 参数化查询 |
| Webhook 安全 | 验签 + event_id 唯一约束幂等 |
| 环境变量 | `.env*` 全量 gitignore；启动时用 Zod 校验必需变量，缺失即拒绝启动 |
| 传输 | 全站 HTTPS；CORS 白名单仅允许前端域名；管理接口速率限制 |
| 日志 | 不记录密码、token、完整卡号/支付凭证 |

仓库层面继续遵守：不提交 `.env`、密钥、API Token；`tokens.css` 是设计变量文件，不含密钥。

---

## 八、全球化设计（多币种 / 时区 / 地址）

- **多币种**：`product_prices` 按 currency 存价；订单锁定下单时币种与汇率快照；展示层按浏览器 locale 选币种，汇率可接免费汇率源定时更新并留痕。
- **时区**：数据库全 UTC；order 记录 `client_timezone`（IANA，如 `Asia/Shanghai`）；后台按管理员时区展示，账单按下单时区出单。
- **国际地址**：`country_code`(ISO 3166) + 结构化 line1/line2/city/region/postal_code + 一份格式化展示串；不同国家地址顺序由模板处理，不强加中国省市结构。
- **语言**：文案先保持英文；字段预留 `name_i18n` / `description_i18n`（jsonb），为后续多语留口。
- **支付地域**：PayPal 支持多币种收款，后续可按地区扩展本地支付方式，均通过同一 `PaymentProvider` 接口接入。

---

## 九、推荐技术栈

| 层 | 主推 | 备选 | 理由 |
|---|---|---|---|
| 前端 | 保持现有 React 19 + Vite 8 | 无需更换 | 已有站点，仅加 `src/lib/api.js` 取数层 |
| 后端 | Node.js 22 + TypeScript + **NestJS** | Fastify + 手写模块 | NestJS 模块化/守卫/管道适合商品+订单+后台多模块 |
| ORM | Prisma | Drizzle | 类型安全、迁移清晰、PostgreSQL 支持成熟 |
| 数据库 | PostgreSQL（Neon） | Supabase | Neon 免费层永久、按量计费、可 scale to zero |
| 对象存储 | Cloudflare R2 | Supabase Storage | 零出站费 + 全球 CDN，适合商品图 |
| 认证 | 自建 JWT + argon2 | Supabase Auth / Clerk | 自建可控、无第三方绑定 |
| 校验 | Zod | class-validator | 前后端可共用 schema |
| 邮件 | Resend | SendGrid | 免费额度足够订单通知 |
| 后端部署 | Render / Railway | Fly.io | GitHub 集成、HTTPS、固定低价实例 |
| 支付 | PayPal Orders v2 + Webhook | — | 全球通用，适配层隔离 |

---

## 十、需要新增的文件（规划，本阶段不创建）

**后端（新仓库 `vennus-backend`，与前端分开）**

```
vennus-backend/
  src/
    main.ts                      应用入口、env 校验、CORS、全局管道
    config/env.ts                Zod 校验环境变量
    modules/
      products/                  controller / service / dto / entity
      categories/
      orders/
      customers/
      inventory/
      admins/                    登录、JWT、角色守卫
      payments/
        payment-provider.interface.ts
        paypal.provider.ts       骨架，方法抛 NotImplemented
        webhook.controller.ts    验签 + 幂等
    common/
      guards/roles.guard.ts
      decorators/current-admin.decorator.ts
      errors/
    prisma/
      schema.prisma              全部数据模型
      migrations/
      seed.ts                    从现有 products.js 导入 103 款（一次性）
  .env.example                   仅变量名，无真实值
  Dockerfile
  README.md
```

**前端（现有仓库，小改动）**

```
src/lib/api.ts                   API 客户端（base = import.meta.env.VITE_API_BASE_URL）
src/hooks/useProducts.ts         商品取数 hook
.env.example                     VITE_API_BASE_URL= 示例值（无密钥）
```
> 现有 `products.js` 保留为回退/种子数据源，不删除；切换通过 api 层完成，组件不改。

**后台（可选独立应用 `admin/`）**：登录页、商品/订单/库存/客户四个管理页，共用 API。

**部署**：后端仓库的 Render/Railway 配置、环境变量在平台后台录入（不入库）。

---

## 十一、下一阶段开发步骤

| 阶段 | 内容 | 产出 |
|---|---|---|
| P0（本阶段） | 检查 + 架构设计 + 成本评估 | 本文档 |
| P1 | 建后端仓库、NestJS 骨架、Prisma schema、env 校验、健康检查；Neon/R2 开通 | 可运行的空 API + 数据库 |
| P2 | 商品/分类模块 + seed 导入 103 款 + 图片迁移到 R2；前端 `api.ts` 接入只读商品 | 前端展示后端商品，零 UI 变化 |
| P3 | 管理员登录 + RBAC + 商品/库存后台 CRUD | 可后台上下架、改价、管库存 |
| P4 | 客户 + 订单 + 结算流程（服务端重算价格、生成订单号） | 可下单，订单进入 pending |
| P5 | 支付适配层 + PayPal 沙箱接入 + Webhook 验签 + 幂等 | 沙箱可真实支付，生产默认关闭 |
| P6 | 多币种 / 时区 / 国际地址 / 多语字段 / 邮件通知；压测与上线 | 生产级上线 |

每阶段结束都运行 `npm run lint` 与 `npm run build`，并保证现有前端功能（路由、购物车、GitHub Pages 部署）不回退。

---

## 十二、成本估算（2026 年公开定价，美元/月）

> 以下为公开价格区间，不含税；实际随用量与地区浮动，请以官网计算器为准。

### 12.1 开发 / 试运行（推荐起步组合）
| 服务 | 方案 | 费用 |
|---|---|---|
| API 后端 | Render Free（15 分钟无流量休眠）或 Railway Hobby | $0 – 5 |
| PostgreSQL | Neon Free（1 GB，100 CU-hours，闲置缩容到 0） | $0 |
| 图片存储 | Cloudflare R2 Free（10 GB，零出站费） | $0 |
| 邮件 | Resend 免费额度 | $0 |
| 前端托管 | GitHub Pages | $0 |
| **合计** | | **约 $0 – 5 / 月** |

> 注意：Render 免费实例休眠后首次请求约 1 分钟冷启动，不适合真实下单；上线前应升级到付费常驻实例。

### 12.2 上线初期（小规模真实订单）
| 服务 | 方案 | 费用 |
|---|---|---|
| API 后端 | Render Starter 512MB $7 / Railway Hobby $5 含用量 / Fly.io 256MB ≈ $2.19 | $5 – 25 |
| PostgreSQL | Neon Launch，约 1 常驻库 ≈ $16（官方 Side-project 估算） | $16 左右 |
| 图片存储 | R2：10 GB 内免费，超出 $0.0185/GB | ≈ $0 – 2 |
| 邮件 | Resend 免费额度内 | $0 |
| 域名 / SSL | 自有域名年费折算 | ≈ $1 – 3 |
| **合计** | | **约 $20 – 45 / 月** |

### 12.3 增长期（稳定流量）
| 服务 | 方案 | 费用 |
|---|---|---|
| API 后端 | Render Standard 1CPU/2GB $25 或同等 | $25 – 85 |
| PostgreSQL | Neon 常驻 + 更大存储，官方小生产估算 ≈ $26 起 | $26 – 60 |
| 图片存储 / CDN | R2 按量与请求计费 | $1 – 10 |
| 支付 / 邮件 / 监控 | PayPal 按交易手续费；邮件超额 | 按量 |
| **合计** | | **约 $55 – 160 / 月** |

**成本结论**：第一阶段开发几乎零成本（$0–5/月）；真实上线约 $20–45/月；中等规模约 $55–160/月。主要成本来自"常驻 API 实例 + 常驻数据库"，图片放 R2 因零出站费几乎可忽略。

---

## 十三、风险与注意事项

1. **价格字符串迁移**：现有 `'$366'` 必须人工核对换算为分，2 款 `—` 示例款不要当作在售商品导入。
2. **不信任客户端**：下单金额一律服务端重算，否则可被篡改。
3. **支付合规**：本阶段绝不模拟付款成功；真实收款前须完成 PayPal 商户认证与 Webhook 验签。
4. **数据所有权**：商品图片与资料属于现有站点，迁移采用复制而非移动，原资源保持不动。
5. **GitHub Pages 限制**：只托管静态文件，后端绝不能塞进 Pages；API 独立域名 + CORS 白名单。
6. **Backups**：Neon 免费层历史窗口短，生产建议开启 Launch 的更长恢复窗口并定期导出。

---

*本文件为第一阶段设计产出，未修改任何现有源码，未接入支付，未提交任何密钥。*
