import { Module } from '@nestjs/common';
import { AppConfigModule } from '../app-config/app-config.module';
import { AuthModule } from '../auth/auth.module';
import { FeaturesService } from './features.service';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { PhotosService } from './photos.service';
import { ProfileService } from './profile.service';
import { ProfilesController } from './profiles.controller';
import { StorageService } from './storage.service';
import { VerificationService } from './verification.service';

@Module({
  imports: [AuthModule, AppConfigModule],
  controllers: [ProfilesController, MediaController],
  providers: [
    FeaturesService,
    MediaService,
    PhotosService,
    ProfileService,
    StorageService,
    VerificationService,
  ],
  exports: [
    VerificationService,
    PhotosService,
    ProfileService,
    StorageService,
    FeaturesService,
    MediaService,
  ],
})
export class ProfilesModule {}
