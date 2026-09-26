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
    .setName("vchub")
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
    .addSubcommand((sub) => sub.setName("admin").setDescription("Configure role access for commands and VC controls"))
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
