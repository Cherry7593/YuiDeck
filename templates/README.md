# Build templates

Unmodified copies from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web)
(`skills/agentify-website/templates/`, commit `2775370`, Apache 2.0, see `runtime/LICENSE.txt`).

`tools/build_network.mjs` reads them: it copies `bridge/action-bridge.html` into `bridge/`, and
compares YuiDeck's partner rules with the ones in `network.hocon`. The placeholders in
`network.hocon` belong to the template. YuiDeck's own network is `yui_deck.hocon`.
