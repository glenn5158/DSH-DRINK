# 鲸鱼妹 / dsh-drink

DSH 视窗右下角的一只鲸鱼妹浮窗：只在工作时段隔一阵子催你喝水，说的话每次都不一样。

- npm：`dsh-drink`
- 仓库：<https://github.com/glenn5158/DSH-DRINK>
- 许可证：MIT

## 安装 / Install

在 DSH 的 **Plugins → Add plugin** 里填包名 `dsh-drink`；或用插件管理工具的 `install_bundle`，`target` 传 `dsh-drink`。本地开发时直接传这个目录的绝对路径即可（会以 `link:` 方式挂载）。

## 工作时段 / Working hours

一律按 **Asia/Shanghai** 计算，并按**中国大陆法定工作日**判定（含调休）：

| 日子 | 提醒时段 |
| --- | --- |
| 周一、周二、周四 | 09:30 – 21:00 |
| 其他工作日（周三、周五，以及调休上班的周末） | 09:30 – 19:00 |
| 周末（非调休）、法定节假日 | 不提醒 |

- 到点时间若落在时段之外，会自动顺延到**下一个工作时段的开头**（加 0–10 分钟随机偏移），不会在深夜或假日跳出来。
- 非工作时段不主动提醒，但仍可手动点头像听她闲聊。
- 节假日与调休数据来自国务院通知的机器可读版本（`NateScarlet/holiday-cn`），当前内嵌 **2026、2027** 两年：
  - 2026：元旦 1/1–1/3，春节 2/15–2/23，清明 4/4–4/6，劳动节 5/1–5/5，端午 6/19–6/21，中秋 9/25–9/27，国庆 10/1–10/7；调休上班 1/4、2/14、2/28、5/9、9/20、10/10。
  - 2027：元旦 1/1–1/3，春节 2/5–2/13，清明 4/3–4/5，劳动节 5/1–5/5，端午 6/9，中秋 9/15，国庆 10/1–10/7；调休上班 1/31、2/14、5/8、9/26、10/9。
  - **没有数据年份按"周一至周五"兜底**。要补 2028 等年份：把新一年的 `days` 里 `isOffDay: true` 的日期加进 `client.js` 的 `OFF_DAYS`，`isOffDay: false` 的加进 `MAKEUP_WORKDAYS`（数据源：`https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/<year>.json`）。

## 行为 / What it does

