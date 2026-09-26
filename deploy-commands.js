/*
Copyright 2026 Jacob Whalley

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

require("dotenv").config();
const { REST, Routes, SlashCommandBuilder, ChannelType } = require("discord.js");

const commands = [
  new SlashCommandBuilder()
    .setName("commands")
    .setDescription("Display all CosmicBot commands and what they do"),
  new SlashCommandBuilder()
    .setName("vc")
    .setDescription("Temporary voice channel controls")
    .addSubcommand((sub) =>
      sub
        .setName("setup")
        .setDescription("Set the hub voice channel")
        .addChannelOption((option) =>
          option
            .setName("channel")
            .setDescription("Voice channel users join to create personal channels")
            .addChannelTypes(ChannelType.GuildVoice)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName("panel").setDescription("Open the custom VC control panel"))
    .addSubcommand((sub) =>
      sub
        .setName("lock")
        .setDescription("Lock or unlock the current temporary voice channel")
        .addStringOption((option) =>
          option
            .setName("state")
            .setDescription("Choose whether the channel is locked, unlocked, or toggled")
            .addChoices(
              { name: "toggle", value: "toggle" },
              { name: "on", value: "on" },
              { name: "off", value: "off" }
            )
            .setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("size")
        .setDescription("Set the user limit for your temporary voice channel")
        .addIntegerOption((option) =>
          option
            .setName("limit")
            .setDescription("User limit (0 = unlimited)")
            .setRequired(true)
            .setMinValue(0)
            .setMaxValue(99)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("permit")
        .setDescription("Permit a user to join your temporary voice channel")
        .addUserOption((option) =>
          option
            .setName("user")
            .setDescription("Member to allow into the channel")
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("ban")
        .setDescription("Ban a user from joining your temporary voice channel")
        .addUserOption((option) =>
          option
            .setName("user")
            .setDescription("Member to block from the channel")
            .setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName("claim").setDescription("Claim an abandoned temporary voice channel"))
    .addSubcommand((sub) => sub.setName("repair").setDescription("Repair saved temporary voice channels and their permissions"))
    .addSubcommand((sub) => sub.setName("cleanup").setDescription("Remove stale temp voice channel entries and re-sync the server"))
    .addSubcommand((sub) => sub.setName("admin").setDescription("Configure role access for commands and VC controls"))
    .addSubcommand((sub) =>
      sub
        .setName("admin-role")
        .setDescription("Set the role allowed to manage CosmicBot settings")
        .addRoleOption((option) =>
          option
            .setName("role")
            .setDescription("Role that can use admin and diagnostics controls")
            .setRequired(false)
        )
        .addStringOption((option) =>
          option
            .setName("role-id")
            .setDescription("Role ID if the role is not visible in the picker")
            .setRequired(false)
        )
    )
    .addSubcommand((sub) => sub.setName("diagnostics").setDescription("Check hub setup and bot permissions"))
    .toJSON(),
];

const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);

(async () => {
  try {
    if (process.env.GUILD_ID) {
      await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: [] });
      await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID), { body: commands });
      console.log(`Slash commands registered to guild ${process.env.GUILD_ID}.`);
    } else {
      await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: commands });
      console.log("Slash commands registered globally.");
    }
  } catch (err) {
    console.error(err);
  }
})();
