# Soldy for DeepSeek Harness

Connect DeepSeek Harness (DSH) to Soldy to browse ad templates and create product images and videos. This community bundle uses the built-in DSH MCP client. It starts `soldy mcp` from `@soldy_ai/cli@0.9.0` over stdio using `npx`. Keep Node.js and `npx` on the host's PATH. The first launch needs access to npm. You do not need to install Soldy globally.

## Install from npm

Once [the package](https://www.npmjs.com/package/@soldy_ai/cli) is published, choose the profile you use. Install only one copy per profile.

**Desktop** — Open Plugins → Add plugin and enter `@soldy_ai/cli`. Alternatively, launch Desktop once, quit it fully, then use the [Desktop-installed command](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md) and reopen the app.

```sh
dsh plugin --profile desktop add @soldy_ai/cli
```

**Web** — With the DSH CLI and pnpm available, run the following command and restart `dsh web`.

```sh
dsh plugin --profile web add @soldy_ai/cli
```

## Install from a checkout

Run this from a Soldy CLI checkout. The stdio command still requires the published CLI on npm. Replace `web` with `desktop` for the Desktop-installed CLI. Keep the checkout in place while it is linked.

```sh
dsh plugin --profile web add .
```

## Verify and remove

Sign in on the Soldy website when prompted. Ask DSH to list tools starting with `mcp__soldy__` without calling them. For a read-only check, ask it to list video ad templates with `mcp__soldy__get_marketing_templates`. Image and video generation spends Soldy credits.

If startup reports that it cannot find `npx`, check the PATH visible to the host and restart it. If migrating from a manually configured Soldy server, disable that duplicate entry first.

Remove the bundle with `dsh plugin --profile web remove @soldy_ai/cli` or use the Desktop plugin manager. Restart the affected profile.
