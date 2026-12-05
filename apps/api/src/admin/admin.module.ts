import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PasswordService } from '../auth/password.service';
import { ProfilesModule } from '../profiles/profiles.module';
import { AdminAnalyticsController, AdminAnalyticsService } from './admin-analytics';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminContentController } from './admin-content.controller';
import { AdminContentService } from './admin-content.service';
import { AdminFinanceController } from './admin-finance.controller';
import { AdminFinanceService } from './admin-finance.service';
import { AdminMarketingController, AdminMarketingService } from './admin-marketing';
import { AdminStaffController } from './admin-staff.controller';
import { AdminStaffService } from './admin-staff.service';
import { AdminGuard } from './admin.guard';

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [
    AdminAuthController,
    AdminController,
    AdminStaffController,
    AdminFinanceController,
    AdminContentController,
    AdminMarketingController,
    AdminAnalyticsController,
  ],
  providers: [
    AdminAuthService,
    AdminGuard,
    AdminService,
    AdminStaffService,
    AdminFinanceService,
    AdminContentService,
    AdminMarketingService,
    AdminAnalyticsService,
    PasswordService,
  ],
  exports: [AdminAuthService, AdminGuard],
})
export class AdminModule {}
