import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AppConfigService } from './app-config.service';

@ApiTags('config')
@Controller('v1/app-config')
export class AppConfigController {
  constructor(private readonly config: AppConfigService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=30')
  @ApiOkResponse({ description: 'Public mobile configuration and feature flags' })
  get() {
    return this.config.getPublicConfig();
  }
}
