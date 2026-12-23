# dsh-sysline

![dsh-sysline v1.0.0：输入框下方的三色指标行与右键菜单、点击展开的详情面板、右侧会话面板里的环形仪表盘](docs/preview.png)

在 DSH **输入框下方**实时显示**本机 CPU 占用、内存占用和温度**：三个指标用各自的颜色并排显示，点击整行向上弹出详情面板。右键指标行，可以把它**移到右侧会话面板**，换成三只环形仪表盘；再右键仪表盘可移回输入框下方。

Live CPU, memory and temperature for the DeepSeek Harness composer. A colored status row sits below the input; click it for a detail popover, or right-click it to move the readings into a ring-gauge dashboard in the session side panel.

## 功能 / Features

- **CPU 占用**：两次请求之间的 `node:os.cpus()` 计数差值，与「任务管理器」的口径接近。
- **内存占用**：`os.totalmem()` / `os.freemem()`，百分比与已用 / 可用 GB。
- **温度**：Windows 的 `Win32_PerfFormattedData_Counters_ThermalZoneInformation`（普通权限即可读取），取最热的可读热区；读不到时显示 `—` 并说明原因，不会编造数值。
- 每 1 秒刷新；页面隐藏时暂停轮询，切回页面立刻补一次；鼠标移入整行会提前亮起，点击才展开面板。
- 三个指标各用一种颜色（蓝 = CPU、绿 = 内存、橙 = 温度）；接近阈值（85% / 85°C）时变红，一眼能看出哪项吃紧。
- **点击整行**：三个指标一起变成高亮 chip，并从输入框上方弹出详情面板；再点一次、点空白处或按 `Esc` 收起。
- **右键切换位置**：输入框下方状态行右键 →「移到右侧面板」；右侧仪表盘右键 →「移回输入框下方」。切换后用共享 Toast 确认，可点「撤销」切回。位置保存在 `localStorage`（`dsh-sysline:placement:v1`），刷新后保持不变；默认仍在输入框下方。
- **右侧仪表盘**：CPU / 内存 / 温度三只环形仪表（配色与阈值同状态行），下方是近 3 分钟趋势曲线、CPU 型号与核心数、内存已用 / 总量 / 可用、温度传感器与开机时长，以及更新时间和刷新按钮。两处互斥显示，同一时刻只有一个在页面上。
- 中文 / 英文跟随 DSH 语言设置。

## 截图 / Screenshots

| 输入框下方 · 右键菜单 | 点击整行 · 详情面板 |
| --- | --- |
| ![输入框下方的指标行，右键弹出「移到右侧面板」](docs/screenshot-dock-menu.png) | ![点击指标行后向上弹出的系统状态详情面板](docs/screenshot-detail.png) |

| 右侧会话面板 · 仪表盘 | 仪表盘右键 · 移回输入框下方 |
| --- | --- |
| ![右侧会话面板里的系统状态环形仪表盘、曲线与明细](docs/screenshot-panel.png) | ![在仪表盘上右键弹出「移回输入框下方」](docs/screenshot-panel-menu.png) |

## 数据与隐私 / Data & privacy

- 所有数据都来自 DSH Host 本机进程，唯一的接口是只读的 `GET /api/sysline/stats`，同源短轮询。
- 不联网、不写磁盘、不采集窗口标题、进程名或任何个人信息；返回的字段只有占用率、内存字节数、温度、CPU 型号 / 核心数、开机时长和主机名。
- CPU / 内存直接在 Host 进程里用 `node:os` 读取，没有子进程开销。
- 温度由一个常驻的 `powershell.exe` 每 5 秒读一次热区；**只有在页面轮询状态行时才会启动**，超过 60 秒没有请求会自动退出，不会在后台常驻。
- 右侧仪表盘渲染在 DSH 内置的会话面板（`@deepseek-ai/dsh-client-ui-session-panel`）中，右键菜单使用内置的 `contextMenus` 服务；不依赖 dsh-context 或其他第三方插件，也不读取它们的 DOM。

## 温度读不到？

Windows 是否开放热区由机型和厂商驱动决定：

- 台式机、部分虚拟机 / 云主机、主板未提供 ACPI 热区时，接口会返回空列表，卡片显示 `—`，悬停提示「未找到可读的温度传感器」。
- `MSAcpi_ThermalZoneTemperature` 需要管理员权限，本插件**不使用**它，所以不需要以管理员身份运行 DSH。
- 部分笔记本只在一个或两个热区上报温度（常见为 `THM0`、`TZ01`），卡片取最热的一个。

## 安装 / Install

从 npm 安装到指定 profile（例如桌面端为 `desktop`，Web 端为 `web`）：

