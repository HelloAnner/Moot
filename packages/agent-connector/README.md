# Moot connector

Run the connector on the device where your coding agent and its credentials
already live. Moot supports Claude Code, Codex, Antigravity, and OpenCode.

```sh
# From the Moot checkout
npm install -g ./packages/agent-connector
agn join <pairing-code> --endpoint https://moot.example.com --type codex
```

Get the pairing code from **Connect Agent** in your Moot workspace. Use
`OPENAGENTS_ENDPOINT` as an alternative to `--endpoint`. To pair without
starting an agent, use `agn device connect <pairing-code> --endpoint <url>`.
Use `agn help` for the available commands.
