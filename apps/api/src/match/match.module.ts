import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { MatchController } from './match.controller';
import { MatchService } from './match.service';
import { SafetyService } from './safety.service';
import { MatchSettingsService } from './settings.service';

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [MatchController],
  providers: [MatchService, MatchSettingsService, SafetyService],
  exports: [MatchSettingsService, SafetyService],
})
export class MatchModule {}
