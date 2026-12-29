# Codex 自动续跑

[English](README.md) | [更新日志](CHANGELOG.md) | [MIT 许可证](LICENSE)

作者 **P0me1oo**。这是一个 [Paseo](https://paseo.sh) 插件，可为每个 Codex 对话单独开启。对话因额度耗尽中断后，插件会等 [Magpie](https://github.com/yetone/magpie) 检测到可用额度，再向原对话发送 **继续**。新一轮会沿用对话的权限，可能消耗额度或调用工具。

![侧栏显示等待额度重置中，输入框上方显示预计续跑时间](assets/quota-zh-CN.png)

## 在 Paseo 主机上安装

1. 准备 Linux、Git 和 npm。Paseo 客户端和后台需为 0.22.4 或更高版本，本机套接字连接已在 0.22.4 验证。
2. 以运行 Paseo 的用户身份为 Codex 配置 Magpie。运行 `magpie quota codex --json` 确认能看到 Codex 额度窗口。输出可能含账号信息，请勿公开粘贴。
3. 在 Paseo 设置中启用插件。后台插件能以 Paseo 进程的权限运行，请先检查源码。在插件安装来源中填写 `git:P0me1oo/paseo-auto-resume`，或运行以下命令。

```bash
paseo plugin add git:P0me1oo/paseo-auto-resume
paseo plugin ls paseo-auto-resume
```

Paseo 会用 npm 安装锁定的运行依赖并编译插件。状态显示 `running` 即安装成功。如果你已有本地源码，请使用下方的本地安装方式。同一主机只保留一份安装，避免重复发送。

## 使用

打开已有的 Codex 对话，点击输入框上方的“自动续跑”。默认关闭。开启时会检查上一轮，如果上一轮因额度问题中断且已有可用额度，可能立即发送“继续”。

| 界面显示 | 含义 |
| --- | --- |
| 续跑已开 | 当前对话遇到额度中断后会检查可用额度。 |
| 08:30 续跑 | 预计在设备当地时间 08:30 检查。额度提前恢复时可以提前续跑。 |
| 等待额度重置中 | 该工作区至少有一个对话正在等待。侧栏标记不改变 Paseo 原生分组。 |
| 续跑等待确认 | 请先检查最近一轮和 Magpie 状态，再手动继续。 |

再次点击可关闭开关。手动发消息或归档也会取消原等待任务。等待期间可以关闭客户端，Paseo 后台需要保持运行。

## 运行方式

- 每个账号取已耗尽窗口中最晚的重置时间，再从所有账号中取最早的恢复时间。到时额外等待 3 秒再检查，仍无可用额度时可按新的时间继续等待。
- 仅在有需要时监听 Magpie 本地额度缓存，接受已知账号的新读数。插件不会使用重置卡。账号路由由 Magpie 决定，有额度的账号不一定适用于当前模型。
- 发送前复核会话，跳过运行中、已归档或等待审批的会话，并限制连续发送。发送前先移除等待记录，若此时中断，请查看对话后再决定是否手动继续。

详见[数据访问与限制](OVERVIEW.zh-CN.md#数据访问与限制)。插件从 `$PASEO_HOME/worker-owner-endpoint.json` 读取本机连接地址，等待记录保存在 `$PASEO_HOME/plugin-data/paseo-auto-resume/jobs.json`。默认目录为 `~/.paseo`。Magpie 缓存路径是 `$XDG_CONFIG_HOME/magpie/quotas.json`，默认使用 `~/.config/magpie/quotas.json`。

## 常见问题

- **未找到 Magpie**。确保 `~/.local/bin/magpie` 可执行，或将所在目录的绝对路径加入 Paseo 后台进程的 PATH。仅配置终端别名无效。
- **本机套接字不可用**。检查所在主机和 Paseo 数据目录。定时续跑只通过本机套接字连接。
- **侧栏没有标记**。检查按钮是否显示未来的续跑时间，以及侧栏显示菜单中是否允许展示该标记。单独开启开关不会显示等待状态。
- **没有自动续跑**。查看 `paseo plugin logs paseo-auto-resume` 和 Magpie 状态。正常完成、手动停止和普通网络错误不会触发。解决配置问题后，可关闭再开启以重新检查上一轮。

## 本地开发与安装

在插件目录使用 Node.js 26 和 npm。最后两条命令仅在已启用插件的测试主机执行。

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
paseo plugin install "$PWD"
paseo plugin ls paseo-auto-resume
```

本地改动后使用 `paseo plugin reload paseo-auto-resume` 重载。通过 Git 安装时使用 `paseo plugin update paseo-auto-resume` 更新。卸载前先关闭正在等待的对话开关，再运行 `paseo plugin remove paseo-auto-resume`。
