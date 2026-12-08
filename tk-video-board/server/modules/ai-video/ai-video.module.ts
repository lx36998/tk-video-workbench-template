import { Module } from '@nestjs/common';
import { AiVideoController } from './ai-video.controller';
import { AiVideoService } from './ai-video.service';

@Module({
  controllers: [AiVideoController],
  providers: [AiVideoService],
})
export class AiVideoModule {}
