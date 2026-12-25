import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { AgentService } from '../agent/agent.service';
import { RagService } from '../rag/rag.service';
import { ChatController } from './chat.controller';

describe('ChatController', () => {
  let controller: ChatController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ChatController],
      providers: [
        {
          provide: AgentService,
          useValue: {
            getMode: jest.fn().mockReturnValue('deterministic-fallback'),
            streamResponse: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockReturnValue(undefined),
          },
        },
        {
          provide: RagService,
          useValue: {
            getEmbeddingMode: jest.fn().mockReturnValue('deterministic-hash-128d'),
            getStorageMode: jest.fn().mockReturnValue('in-memory'),
            listDocuments: jest.fn().mockResolvedValue([]),
          },
        },
      ],
    }).compile();

    controller = module.get<ChatController>(ChatController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('returns status summary', async () => {
    const status = await controller.getStatus();
    expect(status.status).toBe('ok');
    expect(status.agentMode).toBe('deterministic-fallback');
  });
});
