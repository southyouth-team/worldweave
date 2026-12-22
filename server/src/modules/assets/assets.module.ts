import { Module } from '@nestjs/common';
import { AiSettingsModule } from '../ai-settings/ai-settings.module';
import { DevIdentityGuard } from '../../common/dev-identity.guard';
import { AssetsController } from './assets.controller';
import { AssetsService } from './assets.service';
import { RecognitionService } from './recognition.service';
import { ImageGenerationController } from './image-generation.controller';
import { ImageGenerationService } from './image-generation.service';
import { VisualAssetsController } from './visual-assets.controller';
import { ProceduralAssetsController } from './procedural-assets.controller';
import { BuildingDesignController } from './building-design.controller';
import { BuildingTemplatesController } from './building-templates.controller';
import { BuildingDesignService } from './building-design.service';
import { BuildingTemplatesService } from './building-templates.service';
import { HomepageSnapshotController } from './homepage-snapshot.controller';
import { HomepageSnapshotService } from './homepage-snapshot.service';
import { SceneAssistantController } from './scene-assistant.controller';
import { SceneAssistantService } from './scene-assistant.service';
import { SandboxGlbController } from './sandbox-glb.controller';
import { SandboxGlbService } from './sandbox-glb.service';
import { SandboxModelAssetsController } from './sandbox-model-assets.controller';
import { SandboxModelAssetsService } from './sandbox-model-assets.service';

@Module({
  imports: [AiSettingsModule],
  controllers: [AssetsController, ImageGenerationController, VisualAssetsController, ProceduralAssetsController, BuildingDesignController, BuildingTemplatesController, HomepageSnapshotController, SceneAssistantController, SandboxGlbController, SandboxModelAssetsController],
  providers: [AssetsService, RecognitionService, ImageGenerationService, BuildingDesignService, BuildingTemplatesService, HomepageSnapshotService, SceneAssistantService, SandboxGlbService, SandboxModelAssetsService, DevIdentityGuard],
  exports: [HomepageSnapshotService, SandboxModelAssetsService],
})
export class AssetsModule {}
