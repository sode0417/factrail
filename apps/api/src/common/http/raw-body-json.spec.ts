import * as express from 'express';
import * as request from 'supertest';
import { rawBodyJson } from './raw-body-json';

// Express 5 + body-parser 2 の上で、署名検証に使う rawBody が作られることを確かめる
describe('rawBodyJson', () => {
  const app = express();
  app.use(rawBodyJson());
  app.post('/hook', (req, res) => {
    res.json({ raw: req.rawBody ?? null, body: req.body ?? null });
  });

  it('JSON の body を読み、元の文字列を rawBody に残す', async () => {
    const payload = '{"action":"opened","n":1}';
    const res = await request(app)
      .post('/hook')
      .set('Content-Type', 'application/json')
      .send(payload);

    expect(res.status).toBe(200);
    expect(res.body.raw).toBe(payload);
    expect(res.body.body).toEqual({ action: 'opened', n: 1 });
  });

  it('body が無いときは rawBody を作らない（controller 側が 400/500 で止める前提）', async () => {
    const res = await request(app).post('/hook');

    expect(res.status).toBe(200);
    expect(res.body.raw).toBeNull();
  });
});
