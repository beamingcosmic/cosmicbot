# Discord Custom VC Bot (discord.js)

![Discord.js](https://img.shields.io/badge/Discord.js-v14-5865F2)
![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933)
![License](https://img.shields.io/badge/License-Apache%202.0-blue)
![Status](https://img.shields.io/badge/Status-Community%20Bot-blue)

A Discord bot that creates temporary voice channels from a hub channel and gives each room its own in-channel control panel.

## Summary

CosmicBot is a temporary voice-channel management bot for Discord servers. It lets members join a configured hub, creates a private VC for them, and provides a built-in panel for room settings, access control, ownership changes, and moderation actions.

## Overview

Each temporary VC is fully self-managed with controls for renaming, locking, banning, permitting, transferring ownership, claiming, and custom profile settings. The bot is designed for community servers that want private voice channels without needing a separate admin dashboard for every room.

## Features

- temporary voice channel creation from a hub
- per-room management controls and settings panel
- role-based access for commands and VC controls
- co-owner and transfer/claim ownership flows
- saved channel profiles and per-user preferences
- moderation logs for voice and server changes
- built-in permissions checks and diagnostics

## Quick Start

1. Create a Discord application and bot at <https://discord.com/developers/applications>.
   - Under **Bot**, enable the **Server Members Intent**.
   - Copy the bot token and application client ID.
2. Invite the bot with the `applications.commands` and `bot` scopes. Grant it **Manage Channels**, **Move Members**, **View Channels**, **Connect**, **Send Messages**, **Read Message History**, and **Set Voice Channel Status**. Grant **View Audit Log** to enable moderation logs.
3. Create a `.env` file in the project folder with `DISCORD_TOKEN` and `CLIENT_ID`. Optionally add `GUILD_ID` to register commands to one server while setting up.
4. Run `npm install`.
5. Run `npm run deploy` to register `/vchub setup`, `/vchub panel`, `/vchub admin`, and `/vchub diagnostics`.
6. Run `npm start` to start the bot.

## Command reference

Use `/commands` at any time to list the available bot commands and what they do.

- `/commands` — show every command and its purpose.
- `/vc setup` — set the hub voice channel that creates temporary VC rooms.
- `/vc panel` — post the active temp-VC control panel in the current room.
- `/vc lock` — lock or unlock the current temporary VC.
- `/vc size` — change the user limit for the current temporary VC.
- `/vc permit` — allow a member to join the current temporary VC.
- `/vc ban` — block a member from joining the current temporary VC.
- `/vc claim` — claim an abandoned temporary VC.
- `/vc admin` — open the admin access and moderation panel.
- `/vc admin-role` — set the server role that can manage bot settings.
- `/vc repair` — restore saved temp-VC permissions and bans after a restart.
- `/vc cleanup` — remove stale temporary VC entries and orphaned room state.
- `/vc diagnostics` — check hub permissions, bot setup, and moderation configuration.

## Use it

- Run `/vc setup channel:#your-voice-channel` to choose a hub voice channel that creates temporary VCs when members join it.
- Run `/vc diagnostics` with **Manage Server** to check the saved hub, permissions, intents, and log configuration.
- When the bot is added to a server, it posts a setup guide in the system channel or the first usable text channel it can access.
- When a member joins the hub, the bot creates a temporary VC, moves them into it, and posts a paged settings panel in that channel's chat.
- The panel is organized into pages. Page 1 contains controls such as **Channel name**, **User limit**, **Channel status**, **Channel lock**, **Ban member**, **Bitrate**, **Region**, **Transfer ownership**, and **Claim channel**. Page 2 includes **Permit member**, **Co-owner**, **Channel info**, **NSFW**, and **Settings profiles**.
- **Permit member** and **Ban member** support searchable member pickers and manual ID or mention entry. **Transfer ownership** hands the room to another member in the VC; **Claim channel** becomes available after the owner leaves.
- The room owner can save, select, load, and delete up to 25 named VC profiles. Profiles store values like name, status, access lists, lock state, size, bitrate, region, and NSFW settings. Room changes are saved back to the active profile for that room.
- Creating another room has a 30-second cooldown, and each member can own at most one temporary room per server. Rejoining the hub while already owning a room moves the member back into that room.
- Use the page controls to browse the settings menu. The refresh button updates values after menu-driven changes are made.
- Run `/vc panel` while inside a temporary VC to post a fresh menu in that channel.
- Run `/vc admin` to manage role requirements and moderation logging. The admin panel lets you configure command or control access and save a moderation log channel. When role requirements are enabled, all relevant users must have at least one selected role, including owners and co-owners.
- Empty temporary channels are deleted automatically.

## Permissions and access

- By default, the room owner and co-owners can rename the channel, set its user limit and bitrate, change its region or NSFW setting, lock or unlock it, permit or ban members, and edit its voice channel status.
- VC bans are saved by user ID and reapplied if a banned member leaves and rejoins the server while the room still exists. Empty temporary channels are cleaned up automatically, while owner profiles retain saved bans, permits, and other preferences for later rooms.
- By default, only the owner can add or remove co-owners or transfer ownership. When ownership is transferred, the recipient receives a separate profile snapshot for that room. Their selected profile and its settings remain intact, and future rooms continue using that profile.
- Anyone can claim a room after its owner leaves unless a role requirement is configured for **Claim channel**. Ownership limits and the creation cooldown are tracked per member and per server.
- The `/vchub admin` panel is limited to members with **Manage Server**. Role requirements can be configured separately for `/vchub setup`, `/vchub panel`, and each temporary VC control. The dropdown loads cached roles in pages to stay within Discord menu limits and keeps selections across pages.
- `/vchub setup` still requires **Manage Channels**. New temporary channels grant the bot the permissions it needs to post in the chat and update the channel status. If status editing fails on an older temporary VC, recreate it or grant the bot **Set Voice Channel Status** and **Manage Channels** in that channel.
- Members need **View Channel**, **Send Messages**, and **Read Message History** to use the built-in voice-chat controls. The bot also needs **Connect** to post its menu there.

## Terms of Service and Privacy Policy

By using CosmicBot, you agree to comply with Discord’s Terms of Service, Community Guidelines, and all applicable laws.

CosmicBot processes only the data reasonably necessary to provide temporary voice channels, moderation logging, access controls, and saved profile settings. This may include Discord user IDs, channel IDs, role IDs, moderation event data, and configuration data required for server operation.

Use of the bot is permitted for lawful server administration and moderation only. You may not use CosmicBot to harass users, bypass Discord moderation, collect or expose personal data without authorization, engage in illegal activity, exploit bugs, or interfere with normal server operations.

Server owners and administrators are responsible for configuring the bot appropriately and enforcing their own moderation policies. CosmicBot is a tool to assist administration and does not replace independent human judgment.

The bot does not sell user data and does not use it for advertising or unrelated commercial purposes. Data may be stored locally and may be updated, reset, or deleted as part of maintenance, service changes, or security measures. The bot owner may remove stored data at any time when necessary to protect service integrity or operational reliability.

CosmicBot is provided on an “as is” basis without warranties of any kind. Availability, features, and data retention are not guaranteed. Misuse may result in restriction of access, removal of permissions, or suspension of functionality.

### Contact

For questions, support, abuse reports, or privacy concerns, contact beamingoncapz on Discord or join the support server: https://discord.gg/d9THzFtYBZ

## Code of Conduct

This project follows a separate Code of Conduct. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community standards and reporting procedures.

## License

This project is licensed under the [Apache License 2.0](LICENSE).

## Notes

- Hub configuration is saved in `data/hubs.json`. Active temporary channel settings and ownership are saved in `data/temp-channels.json`. Named owner profiles and the room creation cooldown are saved in `data/owner-profiles.json`; profiles remain after a room is deleted.
- Command and interface control role requirements are saved per server in `data/command-roles.json` and survive restarts.
- Moderation log channel selections are saved per server in `data/moderation-log-channels.json`. VC setting and ownership changes are sent to the configured channel alongside Discord moderation audit events.
- Empty temporary channels are cleaned up during startup and periodically while the bot is running.
- Discord Community/Onboarding settings can hide new channels by default. Using an existing hub channel and its category helps the temporary channels inherit the intended visibility.
