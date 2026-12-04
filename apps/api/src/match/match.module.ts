import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProfilesModule } from '../profiles/profiles.module';
import { MatchController } from './match.controller';
import { MatchService } from './match.service';
import { SafetyService } from './safety.service';

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [MatchController],
  providers: [MatchService, SafetyService],
  // MatchSettingsService comes from ProfilesModule (privacy checks need tiers too).
  exports: [ProfilesModule, SafetyService],
})
export class MatchModule {}
