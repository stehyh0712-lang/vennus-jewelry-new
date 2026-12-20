import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { UploadedFile } from '@nestjs/common'
import { AdminRole, Prisma, ProductStatus } from '@prisma/client'
import { Roles } from '../common/decorators/roles.decorator'
import { PrismaService } from '../common/prisma.service'
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe'
import { CurrentAdmin, AdminPayload } from '../auth/decorators/current-admin.decorator'
import { AuditService } from '../audit/audit.service'
import { assertLocalUploadsAllowed } from '../common/upload-policy'
import { z } from 'zod'

const priceSchema = z.object({
  currency: z.string().length(3).regex(/^[A-Z]{3}$/),
  amount: z.number().int().min(0),
})

const createProductSchema = z.object({
  name: z.string().min(1).max(200),
  slug: z.string().min(1).max(200).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  sku: z.string().max(80).optional(),
  supplierCode: z.string().max(80).optional(),
  description: z.string().optional(),
  // P6：结构化规格，全部可空；不填写即保持 null，绝不编造真实商品资料。
  material: z.string().trim().max(120).nullable().optional(),
  size: z.string().trim().max(120).nullable().optional(),
  color: z.string().trim().max(120).nullable().optional(),
  categorySlug: z.string().min(1),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).default('DRAFT'),
  price: priceSchema.optional(),
  inventoryQuantity: z.number().int().min(0).default(0),
})
type CreateProductDto = z.infer<typeof createProductSchema>

const updateProductSchema = z
  .object({
    name: z.string().min(1).max(200).optional(),
    sku: z.string().max(80).optional(),
    supplierCode: z.string().max(80).optional(),
    description: z.string().optional(),
    material: z.string().trim().max(120).nullable().optional(),
    size: z.string().trim().max(120).nullable().optional(),
    color: z.string().trim().max(120).nullable().optional(),
    categorySlug: z.string().min(1).optional(),
    status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional(),
    price: priceSchema.optional(),
    inventoryQuantity: z.number().int().min(0).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'No fields to update',
  })
type UpdateProductDto = z.infer<typeof updateProductSchema>

// P6：批量图片排序，接收 [{ id, sortOrder }]
const reorderImagesSchema = z.object({
  images: z
    .array(z.object({ id: z.string().min(1), sortOrder: z.number().int().min(0).max(9999) }))
    .min(1)
    .max(200),
})
type ReorderImagesDto = z.infer<typeof reorderImagesSchema>

type UploadedImage = {
  originalname: string
  mimetype: string
  size: number
  buffer: Buffer
}

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
}

const PRODUCT_INCLUDE = {
  category: true,
  prices: true,
  images: { orderBy: { sortOrder: 'asc' as const } },
  inventory: true,
}

