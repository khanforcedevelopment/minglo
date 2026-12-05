import { Module } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { AuthModule } from '../auth/auth.module';
import { API_ENV } from '../infra/tokens';
import { ProfilesModule } from '../profiles/profiles.module';
import { ADMOB_KEYS, createAdmobKeySource } from './admob';
import { AdsService } from './ads.service';
import {
  AdmobCallbackController,
  AnalyticsController,
  GrowthController,
} from './growth.controller';
import { GrowthService } from './growth.service';

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [GrowthController, AnalyticsController, AdmobCallbackController],
  providers: [
    GrowthService,
    AdsService,
    {
      provide: ADMOB_KEYS,
      inject: [API_ENV],
      useFactory: (env: ApiEnv) => createAdmobKeySource(fetch, env.ADMOB_SSV_KEYS_URL),
    },
  ],
  exports: [GrowthService],
})
export class GrowthModule {}
