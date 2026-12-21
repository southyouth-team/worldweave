import { Module } from '@nestjs/common';
import { CampusReferenceController } from './campus-reference.controller';
import { CampusReferenceService } from './campus-reference.service';

@Module({
  controllers: [CampusReferenceController],
  providers: [CampusReferenceService],
})
export class CampusReferenceModule {}