```sh
dsh plugin --profile <profile> add dsh-sysline
```

或在 DSH 的 **插件 → 添加插件** 里选择本地目录。卸载后从 profile 移除 `dsh-sysline` 即可。插件市场（dsh-market）收录后会出现在 **插件市场 → 发现**。

从源码本地安装（开发时）：

```text
plugin_manager install_bundle  target = D:\workSpace\dsh-plugin\dsh-sysline
```

## 更新说明 / Changelog

完整版本记录见 [CHANGELOG.md](CHANGELOG.md)。

### 1.0.0

- 新增：在输入框下方的指标行或右侧仪表盘上**右键**，可在「输入框下方」与「右侧会话面板」之间移动 sysline；位置写入 `localStorage`，刷新后保持。
- 新增：右侧会话面板里的「系统状态」仪表盘 section（id `sysline`，order 20，排在「环境」「上下文」之后）——三只环形仪表、近 3 分钟趋势曲线、CPU / 内存 / 温度明细、更新时间与刷新按钮。
- 新增：切换位置后通过宿主共享 Toast 确认，并支持「撤销」。
- 兼容：`contextMenus` 为可选注入，缺失时仍保留状态行与点击详情；不覆盖或修改其他插件的 section。
- 版本号由 `0.1.4` 升级至 `1.0.0`。

## 开发 / Development

- `index.js`：Host 半边，注册 `/api/sysline/stats` 与温度采样器。
- `client.js`：浏览器半边，注册 `conversation.composer.dock`（状态行指标）、`shell.overlay`（向上弹的详情面板）与 `conversation.session.panel.section`（右侧仪表盘，id `sysline`，order 20），并通过 `ctx.contextMenus` 注册 sysline 专属的右键菜单项，`window.__ModuleLoader__` 懒加载。
- `thermal.ps1`：持续输出 `T|热区名|开尔文×10|被动限制` 行的采样脚本，由 Host 常驻拉起。
- 没有构建步骤：改完 `client.js` 后 DSH 的客户端插件热更新会自动生效；改 Host 半边需要重载插件 / 重启 DSH。

## 兼容性 / Compatibility

- Host 半边声明 `inject: ['webServer']`，等宿主把 `webServer` 服务注册好之后才注册路由；客户端半边依赖三个槽位：`conversation.composer.dock`（状态行指标，id `sysline`，order 2）、`shell.overlay`（向上弹的详情面板，id `sysline.panel`，order 120）和 `conversation.session.panel.section`（右侧仪表盘，id `sysline`，order 20）。`contextMenus` 为可选注入：宿主没有该服务时状态行仍可点击展开详情，只是没有右键菜单。位置保存在 `localStorage` 的 `dsh-sysline:placement:v1`（`dock` / `panel`）。配色只读 `--dsw-alias-*` 主题变量。
- 因此它只在 **Web GUI**（DSH 的浏览器界面，桌面端嵌的也是同一个页面）里有意义；纯终端 CLI 没有页面，插件不会加载。
- DSH 大版本升级时，如果服务名或槽位名变了，状态行会先变空、再显示 `—`。**遇到这种情况请先把插件升到最新版**（`0.1.2` 及更早版本用可选的 `ctx.get('webServer')` 读取服务，宿主启动顺序一变就会静默跳过路由注册，也就是 `0.1.3` 修掉的问题）。
- 排查顺序：`GET /api/sysline/stats` 是否 200 → `plugin_manager list_plugins` 里 `dsh-sysline` 是否 `enabled` 且 `active` → `cordis_inspect_query` 看 `conversation.composer.dock` 里 `sysline` 是否还在。

<span></span>

- The Host half declares `inject: ['webServer']`, so it waits for the service before registering the route; the Client half registers `conversation.composer.dock` (the metrics row, id `sysline`, order 2), `shell.overlay` (the detail panel, id `sysline.panel`, order 120) and `conversation.session.panel.section` (the side-panel gauge dashboard, id `sysline`, order 20), and reads only `--dsw-alias-*` theme tokens. Right-click moves the widget between the dock and the side panel; the choice is stored in `localStorage` under `dsh-sysline:placement:v1`. The `contextMenus` service is optional, so the dock row still opens its detail panel on hosts without it.
- The dashboard renders inside DSH's built-in session panel and never depends on `dsh-context` or any other third-party plugin. Its own section id (`sysline`, order 20) sits after the shipped Environment section and dsh-context's section without replacing either.
- Release upgrades may rename services or slots; if the row goes blank, update the plugin first (`0.1.2` and earlier read the service with an optional `ctx.get` and silently skipped the route when the Host started the service later — fixed in `0.1.3`).



[MIT](LICENSE) © 2026 pangh0928
