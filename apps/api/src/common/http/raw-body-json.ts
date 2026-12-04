import { json, Request, RequestHandler } from 'express';

/**
 * JSON の body を読み、元の文字列を req.rawBody にも残すミドルウェア。
 * webhook の署名検証（webhooks.controller.ts）は、この rawBody を使う。
 * main.ts で NestFactory.create(..., { bodyParser: false }) と組み合わせて使う。
 */
export function rawBodyJson(): RequestHandler {
  return json({
    verify: (req: Request, _res, buf: Buffer) => {
      req.rawBody = buf.toString('utf8');
    },
  });
}
