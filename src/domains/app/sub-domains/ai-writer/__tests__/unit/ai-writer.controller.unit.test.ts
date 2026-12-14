import type { FastifyReply, FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import { createAiWriterController } from '@/domains/app/sub-domains/ai-writer/ai-writer.controller.js';
import type { AiWriterService } from '@/domains/app/sub-domains/ai-writer/ai-writer.service.js';

const scope = { organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa' };

function requestWith(body: unknown): FastifyRequest {
  return { body, principalScope: scope, id: 'request-1' } as unknown as FastifyRequest;
}

describe('createAiWriterController', () => {
  const service = {
    suggest: vi.fn(async () => ({ suggestions: ['a', 'b', 'c'] })),
    writeBroadcastMessage: vi.fn(async () => ({ text: 'Hi.' })),
  } as unknown as AiWriterService;
  const controller = createAiWriterController(service);
  const reply = {} as FastifyReply;

  it('passes the validated suggestion body and the scope, and answers the data', async () => {
    const response = await controller.suggest(
      requestWith({ target: 'keywords', trigger_type: 'comment', context: '  shoes  ' }),
      reply,
    );
    expect(service.suggest).toHaveBeenCalledWith({
      caller: { scope },
      input: { target: 'keywords', triggerType: 'comment', context: 'shoes' },
    });
    expect(response).toMatchObject({ data: { suggestions: ['a', 'b', 'c'] } });
  });

  it('passes the validated broadcast body, a blank text as null', async () => {
    const response = await controller.writeBroadcastMessage(
      requestWith({ channel_account_id: 'cha_aaaaaaaaaaaaaaaaaaaaa', current_text: '   ' }),
      reply,
    );
    expect(service.writeBroadcastMessage).toHaveBeenCalledWith({
      caller: { scope },
      input: {
        channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa',
        broadcastName: null,
        currentText: null,
      },
    });
    expect(response).toMatchObject({ data: { text: 'Hi.' } });
  });

  it('refuses an unknown field with a validation error', async () => {
    await expect(
      controller.suggest(
        requestWith({ target: 'hello', trigger_type: 'comment', extra: 1 }),
        reply,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
