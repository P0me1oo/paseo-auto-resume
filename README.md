# Codex Auto Resume

[简体中文](README.zh-CN.md)  |  [Changelog](CHANGELOG.md)

A [Paseo](https://paseo.sh) plugin by **P0me1oo**. Choose which Codex chats may resume automatically after a quota interruption. The plugin waits for [Magpie](https://github.com/yetone/magpie) to report available quota, then sends **继续** (“Continue”) in the same chat. That new turn can use tools and quota under the chat’s existing permissions.

![Paseo showing the quota wait badge and the scheduled resume time](assets/quota-en.png)

## Install on the Paseo host

1. Use Linux with Paseo 0.22.4 or later, Git and npm. Both the app and daemon need to meet the Paseo minimum. The local socket integration was tested on 0.22.4.
2. Configure Magpie for Codex as the user running the daemon. Check that `magpie quota codex --json` reports your Codex quota windows. The output may contain account details. Keep it private.
3. Enable plugins in Paseo settings. Review the source before trusting the plugin. Backend plugins run with the daemon user’s permissions. In the plugin installer, enter `git:P0me1oo/paseo-auto-resume` or run the following commands once the repository is available.

```bash
paseo plugin add git:P0me1oo/paseo-auto-resume
paseo plugin ls paseo-auto-resume
```

Paseo installs the locked runtime dependencies using npm and compiles the TypeScript entries. Look for `running`. For a local checkout, use the development instructions below instead. Use one installation per host to avoid duplicate follow-ups.

## Use

Open an existing Codex chat. Select **Auto-resume** above the message box. The default is off. If the last turn failed for quota and capacity is already available, enabling it can send the follow-up immediately.

| What you see | What it means |
| --- | --- |
| Auto-resume on | The chat is armed for a quota interruption. |
| Resume at 08:30 | A check is scheduled in device local time. An earlier quota refresh can bring it forward. |
| Waiting for quota reset | At least one chat in this workspace is waiting. The sidebar badge leaves Paseo’s native status group unchanged. |
| Check auto-resume | Review the last turn and Magpie status before continuing manually. |

Select the button again to disable auto-resume. Sending a message yourself or archiving the chat also cancels its pending job. The daemon must keep running while you wait. The client can be closed.

## How it works

- For each account, the latest reset among exhausted windows determines the earliest usable time. The plugin chooses the earliest of those account times and adds three seconds. A new reset time can extend the wait.
- The plugin watches the local Magpie quota cache only while needed. It accepts fresh readings for known accounts. It never requests a reset card. Magpie controls account routing. A reported balance may not apply to the selected model.
- The plugin checks the chat again before sending, skips running or archived chats and pending approvals, and guards against rapid repeated sends. A job is removed before sending. If delivery is interrupted, inspect the chat before resuming manually.

See [data access and limits](OVERVIEW.md#access-and-limits). The daemon reads its local socket address from `$PASEO_HOME/worker-owner-endpoint.json`. Pending jobs live in `$PASEO_HOME/plugin-data/paseo-auto-resume/jobs.json`. The default home is `~/.paseo`. The Magpie cache is `$XDG_CONFIG_HOME/magpie/quotas.json` or `~/.config/magpie/quotas.json`.

## Troubleshooting

- **Magpie was not found.** Make the executable available at `~/.local/bin/magpie` or in an absolute directory on the daemon’s PATH. A shell alias is insufficient.
- **Local socket unavailable.** Check the host and daemon home. The plugin only uses a local socket for scheduled messages. It does not use remote endpoints.
- **No badge.** Verify that the button shows a future time and the sidebar display menu allows the quota badge. Merely enabling the feature does not create a wait.
- **No follow-up.** Inspect `paseo plugin logs paseo-auto-resume` and Magpie status. A normal finish, manual stop or generic network error does not qualify. After correcting setup, toggle the button off and on to recheck the last turn.

## Local development

From the plugin directory, use Node.js 26 and npm. Run the last two commands only on a test host with plugins enabled.

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
paseo plugin install "$PWD"
paseo plugin ls paseo-auto-resume
```

After local edits, run `paseo plugin reload paseo-auto-resume`. For an installation from Git use `paseo plugin update paseo-auto-resume`. To uninstall, turn off any waiting chats first, then use `paseo plugin remove paseo-auto-resume`.