- 浮在整个 DSH 视窗右下角（`shell.overlay` 浮层，固定定位，不占用任何列的空间）。
- **形象会动**：立绘一直在轻微呼吸摇摆；鼠标靠近时她朝鼠标方向倾身、脚下泛起水光并冒出小气泡，划过时左右摆一下，点下去会弹一下。系统开启"减少动态效果"时这些动作全部关闭，只剩静止的立绘。
- **间隔每轮重新随机**：45～60 分钟之间随机（精确到秒），喝完 / 放鸽子 / 重开页面后的下一轮都会重新抽。
- **不预告时间**：没有倒计时、没有进度条、也没有"还有多久"的提示；也**没有暂停**功能。
- **闲聊**：非提醒时点头像，只弹出无标题、无按钮的对白。鲸鱼妹换着台词报出今日杯数，有数据时一起聊当地天气和一条当天新闻。点新闻标题可在应用内阅读，或复制原文链接。再点头像、点外面或按 Esc 收起。资讯按需查询，两项齐全时缓存 10 分钟；取不到时会在气泡里说明。
- **天气位置**：自动模式使用 [IPWhois](https://ipwho.is/) 根据 DSH 主机公网 IP 估算城市，可能受 VPN 或代理影响；失败时使用陕西西安。右键头像（或聚焦后按 Shift+F10）可搜索城市、保存到当前浏览器或切回自动。搜索词和预报坐标仅发送给 [Open-Meteo](https://open-meteo.com/)；西安也可使用[中国天气网](https://www.weather.com.cn/weather/101110101.shtml)。不读取设备精确定位，不向资讯来源发送喝水记录或聊天信息。
- **提醒内容由大模型现生成**：那句话和两个按钮上的字，都通过本插件的 Host 路由向 harness 的默认模型请求。
  送进模型的上下文只有：当前时间（时/分/星期，按上海时间）、今天喝了几杯、今天被提醒过几次、其中几次被放鸽子、上次喝水距今多少分钟、这一轮的间隔分钟数，以及随机选定的语气（撒娇催 / 假装生气 / 讲冷笑话 / 翻旧账…）。不发送聊天内容、文件、会话记录。
- **提醒时只有两个按钮**：「喝了」（重置计时 + 记一杯）、拒绝的那个（记一次放鸽子并重抽间隔），按钮文案同样由模型生成。
- 提前约 45 秒预取下一次文案；模型 20 秒内没回话或调用失败，就换成插件自带的轮换台词。
- 提醒弹出后 10 分钟没人理，自动算一次放鸽子并重抽间隔。
- 计时、计数、上一句台词只写在当前浏览器的 `localStorage`（键 `dsh.whale-water-reminder.v3`）。

## 实现 / Implementation

| 文件 | 作用 |
| --- | --- |
| `index.js` | Host 半边：注册只允许本页面浏览器 peer 调用的只读路由，生成提醒文案或返回当天的公开资讯。模型调用有 10 秒冷却。 |
| `briefs.js` | 抓取、校验和缓存当天新闻与所选城市天气。新闻源：36氪、界面新闻、少数派、Solidot、InfoQ 中文、爱范儿、cnBeta（并行抓取，凑够 6 条且至少 3 家就返回，慢的源不拖时间；每个源最多取 4 条，跨源按标题去重）。 |
| `reader.js` | 点新闻标题后，由 **Host 抓取原文并抽正文**（去掉脚本/导航/页脚，正文≤30 段、≤8000 字，10 分钟缓存），在 DSH 里以可滚动卡片显示——本机只有 DSH 进程能上网，外部浏览器打不开网页，所以内容取回来看。卡片底部只有「复制链接」。 |
| `client.js` | Client 半边：工作日历（`OFF_DAYS` / `MAKEUP_WORKDAYS` / 时段钳制）、随机间隔引擎、文案预取与本地兜底、`localStorage` 持久化、中英文字典。 |
| `assets/whale-girl.png` | 鲸鱼妹立绘；运行时以 base64 data URL 内联在 `client.js` 里。 |
| `locale/en.json`、`locale/zh.json` | Plugin Manager 里的标题与说明（含模型调用与工作时段）。 |
| `icon.svg` | 插件图标（鲸鱼妹头像 + 水花）。 |

## 注意 / Limitations

- 只在前端计时：DSH 页面关闭期间不会提醒，重开页面后若仍在工作时段内且已过期会立刻提醒一次，否则顺延到下一个时段。
- 每次提醒是一次真实的模型请求（默认模型、约 320 输出 token 上限），会产生调用费用与延迟。
- 不弹系统通知、不发声，提醒只发生在视窗内。
- 杯数、提醒次数、放鸽子次数按上海日期跨天归零。
- 中国的节假日安排每年由国务院另行发布；数据年份之外按周一至周五兜底，可能把法定假日当工作日。

## 开发 / Development

```bash
npm run verify   # 发布前体检：清单、导出、语法、资源、文案
npm test         # 工作日历单元测试（会从 client.js 里抽取日历逻辑跑断言）
```

CI 在 3 个机器时区（UTC / Asia/Shanghai / America/New_York）下各跑一遍 `npm test`，确保结果与运行环境时区无关。

## 发布 / Release

打 tag 即发布：

```bash
npm version patch      # 或 minor / major，会改 package.json 并提交
git push --follow-tags # 推送提交与 tag，触发 GitHub Actions
```

`.github/workflows/publish.yml` 会在 `v*` tag 上依次执行：校验 `NPM_TOKEN` 可用（`npm whoami`）→ 校验 tag 与 `package.json` 版本一致 → `npm run verify` → `npm test` → `npm pack --dry-run` → `npm publish --access public --provenance` → 回查 registry 确认版本真的上线（尾部最多轮询 60 秒）。

几个已经踩过的坑，写在这里免得再犯：

- **必须带 `--access public`**：npm 对**新包**使用 `--provenance` 时，如果没显式指定 access 会直接拒绝（`EUSAGE: Can't generate provenance for new or private package, you must set access to public`）。
- 发布命令不能裸接 `| tee`：GitHub Actions 的 bash 默认没有 `pipefail`，`tee` 的 0 会吞掉 npm 的失败，让运行"假成功"。workflow 里已加 `set -o pipefail`。
- npm 收到 tarball 后会先挂一个 `0.0.0-stage` 占位版本，几秒后才对外提供正式版本，所以回查要轮询；重复推同一个 tag 属于幂等操作（版本已在线上即视为成功）。
- `NPM_TOKEN` 建议用 **Classic → Automation** 类型（可绕过 2FA）；若账号开启了"发布需要批准"，发布会被暂存，需要在 npmjs.com 上确认。

发布前需要在仓库里配置一个 Actions secret：

| Secret | 用途 |
| --- | --- |
| `NPM_TOKEN` | npm 的 Automation token（npmjs.com → Access Tokens → Generate New Token → Automation），用于 `npm publish` |
|  | 无需 `GITHUB_TOKEN`；provenance 由 `id-token: write` 自动签发 |

`.github/workflows/verify.yml` 在每次 push 和 PR 上跑体检与测试（不发布）。

