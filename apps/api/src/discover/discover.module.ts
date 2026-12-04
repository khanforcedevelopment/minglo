import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MatchModule } from '../match/match.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { DiscoverController } from './discover.controller';
import { DiscoverService } from './discover.service';
import { SocialService } from './social.service';

@Module({
  imports: [AuthModule, ProfilesModule, MatchModule],
  controllers: [DiscoverController],
  providers: [DiscoverService, SocialService],
})
export class DiscoverModule {}
