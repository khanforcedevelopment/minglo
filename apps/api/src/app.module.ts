import { Module } from '@nestjs/common';
import { AppConfigModule } from './app-config/app-config.module';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { InfraModule } from './infra/infra.module';
import { DiscoverModule } from './discover/discover.module';
import { MatchModule } from './match/match.module';
import { CallsModule } from './calls/calls.module';
import { LiveModule } from './live/live.module';
import { BillingModule } from './billing/billing.module';
import { CoinsModule } from './coins/coins.module';
import { GrowthModule } from './growth/growth.module';
import { AdminModule } from './admin/admin.module';
import { ExperimentsModule } from './experiments/experiments';
import { MessagingModule } from './messaging/messaging.module';
import { SocialModule } from './social/social.module';
import { ProfilesModule } from './profiles/profiles.module';

/**
 * Modular monolith root. Each domain (auth, profiles, match, discover, social,
 * messaging, calls, live, payments, wallet, moderation, admin) becomes its own
 * Nest module here as phases are delivered.
 */
@Module({
  imports: [
    InfraModule,
    HealthModule,
    AppConfigModule,
    AuthModule,
    ProfilesModule,
    MatchModule,
    DiscoverModule,
    SocialModule,
    MessagingModule,
    CallsModule,
    LiveModule,
    BillingModule,
    CoinsModule,
    GrowthModule,
    AdminModule,
    ExperimentsModule,
  ],
})
export class AppModule {}
