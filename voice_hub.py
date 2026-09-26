"""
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
"""

import discord
from discord import app_commands
from discord.ext import commands

# In-memory state. Swap for a real DB (sqlite/postgres) if you need it to
# survive restarts or scale across shards.
# hub_channels: guild_id -> voice_channel_id that spawns new temp channels
hub_channels: dict[int, int] = {}
# temp_channels: channel_id -> owner_id
temp_channels: dict[int, int] = {}
# locked_channels: set of channel_ids that are locked
locked_channels: set[int] = set()


class RenameModal(discord.ui.Modal, title="Rename your channel"):
    name = discord.ui.TextInput(label="New name", max_length=100)

    def __init__(self, channel: discord.VoiceChannel):
        super().__init__()
        self.channel = channel

    async def on_submit(self, interaction: discord.Interaction):
        await self.channel.edit(name=str(self.name))
        await interaction.response.send_message(f"Renamed to **{self.name}**.", ephemeral=True)


class LimitModal(discord.ui.Modal, title="Set user limit"):
    limit = discord.ui.TextInput(label="Limit (0 = unlimited, max 99)", max_length=2)

    def __init__(self, channel: discord.VoiceChannel):
        super().__init__()
        self.channel = channel

    async def on_submit(self, interaction: discord.Interaction):
        try:
            value = max(0, min(99, int(str(self.limit))))
        except ValueError:
            await interaction.response.send_message("That's not a number.", ephemeral=True)
            return
        await self.channel.edit(user_limit=value)
        await interaction.response.send_message(f"User limit set to **{value or 'unlimited'}**.", ephemeral=True)


class KickSelect(discord.ui.Select):
    def __init__(self, channel: discord.VoiceChannel):
        options = [
            discord.SelectOption(label=m.display_name, value=str(m.id))
            for m in channel.members
        ][:25] or [discord.SelectOption(label="No one to kick", value="none")]
        super().__init__(placeholder="Kick a member...", options=options)
        self.channel = channel

    async def callback(self, interaction: discord.Interaction):
        if self.values[0] == "none":
            await interaction.response.send_message("Nobody's here.", ephemeral=True)
            return
        member = interaction.guild.get_member(int(self.values[0]))
        if member and member.voice and member.voice.channel == self.channel:
            await member.move_to(None)
            await interaction.response.send_message(f"Kicked {member.mention}.", ephemeral=True)
        else:
            await interaction.response.send_message("They're not in the channel anymore.", ephemeral=True)


class KickView(discord.ui.View):
    def __init__(self, channel: discord.VoiceChannel):
        super().__init__(timeout=60)
        self.add_item(KickSelect(channel))


