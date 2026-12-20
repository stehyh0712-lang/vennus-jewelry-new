import { ArgumentMetadata, BadRequestException, PipeTransform } from '@nestjs/common'
import { ZodType } from 'zod'

/** 用 Zod schema 校验请求数据，失败返回 400 而不是 500 */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown, _metadata: ArgumentMetadata): T {
    const result = this.schema.safeParse(value)
    if (!result.success) {
      const details = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
      throw new BadRequestException(`Invalid request: ${details}`)
    }
    return result.data
  }
}
