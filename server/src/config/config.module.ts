import { Global, Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { validateEnv } from './env'

@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env'],
      validate: validateEnv as never,
    }),
  ],
})
export class AppConfigModule {}
