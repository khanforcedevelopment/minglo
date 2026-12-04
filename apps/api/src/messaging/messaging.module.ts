import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MatchModule } from '../match/match.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { MessagingController } from './messaging.controller';
import { MessagingService } from './messaging.service';
import { RealtimePublisher } from './realtime';
import { MessagingConfigService } from './settings';

@Module({
  imports: [AuthModule, ProfilesModule, MatchModule],
  controllers: [MessagingController],
  providers: [MessagingService, MessagingConfigService, RealtimePublisher],
  exports: [RealtimePublisher],
})
export class MessagingModule {}
