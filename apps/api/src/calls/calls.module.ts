import { Module } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { AuthModule } from '../auth/auth.module';
import { API_ENV } from '../infra/tokens';
import { MatchModule } from '../match/match.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';
import { RTC_PROVIDER, createRtcProvider } from './rtc';
import { CallsConfigService } from './settings';

@Module({
  imports: [AuthModule, ProfilesModule, MatchModule],
  controllers: [CallsController],
  providers: [
    CallsService,
    CallsConfigService,
    {
      provide: RTC_PROVIDER,
      inject: [API_ENV],
      useFactory: (env: ApiEnv) => createRtcProvider(env),
    },
  ],
})
export class CallsModule {}
