#!/usr/bin/env node
// pennycaptcha-mcp: a local stdio MCP server that solves captchas for your agent through
// https://api.pennycaptcha.com/mcp, paying each solve in USDC on Base from your own wallet with x402.
//
// It is a thin bridge: it lists the hosted server's tools and forwards each call, signing the x402
// payment locally (the key never leaves this process). A solve that fails is never charged.
//
// Environment:
//   PENNYCAPTCHA_WALLET_KEY     0x-prefixed private key of a Base wallet holding a little USDC.
//                               Without it the tools are listed and list_captcha_types works, but
//                               solves explain how to set it up.
//   PENNYCAPTCHA_MAX_PER_SOLVE  most one solve may cost, in USD (default 0.02)
//   PENNYCAPTCHA_BUDGET         most this process may spend in total, in USD (default 1.00)
//   PENNYCAPTCHA_NETWORK        base (default) or base-sepolia
//   PENNYCAPTCHA_URL            the hosted server (default https://api.pennycaptcha.com/mcp)
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { wrapMCPClientWithPayment } from '@x402/mcp';
import { x402Client } from '@x402/core/client';
import { registerExactEvmScheme } from '@x402/evm/exact/client';
import { privateKeyToAccount } from 'viem/accounts';
import { createPublicClient, http, erc20Abi, formatUnits } from 'viem';
import { base, baseSepolia } from 'viem/chains';

const { version: VERSION } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const NETWORKS = {
  base: { id: 'eip155:8453', chain: base, usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', label: 'Base' },
  'base-sepolia': { id: 'eip155:84532', chain: baseSepolia, usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', label: 'Base Sepolia' },
};
const USDC_ATOMIC = 1_000_000;

const env = process.env;
const url = new URL(env.PENNYCAPTCHA_URL || 'https://api.pennycaptcha.com/mcp');
const net = NETWORKS[env.PENNYCAPTCHA_NETWORK || 'base'];
if (!net) fatal(`PENNYCAPTCHA_NETWORK must be base or base-sepolia, not "${env.PENNYCAPTCHA_NETWORK}"`);
const maxPerSolve = usdEnv('PENNYCAPTCHA_MAX_PER_SOLVE', 0.02);
const budget = usdEnv('PENNYCAPTCHA_BUDGET', 1);
const rawKey = (env.PENNYCAPTCHA_WALLET_KEY || '').trim();
if (rawKey && !/^0x[0-9a-fA-F]{64}$/.test(rawKey)) fatal('PENNYCAPTCHA_WALLET_KEY must be a 0x-prefixed 64-hex-character private key');
const account = rawKey ? privateKeyToAccount(rawKey) : null;
let spent = 0; // USD paid by this process (reserved when a payment is approved, released if not settled)
const call = new AsyncLocalStorage(); // per tool call: { price } once a payment is approved

function fatal(msg) {
  process.stderr.write(`pennycaptcha-mcp: ${msg}\n`);
  process.exit(1);
}
function usdEnv(name, dflt) {
  if (!env[name]) return dflt;
  const n = Number(env[name]);
  if (!(n > 0)) fatal(`${name} must be a positive number of US dollars`);
  return n;
}
const usd = (atomic) => Number(atomic) / USDC_ATOMIC;
const text = (obj) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] });
const fail = (message, extra = {}) => ({ ...text({ error: extra.error ?? 'error', message, ...extra }), isError: true });

// --- the hosted server, through a paying client -----------------------------------------------------

let remote = null;
async function hosted() {
  if (remote) return remote;
  const mcp = new Client({ name: 'pennycaptcha-mcp', version: VERSION });
  let client = mcp;
  if (account) {
    const pay = new x402Client();
    registerExactEvmScheme(pay, { signer: account, networks: [net.id] });
    client = wrapMCPClientWithPayment(mcp, pay, {
      autoPayment: true,
      // our caps, checked against the price the server asks before anything is signed
      onPaymentRequested: ({ paymentRequired }) => {
        const offer = paymentRequired.accepts.find((a) => a.network === net.id);
        if (!offer) return false;
        const price = usd(offer.amount);
        if (price > maxPerSolve || spent + price > budget) return false;
        spent += price;
        const c = call.getStore();
        if (c) c.price = price;
        return true;
      },
    });
  }
  await client.connect(new StreamableHTTPClientTransport(url));
  remote = client;
  return remote;
}

