# pennycaptcha MCP server

[![npm](https://img.shields.io/npm/v/pennycaptcha-mcp)](https://www.npmjs.com/package/pennycaptcha-mcp)
[![x402apis](https://x402apis.com/badge/provider/api.pennycaptcha.com.svg)](https://x402apis.com/providers/api.pennycaptcha.com)
[![mcptry](https://mcptry.com/badge/com.pennycaptcha/captcha-solver)](https://mcptry.com/servers/com.pennycaptcha/captcha-solver)

Captcha tokens for AI agents: Cloudflare Turnstile and Google reCAPTCHA (v2, v3 and both
Enterprise versions), from [pennycaptcha](https://pennycaptcha.com). Each solve costs about half a
cent in USDC on Base, paid per call with [x402](https://www.x402.org). There is no account, no API
key and no prepaid balance, and a solve that fails is never charged.

Two ways to connect:

- **This package** (`npx pennycaptcha-mcp`), for any MCP client: a small local server that pays each
  solve from a wallet you give it. Most people want this.
- **The hosted server** (`https://api.pennycaptcha.com/mcp`), for clients that can pay x402 on their
  own.

Listed in the [official MCP registry](https://registry.modelcontextprotocol.io) as
`com.pennycaptcha/captcha-solver`.

## Tools

| Tool | Price | |
|---|---|---|
| `solve_turnstile` | $0.006 | Cloudflare Turnstile; token for `cf-turnstile-response` |
| `solve_recaptcha_v2` | $0.004 | reCAPTCHA v2 checkbox or invisible; token for `g-recaptcha-response` |
| `solve_recaptcha_v2_enterprise` | $0.005 | reCAPTCHA v2 Enterprise (`enterprise.js`) |
| `solve_recaptcha_v3` | $0.005 | reCAPTCHA v3, for a page and action |
| `solve_recaptcha_v3_enterprise` | $0.015 | reCAPTCHA v3 Enterprise |
| `list_captcha_types` | free | Types, prices and the inputs each tool takes |
| `pennycaptcha_wallet` | free | This package only: the paying wallet's address, USDC balance, caps and spend |

Every solve tool takes `websiteURL` (the page showing the captcha) and `websiteKey` (its
`data-sitekey`), plus type-specific options: `action` for v3 and Turnstile, `isInvisible` for
invisible reCAPTCHA, `s` for Enterprise pages with a `data-s`, and an optional `proxy` for reCAPTCHA.
The answer is JSON with `token`, `userAgent` when known (send the form with it) and `solveMs`.
Typical times: v3 about 3 s, Turnstile under 10 s, v2 10 to 20 s.

In our tests Google scored our reCAPTCHA v3 tokens 0.9 out of 1.0.

## Wallet

The package pays from a Base wallet you control. Make one just for this and put a few dollars of USDC
on Base in it ($2 pays for about 400 Turnstile solves). No ETH is needed: x402 payments are signed
authorizations, and the facilitator pays the gas.

Give the package the wallet's private key in `PENNYCAPTCHA_WALLET_KEY`. The key stays on your
machine: the package signs each payment locally and sends only the signature.

Spending is capped, and both caps are checked before anything is signed:

| Variable | Default | |
|---|---|---|
| `PENNYCAPTCHA_WALLET_KEY` | (required to solve) | `0x...` private key of the paying wallet |
| `PENNYCAPTCHA_MAX_PER_SOLVE` | `0.02` | Most one solve may cost, in USD |
| `PENNYCAPTCHA_BUDGET` | `1.00` | Most one run of the server may spend, in USD |
| `PENNYCAPTCHA_NETWORK` | `base` | `base`, or `base-sepolia` for testing with test USDC |

Without a key the tools still list and `list_captcha_types` works; a solve explains what to set.

## Setup

Replace `0xYOUR_WALLET_KEY` with the wallet's private key.

### Claude Code

```bash
claude mcp add pennycaptcha \
  --env PENNYCAPTCHA_WALLET_KEY=0xYOUR_WALLET_KEY \
  -- npx -y pennycaptcha-mcp
```

### Cursor

In `~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project:

```json
{
  "mcpServers": {
    "pennycaptcha": {
      "command": "npx",
      "args": ["-y", "pennycaptcha-mcp"],
      "env": { "PENNYCAPTCHA_WALLET_KEY": "0xYOUR_WALLET_KEY" }
    }
  }
}
```

### Claude Desktop

In `claude_desktop_config.json` (Settings › Developer › Edit Config), the same block as Cursor's
under `"mcpServers"`.

### VS Code

In `.vscode/mcp.json`, or run **MCP: Open User Configuration**:

```json
{
  "servers": {
    "pennycaptcha": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "pennycaptcha-mcp"],
      "env": { "PENNYCAPTCHA_WALLET_KEY": "0xYOUR_WALLET_KEY" }
    }
  }
}
```

### Windsurf

In Cascade's MCP menu, choose **Open MCP config file** and add the same block as Cursor's.

### Codex

In `~/.codex/config.toml`:

```toml
[mcp_servers.pennycaptcha]
command = "npx"
args = ["-y", "pennycaptcha-mcp"]
env = { "PENNYCAPTCHA_WALLET_KEY" = "0xYOUR_WALLET_KEY" }
```

## The hosted server

```
https://api.pennycaptcha.com/mcp
```

Streamable HTTP, stateless, JSON replies, `POST` only. Connecting, `tools/list` and
`list_captcha_types` are free. A solve tool called without payment answers with an error result
carrying x402's `PaymentRequired` (price, address, USDC on Base); pay in `_meta["x402/payment"]` and
call again. The settlement comes back in `_meta["x402/payment-response"]`. A client built on
[`@x402/mcp`](https://www.npmjs.com/package/@x402/mcp) does all of this for you.

## Using a token

Put the token where the page's widget would have: in the form field (`g-recaptcha-response` or
`cf-turnstile-response`), or in the request body or callback the site's JavaScript sends. If the answer has a `userAgent`, send the form with
that user agent. Tokens expire within about two minutes, so solve right before you submit.

## Rules

pennycaptcha is for automation you are allowed to do: testing your own sites, accessibility,
research, and agents acting for a user on sites that permit it. We refuse some targets, and every
paid solve logs the site it was for. Full terms: https://pennycaptcha.com/terms

## The HTTP API underneath

The same solves are plain HTTP routes (`POST https://api.pennycaptcha.com/v1/solve/<type>`), paid
with x402 too: see https://pennycaptcha.com/docs and https://pennycaptcha.com/llms.txt.

## Help

Questions or a captcha type you need: hello@pennycaptcha.com.

## License

MIT. The hosted service is not open source; this package and the docs here are.
