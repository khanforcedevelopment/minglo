import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateUploadInput,
  type LocationUpdateInput,
  PROFILE_LANGUAGE_CODES,
  type PreferencesUpdateInput,
  type PrivacyUpdateInput,
  type ProfileUpdateInput,
  type PromptAnswersInput,
  addPhotoSchema,
  createUploadSchema,
  introVideoSchema,
  locationUpdateSchema,
  preferencesUpdateSchema,
  privacyUpdateSchema,
  profileUpdateSchema,
  promptAnswersSchema,
  reorderPhotosSchema,
  selfieVerificationSchema,
  z,
} from '@minglo/validation';
import { AppError } from '../common/app-error';
import { ZodBody } from '../common/zod-validation.pipe';
import { type AuthContext, AuthGuard, CurrentAuth } from '../auth/auth.guard';
import { MediaService } from './media.service';
import { PhotosService } from './photos.service';
import { ProfileService } from './profile.service';
import { VerificationService } from './verification.service';

const strict = (max: number, timeWindow: string) => RouteConfig({ rateLimit: { max, timeWindow } });

@ApiTags('profiles')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('v1')
export class ProfilesController {
  constructor(
    private readonly profiles: ProfileService,
    private readonly photos: PhotosService,
    private readonly media: MediaService,
    private readonly verification: VerificationService,
  ) {}

  /* ------------------------------ own profile ------------------------------ */

  @Get('profiles/me')
  @ApiOperation({ summary: 'My full profile, completion and privacy settings' })
  me(@CurrentAuth() auth: AuthContext) {
    return this.profiles.getMine(auth.userId);
  }

