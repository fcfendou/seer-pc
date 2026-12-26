# 赛洛奥号（赛尔号怀旧服）· PC 单机版 — 发布说明

> 游戏免费 · 禁倒卖 · 请勿付费购买
> 作者 QQ：1196350641
> 官方仓库：<https://github.com/fcfendou/seer-pc>
> 官方下载：<https://github.com/fcfendou/seer-pc/releases>

## v1.0（客户端版本 20261227-1）

首个公开的开源 PC 单机版发布。

### 游戏与修复

- 完整离线单机：自带 Python 3.12 嵌入式运行时、全部客户端素材、离线单机服务端（页面内 Worker）
  与 Ruffle 引擎，无需安装插件、无需联网。
- 原版 960×560 Flash 画面，使用 Edge / Chrome 应用窗口运行；无 Edge/Chrome 时回退默认浏览器。
- 默认原版客户端路线：建号选涂装 → 选择服务器 → 进入飞船场景与精灵战斗。
- 登录服务器列表含 5 个备注服：
  `1 天马星` / `2 作者QQ1196350641` / `3 游戏免费` / `4 禁倒卖` / `5 请勿付费购买`。
- 存档保存在 `%LOCALAPPDATA%\SeerClassicPC\profile`（单文件 exe）或 `pc\profile`（目录版）。
- 体积优化：移除 68 个无用 `.bak` 备份、移动端旧 Worker 备份与未引用的历史 DLL 版本，
  仅保留 `ServerR.xml` / `dll.xml` 引用的当前资源，运行功能与画面完整保留。
- 新增作者与反倒卖署名：控制台横幅、窗口/控制台标题、页面 `<title>`、exe 元数据、
  登录服务器备注服、说明文档、LICENSE。

### 版权保护与反倒卖

- 新增《免费开源与反倒卖许可协议 v1.0》（LICENSE）：禁止倒卖、付费下载、付费群、付费网盘、
  商业利用、盈利私服、删除署名、冒充原创及规避技术措施；衍生物必须相同许可共享。
- 启动器 `play_pc.py` 新增作者声明/协议校验：LICENSE 或说明文件缺失、被篡改时阻止启动并提示官方仓库。
- 公布官方文件 SHA-256，唯一官方免费渠道为 GitHub Releases；发现倒卖可向作者 QQ 1196350641 举报。

### 下载

| 文件 | 说明 |
| --- | --- |
| `SeerClassic-PC.exe` | 单文件完整版（约 674 MiB，即 `赛洛奥号-PC单机版.exe`），首次启动自动解压到 `%LOCALAPPDATA%\SeerClassicPC\app`，双击即玩 |
| `SeerClassic-PC.zip` | 免解压目录版（约 674 MiB，即 `赛洛奥号-PC单机版.zip`），解压后双击 `启动赛洛奥号.bat` |
| `SHA256SUMS.txt` | 官方文件 SHA-256 校验值 |

SHA-256：

```text
287e441a0225740b9b789d985dbccdd0ac209ae038e7d76136c6ccafe2a1f952  *SeerClassic-PC.exe
9948b3bda268ba2990bea020a83ebb9902486a5a212184ded9af6513fb75dd8e  *SeerClassic-PC.zip
```

> GitHub Releases 附件名不支持中文，附件以 `SeerClassic-PC.exe` / `SeerClassic-PC.zip` 命名，下载后可自行改回中文名。

**游戏免费 · 禁倒卖 · 请勿付费购买**
