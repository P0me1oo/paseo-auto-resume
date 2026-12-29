# Codex Auto Resume

When a Codex turn stops because you ran out of quota, this plugin can send **继续** (Chinese for “Continue”) in the same chat once Magpie reports available quota. Each chat starts with auto-resume off.

## Using it

Select **Auto-resume** above the message box in an existing Codex chat. Enabling it also checks the last turn. If that turn stopped for quota and capacity is already available, the follow-up can run immediately. Select the button again to cancel a pending resume and turn the feature off.

The button shows the expected time in your device’s time zone. **Waiting for quota reset** appears beneath the workspace name while at least one chat is waiting. You can hide this badge in the sidebar display menu. Paseo’s status groups stay unchanged.

## Requirements

Use a Linux host with Paseo 0.22.4 or later, a working local Paseo socket, and [Magpie](https://github.com/yetone/magpie) configured for Codex on that host. Git installation requires npm on the host. The plugin checks for an executable at `~/.local/bin/magpie` and then in the daemon’s PATH. It does not install Magpie or ask for account credentials. The daemon must stay running. You can close the app.

## Access and limits

- The plugin reads chat state and up to eight recent timeline entries to identify quota failures. It runs `magpie quota codex --json` to check capacity. Magpie may contact its configured providers. The plugin watches the local Magpie quota cache while waiting, so a fresh reading can trigger an earlier resume. It does not poll or spend reset credits.
- The plugin reads the local Paseo endpoint, stores the switch, notification language and timing in chat metadata, and saves pending jobs under Paseo’s plugin data directory. Jobs include chat and turn identifiers, timestamps, a switch identifier, language, hashed account identifiers and availability. They exclude prompts, raw account names and credentials.
- Paseo sends the follow-up to the chat’s configured provider. It starts a new turn under that chat’s permissions and can use quota and tools. Turn it off before leaving work that should require your review.
- An available account may not support the current model. A manual message or archiving cancels the pending job. If the plugin cannot determine a reset time or send the message, check the chat and continue manually. Pending jobs survive daemon restarts. A shutdown during delivery may require a manual follow-up.
