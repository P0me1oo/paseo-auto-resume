# Paseo registry submission

Use the [official form](https://github.com/getpaseo/plugins/issues/new?template=submit-plugin.yml) once the GitHub source is public. The form applies the label that starts review. Select the exact commit to review or let the reviewer resolve the main branch.

| Field | Value |
| --- | --- |
| Title | Codex Auto Resume |
| Author | P0me1oo |
| Source | https://github.com/P0me1oo/paseo-auto-resume |
| Primary category | Orchestration |
| Additional category | Sidebar |

## Description

Resume quota-interrupted Codex chats in Paseo when Magpie reports available quota. Auto-resume is opt-in for each chat. The button above the composer displays the scheduled time, and the workspace badge identifies chats waiting for quota.

## Screenshots

Both screenshots show the plugin in Paseo 0.22.4 with sample chat content and a simulated reset time.

- [English](https://raw.githubusercontent.com/P0me1oo/paseo-auto-resume/main/assets/quota-en.png)
- [Simplified Chinese](https://raw.githubusercontent.com/P0me1oo/paseo-auto-resume/main/assets/quota-zh-CN.png)

## Review notes

Git installation runs npm ci with development dependencies and lifecycle scripts disabled. The repository includes the full npm lockfile. Linux hosts need a local Paseo socket and Magpie configured for Codex. No credentials are requested by this plugin.

The backend checks local chat state, reads recent timeline entries, runs Magpie’s Codex quota command and watches the Magpie quota cache during scheduled waits. It persists minimal scheduling data and hashed account identifiers. It connects to the local daemon for scheduled checks and sends the literal message “继续” to the selected Codex chat when eligible. The chat provider can run tools under existing permissions. See the [English overview](OVERVIEW.md) and [Chinese overview](OVERVIEW.zh-CN.md) for the full behavior and limitations.