class ControlPanel(discord.ui.View):
    """Persistent view attached to the panel message in each temp channel."""

    def __init__(self):
        super().__init__(timeout=None)

    def _get_channel(self, interaction: discord.Interaction) -> discord.VoiceChannel | None:
        member = interaction.user
        if isinstance(member, discord.Member) and member.voice and member.voice.channel:
            channel = member.voice.channel
            if channel.id in temp_channels:
                return channel
        return None

    def _is_owner(self, interaction: discord.Interaction, channel: discord.VoiceChannel) -> bool:
        return temp_channels.get(channel.id) == interaction.user.id

    @discord.ui.button(label="Rename", style=discord.ButtonStyle.primary, custom_id="vchub:rename")
    async def rename(self, interaction: discord.Interaction, button: discord.ui.Button):
        channel = self._get_channel(interaction)
        if not channel or not self._is_owner(interaction, channel):
            await interaction.response.send_message("You must own the channel you're in.", ephemeral=True)
            return
        await interaction.response.send_modal(RenameModal(channel))

    @discord.ui.button(label="User limit", style=discord.ButtonStyle.primary, custom_id="vchub:limit")
    async def limit(self, interaction: discord.Interaction, button: discord.ui.Button):
        channel = self._get_channel(interaction)
        if not channel or not self._is_owner(interaction, channel):
            await interaction.response.send_message("You must own the channel you're in.", ephemeral=True)
            return
        await interaction.response.send_modal(LimitModal(channel))

    @discord.ui.button(label="Lock/Unlock", style=discord.ButtonStyle.secondary, custom_id="vchub:lock")
    async def lock(self, interaction: discord.Interaction, button: discord.ui.Button):
        channel = self._get_channel(interaction)
        if not channel or not self._is_owner(interaction, channel):
            await interaction.response.send_message("You must own the channel you're in.", ephemeral=True)
            return
        everyone = channel.guild.default_role
        if channel.id in locked_channels:
            await channel.set_permissions(everyone, connect=True)
            locked_channels.discard(channel.id)
            await interaction.response.send_message("Channel **unlocked**.", ephemeral=True)
        else:
            await channel.set_permissions(everyone, connect=False)
            locked_channels.add(channel.id)
            await interaction.response.send_message("Channel **locked**.", ephemeral=True)

    @discord.ui.button(label="Kick", style=discord.ButtonStyle.danger, custom_id="vchub:kick")
    async def kick(self, interaction: discord.Interaction, button: discord.ui.Button):
        channel = self._get_channel(interaction)
        if not channel or not self._is_owner(interaction, channel):
            await interaction.response.send_message("You must own the channel you're in.", ephemeral=True)
            return
        await interaction.response.send_message("Pick who to kick:", view=KickView(channel), ephemeral=True)

    @discord.ui.button(label="Claim", style=discord.ButtonStyle.success, custom_id="vchub:claim")
    async def claim(self, interaction: discord.Interaction, button: discord.ui.Button):
        channel = self._get_channel(interaction)
        if not channel:
            await interaction.response.send_message("Join the channel first.", ephemeral=True)
            return
        owner_id = temp_channels.get(channel.id)
        owner_still_here = owner_id is not None and any(m.id == owner_id for m in channel.members)
        if owner_still_here:
            await interaction.response.send_message("The owner is still here.", ephemeral=True)
            return
        temp_channels[channel.id] = interaction.user.id
        await interaction.response.send_message("You now own this channel.", ephemeral=True)


class VoiceHub(commands.Cog):
    def __init__(self, bot: commands.Bot):
        self.bot = bot

    async def cog_load(self):
        # Register the persistent view so buttons keep working after restarts.
        self.bot.add_view(ControlPanel())

    vchub = app_commands.Group(name="vchub", description="Custom voice channel hub setup")

    @vchub.command(name="setup", description="Create a 'Join to Create' hub voice channel")
    @app_commands.describe(name="Name of the hub channel users join to get their own VC")
    @app_commands.checks.has_permissions(manage_channels=True)
    async def setup(self, interaction: discord.Interaction, name: str = "➕ Join to Create"):
        guild = interaction.guild
        category = interaction.channel.category if isinstance(interaction.channel, discord.abc.GuildChannel) else None
        hub = await guild.create_voice_channel(name=name, category=category)
        hub_channels[guild.id] = hub.id
        await interaction.response.send_message(
            f"Hub channel created: {hub.mention}. Anyone who joins it gets their own voice channel.",
            ephemeral=True,
        )

    @commands.Cog.listener()
    async def on_voice_state_update(
        self,
        member: discord.Member,
        before: discord.VoiceState,
        after: discord.VoiceState,
    ):
        guild = member.guild
        hub_id = hub_channels.get(guild.id)

        # User joined the hub channel -> create their own channel and move them.
        if hub_id and after.channel and after.channel.id == hub_id:
            hub_channel = after.channel
            new_channel = await guild.create_voice_channel(
                name=f"{member.display_name}'s Channel",
                category=hub_channel.category,
            )
            temp_channels[new_channel.id] = member.id
            await member.move_to(new_channel)

            text_channel = new_channel  # voice channels support built-in text chat in discord.py 2.x
            try:
                await text_channel.send(
                    content=f"{member.mention}, this is your channel. Use the buttons below to manage it.",
                    view=ControlPanel(),
                )
            except discord.HTTPException:
                pass

        # User left a temp channel -> delete it if now empty.
        if before.channel and before.channel.id in temp_channels:
            old_channel = before.channel
            if len(old_channel.members) == 0:
                temp_channels.pop(old_channel.id, None)
                locked_channels.discard(old_channel.id)
                try:
                    await old_channel.delete(reason="Temporary voice channel emptied")
                except discord.HTTPException:
                    pass


async def setup(bot: commands.Bot):
    await bot.add_cog(VoiceHub(bot))
