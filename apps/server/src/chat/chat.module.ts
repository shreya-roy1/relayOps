import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module';
import { RagModule } from '../rag/rag.module';
import { ChatController } from './chat.controller';
import { ChatHistoryService } from './chat-history.service';

@Module({
  imports: [AgentModule, RagModule],
  controllers: [ChatController],
  providers: [ChatHistoryService],
})
export class ChatModule {}
