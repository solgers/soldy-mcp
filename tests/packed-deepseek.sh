#!/usr/bin/env bash
# Build and exercise the actual DSH archive without using a real Soldy account.
set -euo pipefail
cd "$(dirname "$0")/.."
out=${1:?Pass an existing output directory}
out=$(cd "$out" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
bun run build
bun pm pack --destination "$work" >/dev/null
archive="$work/$(node -p "'soldy_ai-cli-' + require('./package.json').version + '.tgz'")"
cd "$work"
tar -xzf "$archive"

# Install the harness outside the checkout so no local CLI or profile is reused.
export DSH_HOME="$work/home"
npm install --no-audit --no-fund --prefix "$work" "$archive" @deepseek-ai/dsh@0.2.2-rc.5 pnpm@10.28.0 \
  yaml@2.8.3 @modelcontextprotocol/sdk@1.29.0
export PATH="$work/node_modules/.bin:$PATH"
dsh plugin --profile web add "$archive"
dsh --profile web --dump-config > "$work/profile.yml"
grep -Fq -- '@soldy_ai/cli@' "$work/profile.yml"

# Verify the packed command reaches the customer tool list without a paid call.
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { parse } from 'yaml'
const pkg = JSON.parse(readFileSync('package/package.json', 'utf8'))
assert.equal(pkg.name, '@soldy_ai/cli')
assert.equal(pkg.publishConfig.access, 'public')
assert.ok(!pkg.private)
assert.equal(pkg.dsh.bundle.patch, './config-examples/deepseek/cordis.patch.yml')
const [layer] = parse(readFileSync('package/' + pkg.dsh.bundle.patch, 'utf8'))
const [client] = layer.insert
assert.equal(client.name, '@deepseek-ai/dsh-mcp-client')
const { command, args, serverName, transport } = client.config
assert.equal(serverName, 'soldy')
assert.equal(transport, 'stdio')
assert.equal(command, 'npx')
assert.equal(args.length, 3)
assert.equal(args[0], '--yes')
assert.equal(args[1], pkg.name + "@" + pkg.version)
assert.equal(args[2], 'mcp')
const mcp = new Client({ name: 'dsh-smoke', version: '1' })
try {
  await mcp.connect(new StdioClientTransport({
    command, args,
    env: { PATH: process.env.PATH, HOME: process.cwd(), SOLDY_API_KEY: 'sk_local_test_fixture' },
  }), { timeout: 120000 })
  const { tools } = await mcp.listTools()
  const names = tools.map(tool => tool.name)
  assert.ok(names.includes('get_marketing_templates'))
  assert.ok(!names.includes('list_candidates'))
  console.log('Discovered', names.length, 'customer tools')
} finally {
  await mcp.close()
}
JS
cp "$archive" "$out/"
