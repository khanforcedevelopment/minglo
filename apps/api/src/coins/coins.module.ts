import { Module } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { AuthModule } from '../auth/auth.module';
import { BILLING_PROVIDER, createBillingProvider } from '../billing/revenuecat';
import { API_ENV } from '../infra/tokens';
import { ProfilesModule } from '../profiles/profiles.module';
import { CoinsController } from './coins.controller';
import { CoinsService } from './coins.service';

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [CoinsController],
  providers: [
    CoinsService,
    {
      provide: BILLING_PROVIDER,
      inject: [API_ENV],
      useFactory: (env: ApiEnv) => createBillingProvider(env),
    },
  ],
  exports: [CoinsService],
})
export class CoinsModule {}
