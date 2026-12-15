# Soldy briefs for NanoClaw

Use Claude Code on the host to check a Soldy workspace and draft a product
shoot brief for review. Only the operator needs a Soldy connection. This
workflow gives no Soldy tools or credentials to the group's agents.

## Try the community contribution locally

From the root of the soldy-mcp checkout, copy [add-soldy-brief](add-soldy-brief/SKILL.md) into a
fresh clone of the [community marketplace](https://github.com/nanocoai/nanoclaw-community-skills).

```sh
community=$(mktemp -d)
git clone https://github.com/nanocoai/nanoclaw-community-skills.git "$community"
cp -R config-examples/nanoclaw/add-soldy-brief "$community/plugins/nanoclaw-community-skills/skills/"
cd "$community"
claude plugin validate ./plugins/nanoclaw-community-skills
claude --plugin-dir ./plugins/nanoclaw-community-skills
```

1. Run `/nanoclaw-community-skills:add-soldy-brief` and request a connection
   check. Approve the local project configuration and browser sign-in if
   needed. Verify the workspace privately and stop.
2. Try “Compare two templates for a canvas tote for commuters. Show the
   shoulder strap and inside pocket. Draft only.” Check the template names
   against the catalog. No message, upload or generation should be sent.
3. If you added a temporary local entry, remove it from the same checkout
   with `claude mcp remove soldy --scope local`. Leave existing entries intact.

For [community review](https://github.com/nanocoai/nanoclaw-community-skills/blob/main/CONTRIBUTING.md),
submit just the new skill folder to `main` and describe which checks ran.
This contribution is independent of the NanoClaw agent template catalog.