@Controller('admin/products')
export class AdminProductsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private ensureDb(): void {
    if (!this.prisma.isConnected) {
      throw new ServiceUnavailableException('Database is not configured or unavailable')
    }
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get('quality-report')
  async qualityReport() {
    this.ensureDb()
    const products = await this.prisma.product.findMany({
      include: {
        prices: true,
        images: true,
        inventory: true,
        category: { select: { name: true } },
      },
      orderBy: { createdAt: 'asc' },
    })

    const items = products.map((product) => {
      const missing: string[] = []
      if (!product.name?.trim()) missing.push('name')
      if (!product.sku?.trim()) missing.push('sku')
      if (!product.description?.trim()) missing.push('description')
      if (!product.category?.name) missing.push('category')
      if (!product.material?.trim()) missing.push('material')
      if (!product.size?.trim()) missing.push('size')
      if (!product.color?.trim()) missing.push('color')
      if (!product.prices.some((p) => p.amount > 0)) missing.push('price')
      if (product.images.length === 0) missing.push('image')
      if (!product.inventory) missing.push('inventory')
      return {
        id: product.id,
        slug: product.slug,
        name: product.name,
        sku: product.sku,
        status: product.status,
        category: product.category?.name ?? null,
        priceCount: product.prices.length,
        imageCount: product.images.length,
        stock: product.inventory?.availableQuantity ?? null,
        missing,
        complete: missing.length === 0,
      }
    })

    const skuGroups = new Map<string, number>()
    for (const product of products) {
      const sku = product.sku?.trim()
      if (sku) skuGroups.set(sku, (skuGroups.get(sku) ?? 0) + 1)
    }
    const duplicateSkus = [...skuGroups.entries()].filter(([, count]) => count > 1)

    return {
      generatedAt: new Date().toISOString(),
      total: products.length,
      byStatus: products.reduce<Record<string, number>>((acc, product) => {
        acc[product.status] = (acc[product.status] ?? 0) + 1
        return acc
      }, {}),
      completeCount: items.filter((item) => item.complete).length,
      incompleteCount: items.filter((item) => !item.complete).length,
      duplicateSkus: duplicateSkus.map(([sku, count]) => ({ sku, count })),
      missingFieldCounts: items.reduce<Record<string, number>>((acc, item) => {
        for (const field of item.missing) acc[field] = (acc[field] ?? 0) + 1
        return acc
      }, {}),
      items,
    }
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get('check-sku')
  async checkSku(@Query('sku') sku = '', @Query('excludeId') excludeId = '') {
    this.ensureDb()
    const value = sku.trim()
    if (!value) return { available: true, conflicting: null }
    const existing = await this.prisma.product.findFirst({
      where: {
        OR: [{ sku: value }, { supplierCode: value }],
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true, name: true, sku: true, supplierCode: true },
    })
    return { available: !existing, conflicting: existing }
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get()
  async list(
    @Query('search') search = '',
    @Query('categorySlug') categorySlug = '',
    @Query('status') status = '',
    @Query('take') take = '20',
    @Query('skip') skip = '0',
  ) {
    this.ensureDb()

    let productStatus: ProductStatus | undefined
    if (status) {
      if (!['DRAFT', 'ACTIVE', 'ARCHIVED'].includes(status)) {
        throw new BadRequestException('Invalid product status')
      }
      productStatus = status as ProductStatus
    }

    const where: Prisma.ProductWhereInput = {
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { slug: { contains: search, mode: 'insensitive' } },
              { sku: { contains: search, mode: 'insensitive' } },
              { supplierCode: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(categorySlug ? { category: { slug: categorySlug } } : {}),
      ...(productStatus ? { status: productStatus } : {}),
    }

    return this.prisma.product.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(Number(take) || 20, 1), 100),
      skip: Math.max(Number(skip) || 0, 0),
      include: PRODUCT_INCLUDE,
    })
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get('meta/count')
  async count(
    @Query('search') search = '',
    @Query('categorySlug') categorySlug = '',
    @Query('status') status = '',
  ) {
    this.ensureDb()

    let productStatus: ProductStatus | undefined
    if (status) {
      if (!['DRAFT', 'ACTIVE', 'ARCHIVED'].includes(status)) {
        throw new BadRequestException('Invalid product status')
      }
      productStatus = status as ProductStatus
    }

    const where: Prisma.ProductWhereInput = {
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { slug: { contains: search, mode: 'insensitive' } },
              { sku: { contains: search, mode: 'insensitive' } },
              { supplierCode: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(categorySlug ? { category: { slug: categorySlug } } : {}),
      ...(productStatus ? { status: productStatus } : {}),
    }

    return { total: await this.prisma.product.count({ where }) }
  }

  @Roles(AdminRole.ADMIN, AdminRole.STAFF)
  @Get(':id')
  async detail(@Param('id') id: string) {
    this.ensureDb()
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: { ...PRODUCT_INCLUDE, orderItems: { take: 5, orderBy: { id: 'desc' } } },
    })
    if (!product) throw new NotFoundException('Product not found')
    return product
  }

  @Roles(AdminRole.ADMIN)
  @Post()
  async create(
    @Body(new ZodValidationPipe(createProductSchema)) dto: CreateProductDto,
    @CurrentAdmin() admin: AdminPayload,
  ) {
    this.ensureDb()
    const category = await this.prisma.category.findUnique({ where: { slug: dto.categorySlug } })
    if (!category) throw new NotFoundException('Category not found')

    // SKU 查重：同时检查 sku 与 supplierCode，给出可读的 409，避免 P2002 抛 500。
    const sku = dto.sku?.trim() || null
    const supplierCode = dto.supplierCode?.trim() || null
    const values = [sku, supplierCode].filter(Boolean) as string[]
    if (values.length) {
      const conflict = await this.prisma.product.findFirst({
        where: { OR: [{ sku: { in: values } }, { supplierCode: { in: values } }] },
        select: { name: true, sku: true },
      })
      if (conflict) {
        throw new ConflictException(
          `SKU / supplier code already exists on product "${conflict.name}"`,
        )
      }
    }

    const created = await this.prisma.product.create({
      data: {
        name: dto.name,
        slug: dto.slug,
        sku,
        supplierCode,
        description: dto.description,
        material: dto.material ?? null,
        size: dto.size ?? null,
        color: dto.color ?? null,
        status: dto.status,
        categoryId: category.id,
        ...(dto.price
          ? { prices: { create: { currency: dto.price.currency, amount: dto.price.amount } } }
          : {}),
        inventory: { create: { availableQuantity: dto.inventoryQuantity } },
      },
      include: PRODUCT_INCLUDE,
    })

    await this.audit
      .record({
        adminId: admin?.sub,
        adminEmail: admin?.email,
        action: 'PRODUCT_CREATE',
        resourceType: 'Product',
        resourceId: created.id,
        summary: `Product created: ${created.name}`,
        metadata: { sku, status: created.status },
      })
      .catch(() => undefined)

    return created
  }

