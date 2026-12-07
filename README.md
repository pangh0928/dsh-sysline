# dsh-sysline

![dsh-sysline 状态行截图：CPU、内存、温度三色指标并排，点击后向上弹出详情面板](docs/preview.png)

在 DSH **输入框下方的状态行**里实时显示**本机 CPU 占用、内存占用和温度**：三个指标用各自的颜色并排显示，点击整行高亮并向**上弹出**详情面板（近 3 分钟曲线、CPU 型号与核心数、内存 GB 数、温度传感器和开机时长）。

A compact status-row widget for the DSH composer: live CPU, memory and temperature of the machine running DSH, each with its own color, plus an anchored detail panel on click.

## 功能 / Features

- **CPU 占用**：两次请求之间的 `node:os.cpus()` 计数差值，与「任务管理器」的口径接近。
- **内存占用**：`os.totalmem()` / `os.freemem()`，百分比与已用 / 可用 GB。
- **温度**：Windows 的 `Win32_PerfFormattedData_Counters_ThermalZoneInformation`（普通权限即可读取），取最热的可读热区；读不到时显示 `—` 并说明原因，不会编造数值。
- 每 1 秒刷新；页面隐藏时暂停轮询，切回页面立刻补一次；鼠标移入整行会提前亮起，点击才展开面板。
- 三个指标各用一种颜色（蓝 = CPU、绿 = 内存、橙 = 温度）；接近阈值（85% / 85°C）时变红，一眼能看出哪项吃紧。
- 点击整行：三个指标一起变成高亮 chip，并从输入框上方弹出详情面板；再点一次、点空白处或按 `Esc` 收起。
- 面板里显示近 3 分钟（最多 180 个采样）的三条曲线、CPU 型号 / 核心数、内存 GB、传感器列表和开机时长。
- 中文 / 英文跟随 DSH 语言设置。

## 数据与隐私 / Data & privacy

- 所有数据都来自 DSH Host 本机进程，唯一的接口是只读的 `GET /api/sysline/stats`，同源短轮询。
- 不联网、不写磁盘、不采集窗口标题、进程名或任何个人信息；返回的字段只有占用率、内存字节数、温度、CPU 型号 / 核心数、开机时长和主机名。
- CPU / 内存直接在 Host 进程里用 `node:os` 读取，没有子进程开销。
- 温度由一个常驻的 `powershell.exe` 每 5 秒读一次热区；**只有在页面轮询状态行时才会启动**，超过 60 秒没有请求会自动退出，不会在后台常驻。

## 温度读不到？

Windows 是否开放热区由机型和厂商驱动决定：

- 台式机、部分虚拟机 / 云主机、主板未提供 ACPI 热区时，接口会返回空列表，卡片显示 `—`，悬停提示「未找到可读的温度传感器」。
- `MSAcpi_ThermalZoneTemperature` 需要管理员权限，本插件**不使用**它，所以不需要以管理员身份运行 DSH。
- 部分笔记本只在一个或两个热区上报温度（常见为 `THM0`、`TZ01`），卡片取最热的一个。

## 安装 / Install

这是一个本地目录插件（源码在 GitHub）：

```text
plugin_manager install_bundle  target = D:\workSpace\dsh-plugin\dsh-sysline
```

或把它加进你的 profile 后重启 DSH，用 `plugin_manager` 管理列表确认 `dsh-sysline` 已启用。卸载后用 `remove_bundle` 移除即可。

## 开发 / Development

- `index.js`：Host 半边，注册 `/api/sysline/stats` 与温度采样器。
- `client.js`：浏览器半边，注册 `conversation.composer.dock`（状态行指标）与 `shell.overlay`（向上弹的详情面板），`window.__ModuleLoader__` 懒加载。
- `thermal.ps1`：持续输出 `T|热区名|开尔文×10|被动限制` 行的采样脚本，由 Host 常驻拉起。
- 没有构建步骤：改完 `client.js` 后 DSH 的客户端插件热更新会自动生效；改 Host 半边需要重载插件 / 重启 DSH。

## 兼容性 / Compatibility

- Host 半边声明 `inject: ['webServer']`，等宿主把 `webServer` 服务注册好之后才注册路由；客户端半边依赖两个槽位：`conversation.composer.dock`（状态行指标，order 2）和 `shell.overlay`（向上弹的详情面板，id `sysline.panel`，order 120），配色只读 `--dsw-alias-*` 主题变量。
- 因此它只在 **Web GUI**（DSH 的浏览器界面，桌面端嵌的也是同一个页面）里有意义；纯终端 CLI 没有页面，插件不会加载。
- DSH 大版本升级时，如果服务名或槽位名变了，状态行会先变空、再显示 `—`。**遇到这种情况请先把插件升到最新版**（`0.1.2` 及更早版本用可选的 `ctx.get('webServer')` 读取服务，宿主启动顺序一变就会静默跳过路由注册，也就是 `0.1.3` 修掉的问题）。
- 排查顺序：`GET /api/sysline/stats` 是否 200 → `plugin_manager list_plugins` 里 `dsh-sysline` 是否 `enabled` 且 `active` → `cordis_inspect_query` 看 `conversation.composer.dock` 里 `sysline` 是否还在。

<span></span>

- The Host half declares `inject: ['webServer']`, so it waits for the service before registering the route; the Client half registers two slots, `conversation.composer.dock` (the metrics row) and `shell.overlay` (the detail panel), and reads only `--dsw-alias-*` theme tokens.
- Release upgrades may rename services or slots; if the row goes blank, update the plugin first (`0.1.2` and earlier read the service with an optional `ctx.get` and silently skipped the route when the Host started the service later — fixed in `0.1.3`).



[MIT](LICENSE) © 2026 pangh0928