  @Patch('profiles/me')
  @strict(60, '10 minutes')
  @ApiOperation({ summary: 'Edit profile fields (date of birth cannot change)' })
  update(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(profileUpdateSchema)) body: ProfileUpdateInput,
  ) {
    return this.profiles.update(auth.userId, body);
  }

  @Patch('profiles/me/preferences')
  @ApiOperation({ summary: 'Dating preferences (who, ages, distance)' })
  preferences(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(preferencesUpdateSchema)) body: PreferencesUpdateInput,
  ) {
    return this.profiles.updatePreferences(auth.userId, body);
  }

  @Patch('profiles/me/privacy')
  @ApiOperation({ summary: 'Visibility: discovery, hide distance/online, incognito, pause' })
  privacy(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(privacyUpdateSchema)) body: PrivacyUpdateInput,
  ) {
    return this.profiles.updatePrivacy(auth.userId, body);
  }

  @Put('profiles/me/location')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Set approximate location (kept private; others only see a distance range)',
  })
  location(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(locationUpdateSchema)) body: LocationUpdateInput,
  ) {
    return this.profiles.updateLocation(auth.userId, body);
  }

  @Delete('profiles/me/location')
  @HttpCode(204)
  async clearLocation(@CurrentAuth() auth: AuthContext) {
    await this.profiles.clearLocation(auth.userId);
  }

  @Put('profiles/me/prompts')
  @HttpCode(200)
  @ApiOperation({ summary: 'Replace profile prompt answers (up to 3)' })
  prompts(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(promptAnswersSchema)) body: PromptAnswersInput,
  ) {
    return this.profiles.setPrompts(auth.userId, body);
  }

  @Get('profiles/me/preview')
  @ApiOperation({ summary: 'See my profile exactly as other members see it' })
  preview(@CurrentAuth() auth: AuthContext) {
    return this.profiles.preview(auth.userId);
  }

  @Post('profiles/me/share-link')
  @HttpCode(200)
  @ApiOperation({ summary: 'Get my share link (opens the app; no public web profile)' })
  share(@CurrentAuth() auth: AuthContext) {
    return this.profiles.shareLink(auth.userId);
  }

  @Delete('profiles/me/share-link')
  @HttpCode(204)
  async revokeShare(@CurrentAuth() auth: AuthContext) {
    await this.profiles.revokeShareLink(auth.userId);
  }

  @Get('profiles/options')
  @ApiOperation({ summary: 'Choices for the profile editor: interests, prompts, languages' })
  async options() {
    const [interests, prompts] = await Promise.all([
      this.profiles.listInterests(),
      this.profiles.listPrompts(),
    ]);
    return { interests, prompts, languages: PROFILE_LANGUAGE_CODES };
  }

  /* --------------------------------- media --------------------------------- */

  @Post('media/uploads')
  @strict(60, '10 minutes')
  @ApiOperation({ summary: 'Get a short-lived signed URL to upload a photo, video or selfie' })
  createUpload(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(createUploadSchema)) body: CreateUploadInput,
  ) {
    return this.media.createUpload(auth.userId, body);
  }

  @Post('profiles/me/photos')
  @strict(30, '10 minutes')
  @ApiOperation({
    summary: 'Add an uploaded photo (optional crop); it is reviewed before others see it',
  })
  addPhoto(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(addPhotoSchema)) body: z.infer<typeof addPhotoSchema>,
  ) {
    return this.photos.add(auth.userId, body.uploadId, body.crop);
  }

  @Put('profiles/me/photos/order')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reorder photos; the first one is the main photo' })
  async reorder(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(reorderPhotosSchema)) body: z.infer<typeof reorderPhotosSchema>,
  ) {
    return { photos: await this.photos.reorder(auth.userId, body.photoIds) };
  }

  @Delete('profiles/me/photos/:id')
  @HttpCode(204)
  async removePhoto(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.photos.remove(auth.userId, id);
  }

  @Put('profiles/me/video')
  @HttpCode(200)
  @strict(10, '10 minutes')
  @ApiOperation({
    summary: 'Set the intro video (MP4/MOV, up to 30 s); reviewed before others see it',
  })
  setVideo(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(introVideoSchema)) body: z.infer<typeof introVideoSchema>,
  ) {
    return this.photos.setIntroVideo(auth.userId, body.uploadId);
  }

  @Delete('profiles/me/video')
  @HttpCode(204)
  async removeVideo(@CurrentAuth() auth: AuthContext) {
    await this.photos.removeIntroVideo(auth.userId);
  }

  /* ------------------------------ verification ------------------------------ */

  @Post('profiles/me/verification/selfie/challenge')
  @HttpCode(200)
  @strict(10, '1 hour')
  @ApiOperation({ summary: 'Start selfie verification: returns a pose to copy' })
  selfieChallenge(@CurrentAuth() auth: AuthContext) {
    return this.verification.startSelfie(auth.userId);
  }

  @Post('profiles/me/verification/selfie')
  @HttpCode(202)
  @strict(10, '1 hour')
  @ApiOperation({ summary: 'Submit the selfie for review' })
  submitSelfie(
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodBody(selfieVerificationSchema)) body: z.infer<typeof selfieVerificationSchema>,
  ) {
    return this.verification.submitSelfie(auth.userId, body.uploadId, body.challengeId);
  }

  @Post('profiles/me/verification/identity')
  @ApiOperation({ summary: 'Optional ID verification (external provider; not available yet)' })
  identity() {
    return this.verification.startIdentity();
  }

  /* ---------------------------- other members ---------------------------- */

  @Get('profiles/share/:code')
  @ApiOperation({ summary: 'Open a shared profile (signed-in members only)' })
  openShared(@CurrentAuth() auth: AuthContext, @Param('code') code: string) {
    if (!/^[A-Za-z0-9_-]{10,32}$/.test(code)) {
      throw new AppError(404, 'PROFILE_UNAVAILABLE', 'This profile is not available.');
    }
    return this.profiles.resolveShareLink(auth.userId, code);
  }

  @Get('profiles/:userId')
  @ApiOperation({
    summary: "Another member's profile (approved photos, coarse distance, no contact details)",
  })
  async view(
    @CurrentAuth() auth: AuthContext,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    const profile = await this.profiles.getPublic(auth.userId, userId);
    await this.profiles.recordVisit(auth.userId, userId);
    return profile;
  }
}
