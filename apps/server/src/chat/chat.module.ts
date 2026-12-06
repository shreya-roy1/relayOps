import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module';
import { RagModule } from '../rag/rag.module';
import { ChatController } from './chat.controller';

@Module({
  imports: [AgentModule, RagModule],
  controllers: [ChatController],
})
export class ChatModule {}
