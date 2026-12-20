import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common'
import type { Response } from 'express'
import { access } from 'node:fs/promises'
import path from 'node:path'
import { Public } from '../auth/decorators/public.decorator'

@Controller('uploads/products')
export class UploadsController {
  @Public()
  @Get(':filename')
  async serve(@Param('filename') filename: string, @Res() res: Response) {
    if (!/^[0-9a-f-]{36}\.(png|jpg|jpeg|webp)$/.test(filename)) {
      throw new NotFoundException('Image not found')
    }

    const filePath = path.join(process.cwd(), 'uploads', 'products', filename)
    try {
      await access(filePath)
    } catch {
      throw new NotFoundException('Image not found')
    }

    return res.sendFile(filePath)
  }
}
