import { Module } from '@nestjs/common';
import { DevIdentityGuard } from '../../common/dev-identity.guard';
import { AiCredentialsService } from './ai-credentials.service';
import { AiSettingsController } from './ai-settings.controller';
import { AiSettingsService } from './ai-settings.service';

@Module({
  controllers: [AiSettingsController],
  providers: [AiSettingsService, AiCredentialsService, DevIdentityGuard],
  exports: [AiSettingsService, AiCredentialsService],
})
export class AiSettingsModule {}
