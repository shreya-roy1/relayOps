import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AgentModule } from './agent/agent.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ChatModule } from './chat/chat.module';
import { EvalModule } from './eval/eval.module';
import { RagModule } from './rag/rag.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    RagModule,
    AgentModule,
    ChatModule,
    EvalModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
