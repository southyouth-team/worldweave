import { Module } from '@nestjs/common';
import { DevIdentityGuard } from '../../common/dev-identity.guard';
import { SiteSettingsModule } from '../site-settings/site-settings.module';
import { AiConnectionTestService } from './ai-connection-test.service';
import { AiCredentialsService } from './ai-credentials.service';
import { AiSettingsController } from './ai-settings.controller';
import { AiSettingsService } from './ai-settings.service';

@Module({
  imports: [SiteSettingsModule],
  controllers: [AiSettingsController],
  providers: [AiSettingsService, AiCredentialsService, AiConnectionTestService, DevIdentityGuard],
  exports: [AiSettingsService, AiCredentialsService],
})
export class AiSettingsModule {}
