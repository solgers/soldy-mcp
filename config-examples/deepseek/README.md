# Soldy for DeepSeek Harness

This [DeepSeek Harness bundle](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.md)
connects the web profile to Soldy through a local stdio process. Install the
Soldy command on the computer running the `dsh` CLI and make sure `soldy-mcp`
is on its `PATH`.

```sh
npm install --global @soldy_ai/mcp@0.8.5
```

Run these commands from the root of your [soldy-mcp checkout](https://github.com/solgers/soldy-mcp).
Keep the checkout in place while the bundle is linked.

```sh
dsh plugin --profile web add ./config-examples/deepseek
dsh web
```

Sign in on the Soldy website if prompted. Ask DeepSeek to list tools starting
with `mcp__soldy__` without calling them. For a read-only check, ask it to
list video ad templates with `mcp__soldy__list_video_ad_templates`. Image
and video generation spends Soldy credits.

To remove the bundle, run `dsh plugin --profile web remove @soldy_ai/dsh-soldy`
and restart the profile.

## Community discovery

Once this folder is on the public default branch, follow
[DeepSeek's discovery instructions](https://github.com/deepseek-ai/deepseek-harness#community-and-support)
and add the [`dsh-plugin` GitHub topic](https://github.com/topics/dsh-plugin)
to `solgers/soldy-mcp`. Keep the other topics. Verify that
[`repo:solgers/soldy-mcp topic:dsh-plugin`](https://github.com/search?q=repo%3Asolgers%2Fsoldy-mcp+topic%3Adsh-plugin&type=repositories)
finds the repository. The keyword in `package.json` alone does not set the
repository topic.