// --- local tools ------------------------------------------------------------------------------------

const WALLET_TOOL = {
  name: 'pennycaptcha_wallet',
  title: 'pennycaptcha wallet',
  description: 'Free, local. The wallet this server pays from: address, USDC balance, spend caps and what this session has spent. ' +
    'Use it to check funds before solving, or to tell the user which address to fund.',
  inputSchema: { type: 'object', properties: {} },
  annotations: { readOnlyHint: true, openWorldHint: true },
};

async function walletStatus() {
  if (!account) {
    return text({
      configured: false,
      message: 'No wallet configured. Set PENNYCAPTCHA_WALLET_KEY to the private key of a Base wallet holding a little USDC ' +
        '(a few dollars pays for hundreds of solves). See https://github.com/Fiery-Tools/pennycaptcha-mcp#wallet',
    });
  }
  let balance = null;
  try {
    const pc = createPublicClient({ chain: net.chain, transport: http() });
    balance = Number(formatUnits(await pc.readContract({ address: net.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] }), 6));
  } catch { /* RPC down: report the rest */ }
  return text({ configured: true, address: account.address, network: net.label, usdc: balance, maxPerSolveUsd: maxPerSolve, budgetUsd: budget, spentUsd: +spent.toFixed(6) });
}

// --- the stdio server -------------------------------------------------------------------------------

const server = new Server(
  { name: 'pennycaptcha', version: VERSION },
  { capabilities: { tools: {} }, instructions: 'Captcha tokens for agents: call list_captcha_types, then the solve_* tool for the captcha on the page. Each solve costs about half a cent in USDC, charged only when a token comes back.' },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  const { tools } = await (await hosted()).listTools();
  return { tools: [...tools, WALLET_TOOL] };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  if (name === WALLET_TOOL.name) return walletStatus();
  const paid = name.startsWith('solve_');
  if (paid && !account) {
    return fail('No wallet configured, so this solve cannot be paid. Set PENNYCAPTCHA_WALLET_KEY to the private key of a Base wallet ' +
      'holding a little USDC, then restart. See https://github.com/Fiery-Tools/pennycaptcha-mcp#wallet', { error: 'no_wallet' });
  }
  const c = { price: 0 };
  let r;
  try {
    // the paying client takes (name, args); the plain one (no wallet: free tools only) takes { name, arguments }
    r = await call.run(c, async () => (account ? (await hosted()).callTool(name, args) : (await hosted()).callTool({ name, arguments: args })));
  } catch (e) {
    spent -= c.price; // approved but never settled
    const msg = String(e?.message ?? e);
    if (/payment/i.test(msg) && /(declin|abort|reject|refus)/i.test(msg)) {
      return fail(`Not paid: the price is over this server's caps (at most $${maxPerSolve} a solve, $${budget} in total, $${spent.toFixed(4)} spent so far). ` +
        'Raise PENNYCAPTCHA_MAX_PER_SOLVE or PENNYCAPTCHA_BUDGET if this is expected.', { error: 'over_budget' });
    }
    remote = null; // reconnect next time
    return fail(`pennycaptcha: ${msg}`, { error: 'upstream' });
  }
  // a failed solve is not settled: give its reservation back
  if (c.price && !(r.paymentResponse?.transaction && r.paymentResponse.success !== false)) spent -= c.price;
  return { content: r.content, ...(r.isError ? { isError: true } : {}), ...(r.structuredContent ? { structuredContent: r.structuredContent } : {}) };
});

await server.connect(new StdioServerTransport());
