# 施工记录与已试错清单

## 核对结论

| 问题 | 结论 |
| --- | --- |
| `build_network.mjs` 不带参数会报 Usage 并退出 2 | 官方脚本必须传 `.hocon`。用 `npm run build` / `npm run check`，不改 `tools/` |
| 构建脚本依赖 `../templates/`，仓库里没有 | 从官方仓库原样补入 `templates/` 的两个文件 |
| `check_partner.mjs http://…/` 报错 | 官方脚本只接受网络 URL，要写成 `http://…/yui_deck` |
| bridge 对 `*` 开放，与访客存储同源 | 共享读取只返回公开示例，不返回访客辩题和日志。`tests/actions.test.mjs` 有防回归检查 |
| `ui.js` 发消息时不传 `sly_data` | 启动后写入 `engine.slyData`，由 runtime 按已发布规则过滤。New chat 会清空，所以点击后重新写入 |
| `engine.requestConsent` 在没有 `onConsent` 时默认放行 | `boot()` 之后立即接上自己的授权卡，`js/consent.js` 只认精确的 `"allow"` |
| closed 策略下任意外部 URL 不能 live 调用 | 可以体检，不能调用，页面会明说。没有改成 open 策略 |
| 每条消息只有 90 秒 | 不启用 `cruse`，少发提示词。构建会因此给 1 条 WARNING，属预期 |
| 回放中途开始 live，旧回放收尾会改到 live 状态 | 谁中止回放谁负责收尾，回放自身只退出 |
| runtime 每轮结束会还原输入框占位符 | 用 `MutationObserver` 换回来，不改 runtime |
| 伙伴 manifest 可把网络文件指向另一域名，runtime 不再询问 | `js/fetch-guard.js` 包住页面的 `fetch`，只放行本站、模型路由和本条消息获准的站，伙伴请求禁止重定向 |
| 伙伴再叫第三方站或 MCP 时，页面拿不到真实载荷和适用规则 | 一律拒绝，不显示不准确的授权卡 |
| runtime 在 localhost 把含 Key 的配置写进 Cookie | `js/key-cookie.js` 写入后立即删除，刷新前也删 |
| 模型校验是异步的，连按两次 Enter 会起两轮 | 页面先丢弃 3 秒内的重复发送，`LiveDeck.streamTurn` 再兜底拒绝 |
| 多标签页会互相覆盖锁定记录 | 保存前重读并合并，用 Web Locks 串行 |

**仍然存在的边界：** 伙伴的 bridge 页在它自己的 iframe 里运行，它发的请求页面拦不住。实测 Counterweight Guard 会加载 Cloudflare 统计脚本。

## 上线后要复查

- 用真实 OpenRouter Key 跑一次 `check_site.mjs`，确认 P2 `page.model`。
- 免费模型能否在 90 秒内跑完三个角色。太慢就换 Balanced。
- `MODEL_PRESETS` 的三个模型 ID 以 OpenRouter 当时的列表为准，下架就换 `js/presets.js`。
- 三个伙伴站由别人维护，提交前重跑 `check_partner.mjs`。
