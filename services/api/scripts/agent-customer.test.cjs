const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { MiniCustomerServiceController } = require('../dist/modules/customer-service/mini-customer-service.controller');
const { CustomerServiceController } = require('../dist/modules/customer-service/customer-service.controller');
const { AgentCustomerService } = require('../dist/modules/customer-service/agent-customer.service');
const { MiniAuthGuard } = require('../dist/modules/auth/mini-auth.guard');
const context = (req) => ({ switchToHttp: () => ({ getRequest: () => req }) });
test('routes declare authentication and permission guards', () => {
  const miniGuards = Reflect.getMetadata('__guards__', MiniCustomerServiceController.prototype.chat) || [];
  assert.ok(miniGuards.includes(MiniAuthGuard));
  const adminGuards = Reflect.getMetadata('__guards__', CustomerServiceController) || [];
  assert.deepEqual(adminGuards.map((g) => g.name), ['AdminAuthGuard', 'AdminPermissionGuard']);
  const method = CustomerServiceController.prototype.checkAgentConnection;
  const metadata = Reflect.getMetadataKeys(method).map((k) => Reflect.getMetadata(k, method));
  assert.ok(metadata.flat(Infinity).includes('customer_service.write'));
});
test('mini guard rejects missing or invalid bearer and attaches verified identity', () => {
  const guard = new MiniAuthGuard({ verifyAccessToken(token) { if (token !== 'valid') throw Error('bad'); return { sub: 'u1' }; } });
  assert.throws(() => guard.canActivate(context({ headers: {} })), (e) => e.getStatus() === 401);
  assert.throws(() => guard.canActivate(context({ headers: { authorization: 'Bearer bad' } })), (e) => e.getStatus() === 401);
  const req = { headers: { authorization: 'Bearer valid' } };
  assert.equal(guard.canActivate(context(req)), true);
  assert.equal(req.miniAuth.sub, 'u1');
});
test('chat controller passes only authenticated sub and wraps result', async () => {
  const calls = [];
  const controller = new MiniCustomerServiceController({}, { answer: async (...args) => { calls.push(args); return { kind: 'ambiguous' }; } });
  await assert.rejects(controller.chat({}, { question: 'q' }), (e) => e.getStatus() === 401);
  const body = { question: 'q' };
  assert.deepEqual(await controller.chat({ miniAuth: { sub: 'u1' } }, body), { code: 0, message: 'ok', data: { kind: 'ambiguous' } });
  assert.deepEqual(calls, [['u1', body]]);
});
test('service validates input and allows immediate clarification after ambiguity', async () => {
  const svc = new AgentCustomerService();
  const calls = [];
  svc.server = { answer: async (...args) => { calls.push(args); return { kind: 'ambiguous', candidates: [] }; }, close: async () => {} };
  await assert.rejects(svc.answer('u1', { question: ' ' }), (e) => e.getStatus() === 400);
  await assert.rejects(svc.answer('u1', { question: 'x'.repeat(201) }), (e) => e.getStatus() === 400);
  await svc.answer('u1', { question: 'q' });
  await svc.answer('u1', { question: 'q', productId: 'P-71128' });
  assert.equal(calls.length, 2);
  assert.equal(calls[1][0].productId, 'P-71128');
  assert.equal(calls[1][1].userId, 'u1');
  await svc.onModuleDestroy();
});
test('service blocks concurrent calls and sanitizes upstream errors', async () => {
  const svc = new AgentCustomerService();
  let reject;
  svc.server = { answer: () => new Promise((_, r) => { reject = r; }), close: async () => {}, checkConnection: async () => { throw Error('secret'); } };
  const first = svc.answer('u1', { question: 'q' });
  await assert.rejects(svc.answer('u1', { question: 'q' }), (e) => e.getStatus() === 429);
  reject(Error('secret'));
  await assert.rejects(first, (e) => e.getStatus() === 503 && !e.message.includes('secret'));
  await assert.rejects(svc.checkConnection(), (e) => e.getStatus() === 503 && !e.message.includes('secret'));
  await svc.onModuleDestroy();
});
test('mini chat HTTP route enforces bearer guard before calling service', async () => {
  const { Module } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { CustomerServiceService } = require('../dist/modules/customer-service/customer-service.service');
  const { AuthTokenService } = require('../dist/modules/auth/auth-token.service');
  const calls = [];
  class TestModule {}
  Module({
    controllers: [MiniCustomerServiceController],
    providers: [
      { provide: CustomerServiceService, useValue: {} },
      { provide: AgentCustomerService, useValue: { answer: async (...args) => { calls.push(args); return { kind: 'ambiguous', candidates: [] }; } } },
      { provide: AuthTokenService, useValue: { verifyAccessToken: (token) => { if (token !== 'valid') throw Error('bad'); return { sub: 'u1' }; } } },
      MiniAuthGuard,
    ],
  })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  try {
    await app.listen(0, '127.0.0.1');
    const url = `http://127.0.0.1:${app.getHttpServer().address().port}/mini/customer-service/chat`;
    const send = (authorization) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) }, body: JSON.stringify({ question: 'q' }) });
    assert.equal((await send()).status, 401);
    assert.equal((await send('Bearer bad')).status, 401);
    assert.equal(calls.length, 0);
    const response = await send('Bearer valid');
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { code: 0, message: 'ok', data: { kind: 'ambiguous', candidates: [] } });
    assert.deepEqual(calls, [['u1', { question: 'q' }]]);
  } finally {
    await app.close();
  }
});

