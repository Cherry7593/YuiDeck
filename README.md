# YuiDeck

**Put a decision on the table. Three agents argue it out side by side, and no other site is contacted without your OK.**

YuiDeck is a browser-only app for people facing an everyday choice: quit a job, change how a team works, buy a car. An advocate makes the case for it, a critic attacks it, and a judge scores both and gives a verdict: Go, Revise or Hold. There is no server and no account with us. It is built for the [Open Agentic Web Challenge](https://github.com/cognizant-ai-labs/agentic-web) (MVP Profile 0.3), live at [cherry7593.github.io/YuiDeck](https://cherry7593.github.io/YuiDeck/), and listed in the official directory ([PR #403](https://github.com/cognizant-ai-labs/agentic-web/pull/403)).

## Quick demo

1. Serve the folder (below) and open the page.
2. Press **Try a quick demo**. No key is needed. The replay is labelled as one: it is written in advance and calls no model.
3. Answer the two questions it asks: whether to contact another site, and whether to lock the decision. Try **Decline** or Esc too.
4. Press **Firewall** at the top, then **Simulate leak attempt**.
5. To run real agents, press **Connect with OpenRouter** (free models available), then **Ask my own question**.

## What it does

- **Side-by-side lanes.** Each agent's status, steps, position and score appear as it works.
- **Balance and verdict.** Once a side has scored, one bar weighs the advocate's case strength against the critic's risk severity. The verdict card shows Go, Revise or Hold with the judge's confidence, the top risks and next steps you can tick off.
- **Decision card.** Copy the result as Markdown, or download it as `.md` or as a PNG drawn in your browser. Nothing is uploaded.
- **Outside agents.** Three agent sites are suggested. You can also paste any agent site's address or JSON to have its public files checked. Its code is never run.
- **Consent that fails closed.** A card names the site, the reason, the message and the fields. Only **Allow once** counts. Esc, closing the card, an error or 2 minutes of silence all mean no.
- **Locked decisions.** After you confirm, a decision becomes a record with a SHA-256 fingerprint. It is listed in the **Locked decisions** tab, where **Verify** checks that the record still matches the fingerprint stored with it. Someone who can edit this browser's storage could replace both, so download a copy if it matters. The fingerprint does not prove who made the record.

## Architecture

```mermaid
flowchart LR
  V([You]) --> M[decision_moderator<br/>front agent]
  M --> A[advocate]
  M --> C[critic]
  M --> J[judge]
  A & C & J -->|record_role_position| D[(Deck on the page)]
  M -->|reads, notes| D
  M -->|lock_final_decision| Q{You confirm?} -->|yes| D
  M -->|partner request| K{You allow?} -->|yes, named fields only| P[Outside agent site]
  B[bridge: 3 public reads] -.-> O[Other agent sites]
```

Everything runs in the page: the official runtime (`runtime/`, unmodified) loads `yui_deck.network.json` and sends model requests straight from your browser to the provider you choose.

| Path | What it is |
| --- | --- |
| `yui_deck.hocon` | The agent network's source. `npm run build` writes `yui_deck.network.json` and the discovery files. |
| `agent-manifest.json`, `links.json` | Published manifest, peer policy and links |
| `site-actions.js` | The six actions the agents can call on this page |
| `bridge/bridge-actions.js` | The three reads other sites can call |
| `js/deck-store.js` | State and rules, with no DOM code |
| `js/live.js` | Connects the runtime's events, consent and confirmation to the page |
| `js/privacy.js`, `js/consent.js`, `js/external-agent.js` | Field rules, fail-closed consent, outside-agent checks |
| `js/fetch-guard.js`, `js/key-cookie.js` | The network boundary, and keeping keys out of cookies |
| `js/balance.js`, `js/export-card.js` | The balance of the two scores, and the exported decision card |
| `js/demos.js`, `js/replay.js` | The scripted replays |
| `js/view.js`, `js/tabs.js` | Drawing the deck, and the tabs under it |
| `runtime/`, `tools/`, `templates/` | Copies from the official repository |

## MVP Profile 0.3 compliance

| Requirement | Where |
| --- | --- |
| Front agent and multi-agent graph | `decision_moderator` leads `advocate`, `critic` and `judge` |
| Grounded actions | Reads `get_deck_state`, `get_decision_scorecard`, `get_privacy_audit`; writes `save_decision_note`, `record_role_position` |
| Ask before an irreversible action | `lock_final_decision` needs a confirmation that matches what the dialog showed |
| Peer policy | `closed`, with three exact origins |
| Named `sly_data` fields | `decision_category` and `risk_tolerance` may go to a partner. Four private fields are set to `false`. |
| Callable by other sites | `bridge/`, reads only |

The bridge is open to every site, so its reads return only the published examples and rules. They never return a visitor's question, notes, decisions or log.

## Models and keys

- **OpenRouter** is the default. **Connect with OpenRouter** signs you in with no key to copy and starts on a free model. The **AI model** button in the Live debate column then switches between Fast, Balanced and Deep reasoning.
- **Otari** has its own US and EU sign-in buttons.
- **Anything else** that speaks the OpenAI format works through **Advanced settings**, if it allows browser requests (CORS). Otherwise put a proxy such as LiteLLM in front of it.

## Security and `sly_data`

- The private fields shown on the page are samples. The runtime carries them beside a message and does not put them in a prompt. A partner gets only the fields the published rule names.
- If you type one of the blocked values, or something shaped like an API key, YuiDeck removes it before the message reaches the runtime. A partner request that contains one is refused. This catches exact values only, not reworded ones, so read the message on the card.
- An exported card is built from named fields only and never reads the private ones. Its text goes through the same exact-value filter. The rest of the card is your own decision, so check it before you share it.
- Everything else you type in the chat goes to the AI provider you chose.
- `js/fetch-guard.js` sits under every request the page makes. It allows this site, your AI provider and the partner you just approved, refuses that partner's redirects, and closes again when the message ends. If a partner's agents name a further site, YuiDeck refuses it.
- Your key is stored by the runtime in this browser and sent only to that provider. On `localhost` and `127.0.0.1` the runtime also writes it to a cookie, which YuiDeck deletes straight away. Use a low-limit key for local tests all the same.
- After you allow a partner, your browser also opens that site's bridge page in a hidden frame. That page runs its own scripts and can make its own requests, such as analytics. YuiDeck cannot see or stop those.
- The page sets a Content Security Policy with Trusted Types.
- YuiDeck is a thinking aid. It does not give medical, legal or financial advice.

## Run and verify locally

Needs Node.js 22 or newer. There is nothing to install.

```shell
npm run serve    # http://127.0.0.1:8080/
npm run build    # after editing yui_deck.hocon or agent-manifest.json
npm run check    # published files are valid and up to date
npm test
node tools/check_partner.mjs http://127.0.0.1:8080/yui_deck
```

The official browser check, from a clone of [agentic-web](https://github.com/cognizant-ai-labs/agentic-web):

```shell
node conformance/check_site.mjs http://127.0.0.1:8080/ --local-site
```

**Deploy:** publish the folder as it is on GitHub Pages or any static host. There is no build step, it works under a subpath, and `.nojekyll` keeps `.well-known/` public. Other hosts must send `Access-Control-Allow-Origin: *` on the JSON files.

## 中文快速说明

YuiDeck 是纯浏览器的「方案辩论室」：把一个决定放上桌，正方、反方和裁判三个 Agent 并排辩论，最后给出 Go / Revise / Hold 评分卡。

- **不填 Key 就能看**：点 **Try a quick demo**，或旁边的任意一个示例。回放是预先写好的，页面会明确标注。
- **真实运行**：点 **Connect with OpenRouter** 登录，可用免费模型，然后输入自己的问题。
- **联系外部站点前一定先问你**：只有点「Allow once」才放行，关闭、按 Esc 或不回应都算拒绝。
- **本地运行**：`npm run serve`，打开 http://127.0.0.1:8080/ 。部署时把整个目录发布到 GitHub Pages 即可，无需构建。

## License

YuiDeck is [MIT](LICENSE). `runtime/`, `tools/`, `templates/` and `bridge/action-bridge.html` come from the agentic-web project under Apache 2.0 (`runtime/LICENSE.txt`).
