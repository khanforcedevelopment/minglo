import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { FeedService } from './feed.service';
import { PostsService } from './posts.service';
import { RewardsService } from './rewards.service';
import { SocialSettingsService } from './settings';
import { SocialController } from './social.controller';

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [SocialController],
  providers: [PostsService, FeedService, RewardsService, SocialSettingsService],
  exports: [SocialSettingsService],
})
export class SocialModule {}
