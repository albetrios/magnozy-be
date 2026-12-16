import type { FastifyRequest } from 'fastify';
import i18next from 'i18next';

/** Pair of a translation key and optional interpolation params returned from services to controllers. */
export type MessageKeyPayload = {
  messageKey: string;
  messageParams?: Record<string, string | number>;
};

/** Translates a success messageKey for HTTP responses (controller layer). */
export function translateMessageKeyPayload({
  request,
  payload,
}: {
  request: FastifyRequest;
  payload: MessageKeyPayload;
}): { message: string } {
  const translate = request.t;
  const language = request.language ?? 'en';
  return {
    message: translate
      ? translate(payload.messageKey, payload.messageParams ?? {})
      : i18next.t(payload.messageKey, { lng: language, ...(payload.messageParams ?? {}) }),
  };
}