  @Roles(AdminRole.ADMIN)
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateProductSchema)) dto: UpdateProductDto,
    @CurrentAdmin() admin: AdminPayload,
  ) {
    this.ensureDb()
    if (!admin?.sub) throw new UnauthorizedException('Missing admin session')

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.product.findUnique({
        where: { id },
        include: { inventory: true },
      })
      if (!existing) throw new NotFoundException('Product not found')

      const data: Prisma.ProductUpdateInput = {}
      if (dto.name !== undefined) data.name = dto.name
      if (dto.sku !== undefined) data.sku = dto.sku?.trim() || null
      if (dto.supplierCode !== undefined) data.supplierCode = dto.supplierCode?.trim() || null
      if (dto.description !== undefined) data.description = dto.description
      if (dto.material !== undefined) data.material = dto.material?.trim() || null
      if (dto.size !== undefined) data.size = dto.size?.trim() || null
      if (dto.color !== undefined) data.color = dto.color?.trim() || null
      const statusChanged = dto.status !== undefined && dto.status !== existing.status
      if (dto.status !== undefined) data.status = dto.status
      if (dto.categorySlug !== undefined) {
        const category = await tx.category.findUnique({ where: { slug: dto.categorySlug } })
        if (!category) throw new NotFoundException('Category not found')
        data.category = { connect: { id: category.id } }
      }

      const product = await tx.product.update({ where: { id }, data })

      if (dto.price) {
        await tx.productPrice.upsert({
          where: { productId_currency: { productId: id, currency: dto.price.currency } },
          update: { amount: dto.price.amount },
          create: { productId: id, currency: dto.price.currency, amount: dto.price.amount },
        })
      }

      if (dto.inventoryQuantity !== undefined) {
        const previous = existing.inventory?.availableQuantity ?? 0
        const delta = dto.inventoryQuantity - previous

        if (!existing.inventory) {
          await tx.inventory.create({
            data: { productId: id, availableQuantity: dto.inventoryQuantity },
          })
        } else {
          await tx.inventory.update({
            where: { productId: id },
            data: { availableQuantity: dto.inventoryQuantity },
          })
        }

        if (delta !== 0) {
          await tx.inventoryAdjustment.create({
            data: {
              inventoryId: existing.inventory?.id ?? (await tx.inventory.findUniqueOrThrow({ where: { productId: id } })).id,
              productId: id,
              delta,
              previousQuantity: previous,
              newQuantity: dto.inventoryQuantity,
              reason: 'Product edit',
              operatorAdminId: admin.sub,
            },
          })
        }
      }

      const updated = await tx.product.findUniqueOrThrow({ where: { id }, include: PRODUCT_INCLUDE })

      await this.audit
        .record({
          adminId: admin.sub,
          adminEmail: admin.email,
          action: statusChanged ? 'PRODUCT_STATUS' : 'PRODUCT_UPDATE',
          resourceType: 'Product',
          resourceId: id,
          summary: `Product updated: ${updated.name}${statusChanged ? ` (status -> ${updated.status})` : ''}`,
          metadata: { fields: Object.keys(dto) },
        })
        .catch(() => undefined)

      return updated
    })
  }

  @Roles(AdminRole.ADMIN)
  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentAdmin() admin?: AdminPayload) {
    this.ensureDb()
    const product = await this.prisma.product.findUnique({
      where: { id },
      select: { id: true, name: true },
    })
    if (!product) throw new NotFoundException('Product not found')

    // 保护历史订单：只要商品出现在任何订单明细中，就禁止物理删除。
    // 即使外键是 ON DELETE SET NULL，也不允许删除以免破坏订单可追溯性。
    const orderItemCount = await this.prisma.orderItem.count({ where: { productId: id } })
    if (orderItemCount > 0) {
      throw new ConflictException(
        `Product "${product.name}" is referenced by ${orderItemCount} order line(s). ` +
          'Archive it instead of deleting to preserve order history.',
      )
    }

    await this.prisma.product.delete({ where: { id } })
    await this.audit
      .record({
        adminId: admin?.sub,
        adminEmail: admin?.email,
        action: 'PRODUCT_DELETE',
        resourceType: 'Product',
        resourceId: id,
        summary: `Product deleted: ${product.name}`,
      })
      .catch(() => undefined)
    return { ok: true }
  }

  @Roles(AdminRole.ADMIN)
  @Post(':id/images/upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, callback) => {
        if (!IMAGE_EXTENSIONS[file.mimetype]) {
          callback(new BadRequestException('Only PNG, JPEG and WebP images are allowed'), false)
          return
        }
        callback(null, true)
      },
    }),
  )
  async uploadImage(
    @Param('id') id: string,
    @UploadedFile() file: UploadedImage,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    // P13.5-A：必须在任何文件写入 / 数据库写入之前拒绝生产环境的本地上传。
    assertLocalUploadsAllowed()
    this.ensureDb()
    if (!file?.buffer) throw new BadRequestException('Missing image file')

    const product = await this.prisma.product.findUnique({ where: { id }, select: { id: true } })
    if (!product) throw new NotFoundException('Product not found')

    const extension = IMAGE_EXTENSIONS[file.mimetype]
    const filename = `${randomUUID()}${extension}`
    const directory = path.join(process.cwd(), 'uploads', 'products')
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, filename), file.buffer)

    const image = await this.prisma.productImage.create({
      data: {
        productId: id,
        imageUrl: `/uploads/products/${filename}`,
        altText: file.originalname,
        sortOrder: 0,
      },
    })
    await this.audit
      .record({
        adminId: admin?.sub,
        adminEmail: admin?.email,
        action: 'PRODUCT_IMAGE_UPLOAD',
        resourceType: 'Product',
        resourceId: id,
        summary: `Image uploaded for product ${id}: ${file.originalname}`,
      })
      .catch(() => undefined)
    return image
  }

  @Roles(AdminRole.ADMIN)
  @Delete(':id/images/:imageId')
  async removeImage(
    @Param('id') id: string,
    @Param('imageId') imageId: string,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    this.ensureDb()
    const image = await this.prisma.productImage.findFirst({
      where: { id: imageId, productId: id },
      select: { id: true },
    })
    if (!image) throw new NotFoundException('Product image not found')
    // 只删除数据库记录；不删除文件，保护已有本地图片资产
    await this.prisma.productImage.delete({ where: { id: imageId } })
    await this.audit
      .record({
        adminId: admin?.sub,
        adminEmail: admin?.email,
        action: 'PRODUCT_IMAGE_DELETE',
        resourceType: 'Product',
        resourceId: id,
        summary: `Image record removed from product ${id}`,
      })
      .catch(() => undefined)
    return { ok: true }
  }

  @Roles(AdminRole.ADMIN)
  @Patch(':id/images/reorder')
  async reorderImages(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reorderImagesSchema)) dto: ReorderImagesDto,
    @CurrentAdmin() admin?: AdminPayload,
  ) {
    this.ensureDb()
    const product = await this.prisma.product.findUnique({ where: { id }, select: { id: true } })
    if (!product) throw new NotFoundException('Product not found')

    // 校验所有 imageId 均属于该商品，防止跨商品改序
    const owned = await this.prisma.productImage.findMany({
      where: { productId: id },
      select: { id: true },
    })
    const ownedIds = new Set(owned.map((image) => image.id))
    if (dto.images.some((image) => !ownedIds.has(image.id))) {
      throw new BadRequestException('One or more images do not belong to this product')
    }

    await this.prisma.$transaction(
      dto.images.map((image) =>
        this.prisma.productImage.update({
          where: { id: image.id },
          data: { sortOrder: image.sortOrder },
        }),
      ),
    )
    await this.audit
      .record({
        adminId: admin?.sub,
        adminEmail: admin?.email,
        action: 'PRODUCT_IMAGE_REORDER',
        resourceType: 'Product',
        resourceId: id,
        summary: `Image order updated for product ${id}`,
        metadata: { images: dto.images },
      })
      .catch(() => undefined)

    return this.prisma.productImage.findMany({
      where: { productId: id },
      orderBy: { sortOrder: 'asc' },
    })
  }
}