test('客服服务使用百炼检索和 DeepSeek 回答，数据库检查不调用模型', async (t) => {
  const { createRequire } = require('node:module');
  const agentRequire = createRequire(require.resolve('@playmate/agent/server'));
  const { Pool } = agentRequire('pg');
  const settings = {
    PGVECTOR_URL: 'postgresql://localhost/isolated',
    DEEPSEEK_BASE_URL: 'https://chat.invalid/v1',
    DEEPSEEK_API_KEY: 'mock-chat',
    AGENT_EMBEDDING_URL: 'https://embed.invalid/v1',
    AGENT_EMBEDDING_MODEL: 'text-embedding-v4',
    AGENT_EMBEDDING_DIMENSIONS: '1024',
    AGENT_EMBEDDING_KEY: 'mock-embed',
    AGENT_RERANK_URL: ''
  };
  for (const [name, value] of Object.entries(settings)) {
    const before = process.env[name];
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
    process.env[name] = value;
  }
  t.mock.method(Pool.prototype, 'query', async (sql) => {
    if (sql.includes('current_database')) return { rows: [{ database: 'isolated', db_user: 'reader', similarity: 1 }] };
    if (sql.includes('count(*)')) return { rows: [{ count: '1' }] };
    return { rows: [{ id: 'policy#0', document_id: 'policy', chunk_index: 0, source: 'manual:public',
      tags: [], updated_at: 1, title: '申请退款', text: '联系客服核实', score: 0.96 }] };
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push([url, options.headers.Authorization, body]);
    if (url.endsWith('/embeddings')) return Response.json({ data: [{ index: 0, embedding: Array(1024).fill(1) }] });
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '请联系客服核实' } }] });
  });
  const service = new AgentCustomerService();
  t.after(() => service.onModuleDestroy());
  assert.equal((await service.checkConnection()).chunks, 1);
  assert.equal(calls.length, 0);
  const answer = await service.answer('customer', { question: '怎么申请退款？' });
  assert.equal(answer.kind, 'answer');
  assert.equal(answer.product, null);
  assert.equal(calls[0][2].model, 'text-embedding-v4');
  assert.equal(calls[0][2].dimensions, 1024);
  assert.deepEqual(calls.map(([url, auth]) => [url, auth]), [
    ['https://embed.invalid/v1/embeddings', 'Bearer mock-embed'],
    ['https://chat.invalid/v1/chat/completions', 'Bearer mock-chat']
  ]);
  assert.match(JSON.stringify(calls[1][2].messages), /联系客服核实/);
});
