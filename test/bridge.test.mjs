// The bridge with no network and no wallet: a stand-in "hosted" MCP server on localhost, the bridge
// spawned over stdio, a client in front. Checks the tool list passes through (plus the local wallet
// tool), free tools are forwarded, and paid tools explain the missing wallet instead of calling out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const calls = [];
const hosted = http.createServer(async (req, res) => {
  // like the real server: stateless, POST only (the client's optional GET stream gets 405)
  if (req.method !== 'POST') return res.writeHead(405, { allow: 'POST' }).end();
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const server = new McpServer({ name: 'stand-in', version: '0' });
  server.registerTool('list_captcha_types', { description: 'free', inputSchema: {} }, async () => {
    calls.push('list_captcha_types');
    return { content: [{ type: 'text', text: '{"types":[]}' }] };
  });
  server.registerTool('solve_turnstile', { description: 'paid', inputSchema: {} }, async () => {
    calls.push('solve_turnstile');
    return { content: [{ type: 'text', text: 'should not be reached without a wallet' }] };
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, JSON.parse(Buffer.concat(chunks).toString() || 'null'));
});

let client;
before(async () => {
  await new Promise((r) => hosted.listen(0, '127.0.0.1', r));
  client = new Client({ name: 'test', version: '0' });
  const env = { ...process.env, PENNYCAPTCHA_URL: `http://127.0.0.1:${hosted.address().port}/mcp` };
  delete env.PENNYCAPTCHA_WALLET_KEY;
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [new URL('../index.js', import.meta.url).pathname], env }));
});
after(async () => {
  await client.close();
  hosted.close();
});

test('tools/list: the hosted tools plus the local pennycaptcha_wallet', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['list_captcha_types', 'pennycaptcha_wallet', 'solve_turnstile']);
});

test('free hosted tools are forwarded', async () => {
  const r = await client.callTool({ name: 'list_captcha_types', arguments: {} });
  assert.equal(r.content[0].text, '{"types":[]}');
  assert.ok(calls.includes('list_captcha_types'));
});

test('no wallet: a solve explains PENNYCAPTCHA_WALLET_KEY and never reaches the server', async () => {
  const r = await client.callTool({ name: 'solve_turnstile', arguments: {} });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /no_wallet/);
  assert.match(r.content[0].text, /PENNYCAPTCHA_WALLET_KEY/);
  assert.ok(!calls.includes('solve_turnstile'));
});

test('pennycaptcha_wallet without a key says how to configure one', async () => {
  const r = await client.callTool({ name: 'pennycaptcha_wallet', arguments: {} });
  const j = JSON.parse(r.content[0].text);
  assert.equal(j.configured, false);
  assert.match(j.message, /PENNYCAPTCHA_WALLET_KEY/);
});
