import { Module } from '@nestjs/common';
import type { ApiEnv } from '@minglo/config';
import { AuthModule } from '../auth/auth.module';
import { RTC_PROVIDER, createRtcProvider } from '../calls/rtc';
import { API_ENV } from '../infra/tokens';
import { MatchModule } from '../match/match.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { LiveController } from './live.controller';
import { LiveService } from './live.service';
import { LiveConfigService } from './settings';

@Module({
  imports: [AuthModule, ProfilesModule, MatchModule],
  controllers: [LiveController],
  providers: [
    LiveService,
    LiveConfigService,
    {
      provide: RTC_PROVIDER,
      inject: [API_ENV],
      useFactory: (env: ApiEnv) => createRtcProvider(env),
    },
  ],
})
export class LiveModule {}
