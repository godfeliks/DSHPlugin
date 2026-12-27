# 抖音 AI 窗口切换（DSH 插件）

这是一个可以直接安装到 DeepSeek Harness（DSH）的 Host 插件包。它把原来的
`douyin_ai_break.py` 封装为随 DSH 启停的受管后台进程，并保留了完整的窗口联动行为。

## 功能

- AI 开始工作：用 Edge 打开独立抖音窗口；确认窗口出现后，最小化 DSH（AI）窗口。
- AI 需要人工授权：把 DSH 窗口最大化并切到前台，方便点击“允许/拒绝”。
- 授权处理完成：AI 继续工作时，DSH 窗口再次自动最小化。
- AI 完成工作：关闭抖音窗口，并最大化、置前 DSH 窗口。
- 停用插件：通知监控进程优雅退出；它会关闭自己打开的抖音窗口并恢复 DSH 窗口。

## 安装

1. 打开 DSH 的 **插件（Plugins）** 页面。
2. 点击 **添加插件（Add plugin）**，选择本文件夹
   `dsh-plugin-douyin-ai-break`。
3. 启用插件。安装并启用后，监控进程会随 DSH 自动启动，不需要另外打开终端运行 Python 脚本。
4. 不需要时，在插件页面停用该插件即可停止监控。

> 本文件夹只提供打包结果，没有自动写入任何 DSH profile。请在确认要启用自动弹窗后再安装。
> 通过本地目录安装时，DSH 会链接到本文件夹，请保持它的位置不变。

## 运行要求

- Windows 10/11
- Microsoft Edge
- Python 3.10 及以上
- DSH 自带的 Node.js 运行时（用于读取授权日志；通常已随 DSH 安装）

Python 程序只使用标准库，不需要额外执行 `pip install`。

插件会按以下顺序自动寻找 Python：

1. 插件配置里的 `pythonPath`；
2. 环境变量 `DOUYIN_AI_BREAK_PYTHON`；
3. DSH 运行时自带的 Python（`~/.dsh/dsh-runtimes/*/dependencies/python`）；
4. 本机安装的 Python、`VIRTUAL_ENV` / `CONDA_PREFIX`；
5. Windows 上的 `py -3` 启动器或 PATH 中的 Python。

DSH 自带的 Python 或常见安装位置通常已经能被自动找到。如果提示找不到 Python，
可以安装 Python 3，或者在启动 DSH 前设置：

```powershell
$env:DOUYIN_AI_BREAK_PYTHON = "C:\Python313\python.exe"
```

授权状态读取需要带 zstd 支持的 Node.js（22.15+ 或 24+）。DSH 自带运行时通常
已经满足；如果日志提示“无法自动检测人工授权”，可以在 `args` 中通过
`--node-exe` 指定一个 Node 可执行文件，或安装较新的 Node.js。

## 使用说明

- 保持插件启用即可。当 DSH 中的会话开始工作时，插件会自动控制 Edge 和 DSH 窗口。
- 授权期间 DSH 窗口会来到前台；授权完成后它会自动最小化，抖音窗口重新出现。
- 请不要再同时从终端单独运行 `python/douyin_ai_break.py`，否则会出现两个监控进程。
- 如果监控进程异常退出，插件不会自动重启它；停用后重新启用插件（或重启 DSH）即可重新启动。
- 如果插件在 DSH 正常退出时未完成清理，DSH 进程退出事件会写入停止文件，让 Python 进程尝试关闭抖音并恢复窗口；DSH 被强制结束的情况不做保证。
- 首次打开抖音时，需要在独立的 Edge 配置窗口中登录一次，之后会记住登录状态。

## 高级配置（可选）

插件读取 DSH `config` 中的以下字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `pythonPath` | string | 指定 Python 可执行文件路径 |
| `pythonArgs` | string[] | 传给 Python 启动器的前置参数，例如 `["-3"]` |
| `args` | string[] | 追加给 `douyin_ai_break.py` 的命令行参数 |

例如，想静音打开抖音，可以在 profile 的 `cordis.patch.yml` 中为插件行添加配置：

```yaml
- id: douyin-ai-break
  name: '@local/douyin-ai-break'
  config:
    args:
      - --mute-audio
```

本插件没有声明图形化 `Config` 表单；上面的方式是面向高级用户的 profile 配置覆盖。
注意 profile patch 的 `config` 会整体替换插件行原来的配置，需要同时保留的字段要
一起写上。完整命令行参数、浏览器配置目录、独立运行方式等，见 `python/README.md`。

## 文件结构

```text
dsh-plugin-douyin-ai-break/
├─ package.json          DSH bundle 清单
├─ cordis.patch.yml      插入 douyin-ai-break 插件行
├─ index.js              Host 插件：启动、日志、停止监控进程
├─ icon.svg              插件图标
├─ locale/
│  ├─ en.json
│  └─ zh.json
├─ python/
│  ├─ douyin_ai_break.py 原 Python 监控程序
│  ├─ README.md          Python 程序完整使用说明
│  └─ run.cmd            独立运行入口
└─ README.md
```

## English summary

This folder is an installable DSH Host bundle. While enabled, it starts the bundled
`python/douyin_ai_break.py` monitor as a managed child process. The monitor opens
Douyin in a dedicated Edge window while DSH is working, minimizes the DSH window,
brings it forward for manual approval requests, minimizes it again after approval,
and closes Douyin and maximizes DSH when work finishes. Disabling the plugin stops the
monitor through a stop file and restores the DSH window.

Install it from **Plugins > Add plugin** by selecting this folder. Requirements:
Windows 10/11, Microsoft Edge, Python 3.10+, and the Node.js runtime bundled with DSH
(used to read approval audit logs). Set `DOUYIN_AI_BREAK_PYTHON` before starting DSH
if Python cannot be found automatically. Do not also run the Python script manually.
See `python/README.md` for all command-line options.
