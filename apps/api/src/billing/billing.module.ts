import { Module } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { AuthModule } from '../auth/auth.module';
import { CoinsModule } from '../coins/coins.module';
import { API_ENV } from '../infra/tokens';
import { ProfilesModule } from '../profiles/profiles.module';
import { BillingController, BillingWebhookController } from './billing.controller';
import { BillingService } from './billing.service';
import { BILLING_PROVIDER, createBillingProvider } from './revenuecat';

@Module({
  imports: [AuthModule, ProfilesModule, CoinsModule],
  controllers: [BillingController, BillingWebhookController],
  providers: [
    BillingService,
    {
      provide: BILLING_PROVIDER,
      inject: [API_ENV],
      useFactory: (env: ApiEnv) => createBillingProvider(env),
    },
  ],
  exports: [BillingService],
})
export class BillingModule {}
