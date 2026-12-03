import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../app-config/app-config.service';
import { AppError } from '../common/app-error';

/** Reads feature flags (cached) and blocks features that are switched off. */
@Injectable()
export class FeaturesService {
  constructor(private readonly config: AppConfigService) {}

  async enabled(key: string): Promise<boolean> {
    const cfg = await this.config.getPublicConfig();
    return cfg.features[key] === true;
  }

  async require(key: string): Promise<void> {
    if (!(await this.enabled(key))) {
      throw new AppError(403, 'FEATURE_DISABLED', 'This feature is not available yet.', {
        feature: key,
      });
    }
  }
}
