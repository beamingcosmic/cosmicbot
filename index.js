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
const fs = require("fs");
const path = require("path");
const {
  Client,
  GatewayIntentBits,
  Partials,
  PermissionsBitField,
  OverwriteType,
  Routes,
  ChannelType,
  AuditLogEvent,
  MessageFlags,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
  ChannelSelectMenuBuilder,
} = require("discord.js");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
  ],
  partials: [Partials.Channel],
});

const hubChannels = new Map();
const tempChannels = new Map();
const commandRoles = new Map();
const moderationLogChannels = new Map();
const ownerProfiles = new Map();
const pendingOwnerProfileLoads = new Map();
const ownerProfilePanelContexts = new Map();
const roomCreationLocks = new Set();
const roomCreationCooldownNotices = new Map();
const recentHubJoins = new Map();
const serverAnalytics = new Map();
const ROOM_CREATION_COOLDOWN_MS = 30 * 1000;
const MAX_OWNER_PROFILES = 25;
const ACTION_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const ACTION_RATE_LIMIT_MAX = 8;
const actionRateLimitMap = new Map();
const INTERFACE_CONTROLS = [
  { key: "control-rename", action: "rename", label: "Rename", description: "Change the channel name" },
  { key: "control-size", action: "size", label: "User limit", description: "Set the member limit" },
  { key: "control-bitrate", action: "bitrate", label: "Bitrate", description: "Change voice quality" },
  { key: "control-region", action: "region", label: "Region", description: "Choose a voice server region" },
  { key: "control-nsfw", action: "nsfw", label: "NSFW", description: "Toggle the NSFW setting" },
  { key: "control-lock", action: "lock", label: "Channel lock", description: "Lock or unlock member access" },
  { key: "control-permit", action: "permit", label: "Permit member", description: "Allow a member to join" },
  { key: "control-ban", action: "ban", label: "Ban member", description: "Block a member from joining" },
  { key: "control-coowner", action: "coowner", label: "Co-owner", description: "Add or remove a co-owner" },
  { key: "control-transfer", action: "transfer", label: "Transfer ownership", description: "Transfer this VC to another member" },
  { key: "control-claim", action: "claim", label: "Claim channel", description: "Claim an abandoned channel" },
  { key: "control-info", action: "info", label: "Channel info", description: "View channel settings" },
  { key: "control-status", action: "set-status", label: "Edit channel status", description: "Set or clear the voice channel status" },
  { key: "control-profiles", action: "profiles", label: "Settings profiles", description: "Save or load personal VC settings" },
];
const ADMIN_ROLE_KEY = "admin";
const ACCESS_ROLE_KEYS = [ADMIN_ROLE_KEY, "setup", "panel", ...INTERFACE_CONTROLS.map((control) => control.key)];
const ACCESS_TARGETS = [
  { key: ADMIN_ROLE_KEY, label: "Admin access", description: "Role(s) allowed to manage bot settings" },
  { key: "setup", label: "/vchub setup", description: "Set the join-to-create hub" },
  { key: "panel", label: "/vchub panel", description: "Post a control menu in a temp VC chat" },
  ...INTERFACE_CONTROLS.map((control) => ({
    key: control.key,
    label: control.label,
    description: `Control: ${control.description}`,
  })),
];

const DATA_DIR = path.join(__dirname, "data");
const HUBS_FILE = path.join(DATA_DIR, "hubs.json");
const TEMP_CHANNELS_FILE = path.join(DATA_DIR, "temp-channels.json");
const OWNER_PROFILES_FILE = path.join(DATA_DIR, "owner-profiles.json");
const COMMAND_ROLES_FILE = path.join(DATA_DIR, "command-roles.json");
const MODERATION_LOG_CHANNELS_FILE = path.join(DATA_DIR, "moderation-log-channels.json");

function normalizeTempConfig(data = {}) {
  return {
    ownerId: data.ownerId || null,
    coOwners: new Set(Array.isArray(data.coOwners) ? data.coOwners : []),
    permitted: new Set(Array.isArray(data.permitted) ? data.permitted : []),
    banned: new Set(Array.isArray(data.banned) ? data.banned : []),
    bitrate: Number(data.bitrate ?? 64000),
    userLimit: Number(data.userLimit ?? 0),
    nsfw: Boolean(data.nsfw),
    locked: Boolean(data.locked),
    region: data.region || "automatic",
    nameOverride: typeof data.nameOverride === "string" ? data.nameOverride : null,
    status: typeof data.status === "string" ? data.status : "",
    profileOwnerId: data.profileOwnerId || null,
    profileName: typeof data.profileName === "string" ? data.profileName : null,
  };
}

function normalizeOwnerProfile(data = {}) {
  return {
    ...normalizeTempConfig(data),
    ownerId: null,
  };
}

function normalizeOwnerProfileSet(data = {}) {
  const profiles = new Map();
  if (data.profiles && typeof data.profiles === "object" && !Array.isArray(data.profiles)) {
    for (const [name, profile] of Object.entries(data.profiles)) {
      if (name.trim()) profiles.set(name, normalizeOwnerProfile(profile));
    }
  }
  if (profiles.size === 0) profiles.set("Default", normalizeOwnerProfile(data));
  const selectedProfile = profiles.has(data.selectedProfile) ? data.selectedProfile : profiles.keys().next().value;
  return {
    selectedProfile,
    lastCreatedAt: Number.isFinite(Number(data.lastCreatedAt)) ? Number(data.lastCreatedAt) : 0,
    profiles,
  };
}

function loadHubChannels() {
  try {
    const raw = fs.readFileSync(HUBS_FILE, "utf8");
    const obj = JSON.parse(raw);
    for (const [guildId, channelId] of Object.entries(obj)) {
      hubChannels.set(guildId, channelId);
    }
    console.log(`Loaded ${hubChannels.size} saved hub channel(s) from disk.`);
  } catch (err) {
    if (err.code !== "ENOENT") console.error("Failed to load hubs.json:", err);
  }
}

function saveHubChannels() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(HUBS_FILE, JSON.stringify(Object.fromEntries(hubChannels), null, 2));
  } catch (err) {
    console.error("Failed to save hubs.json:", err);
  }
}

function loadTempChannels() {
  try {
    const raw = fs.readFileSync(TEMP_CHANNELS_FILE, "utf8");
    const obj = JSON.parse(raw);
    for (const [channelId, data] of Object.entries(obj)) {
      tempChannels.set(channelId, normalizeTempConfig(data));
    }
    console.log(`Loaded ${tempChannels.size} tracked temp channel(s) from disk.`);
  } catch (err) {
    if (err.code !== "ENOENT") console.error("Failed to load temp-channels.json:", err);
  }
}

function saveTempChannels() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const obj = {};
    for (const [channelId, config] of tempChannels) {
      obj[channelId] = {
        ownerId: config.ownerId,
        coOwners: [...config.coOwners],
        permitted: [...config.permitted],
        banned: [...config.banned],
        bitrate: config.bitrate,
        userLimit: config.userLimit,
        nsfw: config.nsfw,
        locked: config.locked,
        region: config.region,
        nameOverride: config.nameOverride,
        status: config.status,
        profileOwnerId: config.profileOwnerId,
        profileName: config.profileName,
      };
    }
    fs.writeFileSync(TEMP_CHANNELS_FILE, JSON.stringify(obj, null, 2));
  } catch (err) {
    console.error("Failed to save temp-channels.json:", err);
  }
}

function persistTempChannel(channel, config) {
  saveTempChannels();
  return saveChannelOwnerProfile(channel, config);
}

function getOwnerPreferenceKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

function getOwnerProfilePanelKey(guildId, userId, channelId) {
  return `${guildId}:${userId}:${channelId}`;
}

function loadOwnerProfiles() {
  try {
    const raw = fs.readFileSync(OWNER_PROFILES_FILE, "utf8");
    const byGuild = JSON.parse(raw);
    for (const [guildId, users] of Object.entries(byGuild)) {
      if (!users || typeof users !== "object" || Array.isArray(users)) continue;
      for (const [userId, data] of Object.entries(users)) {
        ownerProfiles.set(getOwnerPreferenceKey(guildId, userId), normalizeOwnerProfileSet(data));
      }
    }
    console.log(`Loaded saved VC profiles for ${ownerProfiles.size} member(s) from disk.`);
  } catch (err) {
    if (err.code !== "ENOENT") console.error("Failed to load owner-profiles.json:", err);
  }
}

function serializeOwnerProfile(profile) {
  return {
    nameOverride: profile.nameOverride,
    status: profile.status,
    coOwners: [...profile.coOwners],
    permitted: [...profile.permitted],
    banned: [...profile.banned],
    bitrate: profile.bitrate,
    userLimit: profile.userLimit,
    nsfw: profile.nsfw,
    locked: profile.locked,
    region: profile.region,
  };
}

function saveOwnerProfiles() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const byGuild = {};
    for (const [key, profileSet] of ownerProfiles) {
      const separator = key.indexOf(":");
      const guildId = key.slice(0, separator);
      const userId = key.slice(separator + 1);
      byGuild[guildId] ??= {};
      byGuild[guildId][userId] = {
        selectedProfile: profileSet.selectedProfile,
        lastCreatedAt: profileSet.lastCreatedAt,
        profiles: Object.fromEntries([...profileSet.profiles].map(([name, profile]) => [
          name,
          serializeOwnerProfile(profile),
        ])),
      };
    }
    fs.writeFileSync(OWNER_PROFILES_FILE, JSON.stringify(byGuild, null, 2));
    return true;
  } catch (err) {
    console.error("Failed to save owner-profiles.json:", err);
    return false;
  }
}

function getOwnerProfileSet(guildId, userId) {
  const key = getOwnerPreferenceKey(guildId, userId);
  let profileSet = ownerProfiles.get(key);
  if (!profileSet) {
    profileSet = normalizeOwnerProfileSet();
    ownerProfiles.set(key, profileSet);
  }
  return profileSet;
}

function getSelectedOwnerProfile(guildId, userId) {
  const profileSet = getOwnerProfileSet(guildId, userId);
  return profileSet.profiles.get(profileSet.selectedProfile);
}

function saveChannelOwnerProfile(channel, config) {
  if (!channel?.guildId || !config.ownerId) return false;
  const profileSet = getOwnerProfileSet(channel.guildId, config.ownerId);
  if (config.profileOwnerId === config.ownerId && !profileSet.profiles.has(config.profileName)) return false;
  const profileName = config.profileOwnerId === config.ownerId ? config.profileName : profileSet.selectedProfile;
  const previousProfile = profileSet.profiles.get(profileName);
  profileSet.profiles.set(profileName, normalizeOwnerProfile(config));
  if (saveOwnerProfiles()) return true;
  if (previousProfile) profileSet.profiles.set(profileName, previousProfile);
  else profileSet.profiles.delete(profileName);
  return false;
}

function saveOwnerProfileSet(guildId, userId, profileSet) {
  ownerProfiles.set(getOwnerPreferenceKey(guildId, userId), profileSet);
  return saveOwnerProfiles();
}

function addOwnerProfile(guildId, userId, name, config, select = false) {
  const profileSet = getOwnerProfileSet(guildId, userId);
  const normalizedName = name.trim().slice(0, 50);
  if (!normalizedName || profileSet.profiles.has(normalizedName) || profileSet.profiles.size >= MAX_OWNER_PROFILES) return false;
  const previousSelectedProfile = profileSet.selectedProfile;
  profileSet.profiles.set(normalizedName, normalizeOwnerProfile(config));
  if (select) profileSet.selectedProfile = normalizedName;
  if (saveOwnerProfileSet(guildId, userId, profileSet)) return true;
  profileSet.profiles.delete(normalizedName);
  profileSet.selectedProfile = previousSelectedProfile;
  return false;
}

function deleteOwnerProfile(guildId, userId, name) {
  const profileSet = getOwnerProfileSet(guildId, userId);
  if (profileSet.profiles.size <= 1 || !profileSet.profiles.has(name)) return null;
  const previousProfiles = new Map(profileSet.profiles);
  const previousSelectedProfile = profileSet.selectedProfile;
  profileSet.profiles.delete(name);
  if (profileSet.selectedProfile === name) profileSet.selectedProfile = profileSet.profiles.keys().next().value;
  if (saveOwnerProfileSet(guildId, userId, profileSet)) return profileSet.selectedProfile;
  profileSet.profiles = previousProfiles;
  profileSet.selectedProfile = previousSelectedProfile;
  return null;
}

function buildTempConfigFromOwnerProfile(guildId, userId) {
  const profileSet = getOwnerProfileSet(guildId, userId);
  const config = normalizeTempConfig({ ...getSelectedOwnerProfile(guildId, userId), ownerId: userId });
  config.profileOwnerId = userId;
  config.profileName = profileSet.selectedProfile;
  return config;
}

function makeUniqueOwnerProfileName(guildId, userId, baseName) {
  const profileSet = getOwnerProfileSet(guildId, userId);
  if (profileSet.profiles.size >= MAX_OWNER_PROFILES) return null;
  const base = baseName.trim().slice(0, 50) || "VC Settings";
  if (!profileSet.profiles.has(base)) return base;
  for (let suffix = 2; suffix <= MAX_OWNER_PROFILES + 1; suffix += 1) {
    const ending = ` (${suffix})`;
    const candidate = `${base.slice(0, 50 - ending.length)}${ending}`;
    if (!profileSet.profiles.has(candidate)) return candidate;
  }
  return null;
}

function saveOwnershipProfile(guildId, userId, baseName, config) {
  const name = makeUniqueOwnerProfileName(guildId, userId, baseName);
  return name && addOwnerProfile(guildId, userId, name, config) ? name : null;
}

async function findOwnedTempChannel(guild, userId, exceptChannelId = null) {
  let removedStaleChannel = false;
  for (const [channelId, config] of tempChannels) {
    if (config.ownerId !== userId || channelId === exceptChannelId) continue;
    const channel = guild.channels.cache.get(channelId)
      ?? await guild.channels.fetch(channelId).catch(() => null);
    if (channel?.type === ChannelType.GuildVoice && channel.guildId === guild.id) return channel;
    if (!channel) {
      tempChannels.delete(channelId);
      removedStaleChannel = true;
    }
  }
  if (removedStaleChannel) saveTempChannels();
  return null;
}

function recordOwnerRoomCreation(guildId, userId, createdAt = Date.now()) {
  const profileSet = getOwnerProfileSet(guildId, userId);
  profileSet.lastCreatedAt = createdAt;
  return saveOwnerProfileSet(guildId, userId, profileSet);
}

function loadCommandRoles() {
  try {
    const raw = fs.readFileSync(COMMAND_ROLES_FILE, "utf8");
    const obj = JSON.parse(raw);
    for (const [guildId, config] of Object.entries(obj)) {
      const rolesByTarget = Object.fromEntries(
        ACCESS_ROLE_KEYS.map((key) => [
          key,
          Array.isArray(config[key])
            ? [...new Set(config[key].filter((roleId) => typeof roleId === "string"))]
            : [],
        ])
      );
      commandRoles.set(guildId, rolesByTarget);
    }
    console.log(`Loaded role access for ${commandRoles.size} server(s) from disk.`);
  } catch (err) {
    if (err.code !== "ENOENT") console.error("Failed to load command-roles.json:", err);
  }
}

function saveCommandRoles() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const obj = {};
    for (const [guildId, config] of commandRoles) {
      obj[guildId] = Object.fromEntries(
        ACCESS_ROLE_KEYS.map((key) => [key, config[key] || []])
      );
    }
    fs.writeFileSync(COMMAND_ROLES_FILE, JSON.stringify(obj, null, 2));
    return true;
  } catch (err) {
    console.error("Failed to save command-roles.json:", err);
    return false;
  }
}

function loadModerationLogChannels() {
  try {
    const raw = fs.readFileSync(MODERATION_LOG_CHANNELS_FILE, "utf8");
    const obj = JSON.parse(raw);
    for (const [guildId, channelId] of Object.entries(obj)) {
      if (typeof channelId === "string") moderationLogChannels.set(guildId, channelId);
    }
    console.log(`Loaded moderation log channels for ${moderationLogChannels.size} server(s) from disk.`);
  } catch (err) {
    if (err.code !== "ENOENT") console.error("Failed to load moderation-log-channels.json:", err);
  }
}

function saveModerationLogChannels() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(MODERATION_LOG_CHANNELS_FILE, JSON.stringify(Object.fromEntries(moderationLogChannels), null, 2));
    return true;
  } catch (err) {
    console.error("Failed to save moderation-log-channels.json:", err);
    return false;
  }
}

async function logTempChannelAction(guild, action, actorId, voiceChannel, details = []) {
  const logChannelId = moderationLogChannels.get(guild.id);
  if (!logChannelId) return false;

  const logChannel = guild.channels.cache.get(logChannelId)
    ?? await guild.channels.fetch(logChannelId).catch(() => null);
  if (!logChannel?.isTextBased()) return false;

  const lines = [
    `**Temporary VC: ${action}**`,
    `Actor: ${actorId ? `<@${actorId}> (${actorId})` : "System"}`,
    `Room: ${voiceChannel ? `#${voiceChannel.name} (${voiceChannel.id})` : "Unknown"}`,
    ...details.filter(Boolean).map((detail) => String(detail).slice(0, 500)),
  ];
  return logChannel.send({
    content: lines.join("\n").slice(0, 1900),
    allowedMentions: { parse: [] },
  }).then(() => true).catch((err) => {
    console.error(`Failed to post a temporary VC log in ${logChannel.id}:`, err);
    return false;
  });
}

function getConfiguredAccessRoles(guild, target) {
  const config = commandRoles.get(guild.id) || {};
  const savedRoleIds = config[target] || [];
  const activeRoleIds = savedRoleIds.filter((roleId) => guild.roles.cache.has(roleId));
  if (activeRoleIds.length !== savedRoleIds.length) {
    commandRoles.set(guild.id, { ...config, [target]: activeRoleIds });
    saveCommandRoles();
  }
  return activeRoleIds;
}

function setConfiguredAccessRoles(guildId, target, roleIds) {
  const config = commandRoles.get(guildId) || Object.fromEntries(ACCESS_ROLE_KEYS.map((key) => [key, []]));
  commandRoles.set(guildId, { ...config, [target]: [...new Set(roleIds)] });
  return saveCommandRoles();
}

function hasConfiguredAdminRole(guild, member) {
  if (!guild || !member) return false;
  if (guild.ownerId === member.id) return true;

  const adminRoleIds = getConfiguredAccessRoles(guild, ADMIN_ROLE_KEY);
  if (!adminRoleIds.length) {
    return member?.permissions?.has(PermissionsBitField.Flags.ManageGuild) ?? false;
  }

  const memberRoleIds = member?.roles?.cache
    ? [...member.roles.cache.keys()]
    : Array.isArray(member?.roles) ? member.roles : [];
  return adminRoleIds.some((roleId) => memberRoleIds.includes(roleId));
}

function getServerAnalytics(guildId) {
  const analytics = serverAnalytics.get(guildId) || {
    roomsCreated: 0,
    roomsDeleted: 0,
    membersPermitted: 0,
    membersBanned: 0,
    moderationEvents: 0,
    lastUpdatedAt: Date.now(),
  };
  if (analytics.lastUpdatedAt === undefined) analytics.lastUpdatedAt = Date.now();
  serverAnalytics.set(guildId, analytics);
  return analytics;
}

function recordServerAnalytics(guildId, key) {
  const stats = getServerAnalytics(guildId);
  if (key === "room-created") stats.roomsCreated += 1;
  if (key === "room-deleted") stats.roomsDeleted += 1;
  if (key === "member-permitted") stats.membersPermitted += 1;
  if (key === "member-banned") stats.membersBanned += 1;
  if (key === "moderation-event") stats.moderationEvents += 1;
  stats.lastUpdatedAt = Date.now();
  serverAnalytics.set(guildId, stats);
}

function buildServerAnalyticsSummary(guild) {
  const stats = getServerAnalytics(guild.id);
  const activeRooms = [...tempChannels.values()].filter((config) => config.ownerId).length;
  const warningFlags = [];
  if (stats.roomsDeleted > stats.roomsCreated) warningFlags.push("Room deletions are outpacing creation.");
  if (stats.membersBanned > stats.membersPermitted + 5) warningFlags.push("Ban activity is unusually elevated.");
  if (activeRooms > 20) warningFlags.push("High temporary VC usage detected.");

  return [
    "## Server activity overview",
    `**Active temp VC rooms:** ${activeRooms}`,
    `**Rooms created:** ${stats.roomsCreated}`,
    `**Rooms cleaned up / deleted:** ${stats.roomsDeleted}`,
    `**Members permitted:** ${stats.membersPermitted}`,
    `**Members banned:** ${stats.membersBanned}`,
    `**Moderation events logged:** ${stats.moderationEvents}`,
    ...(warningFlags.length ? [`**Warnings:** ${warningFlags.join(" ")}`] : ["**Warnings:** None detected."]),
  ].join("\n");
}

function enforceRateLimit(interaction, actionKey, maxActions = ACTION_RATE_LIMIT_MAX, windowMs = ACTION_RATE_LIMIT_WINDOW_MS) {
  const guildId = interaction.guildId || "dm";
  const userId = interaction.user?.id || interaction.member?.id || "unknown";
  const rateKey = `${guildId}:${userId}:${actionKey}`;
  const timestamps = actionRateLimitMap.get(rateKey) || [];
  const now = Date.now();
  const recent = timestamps.filter((timestamp) => now - timestamp < windowMs);
  recent.push(now);

  if (recent.length > maxActions) {
    actionRateLimitMap.set(rateKey, recent);
    return false;
  }

  actionRateLimitMap.set(rateKey, recent);
  return true;
}

async function buildSetupDiagnostics(guild) {
  const checks = [];
  const addCheck = (ok, label, detail) => checks.push({ ok, label, detail });
  const hubId = hubChannels.get(guild.id);
  let hub = null;

  if (!hubId) {
    addCheck(false, "Hub channel", "Not configured. Run `/vchub setup` and select a voice channel.");
  } else {
    hub = guild.channels.cache.get(hubId) ?? await guild.channels.fetch(hubId).catch(() => null);
    if (!hub) {
      addCheck(false, "Hub channel", "The saved channel no longer exists. Run `/vchub setup` again.");
    } else if (hub.type !== ChannelType.GuildVoice) {
      addCheck(false, "Hub channel", "The saved channel is not a standard voice channel. Run `/vchub setup` again.");
      hub = null;
    } else {
      addCheck(true, "Hub channel", `${hub} is configured for creating temporary channels.`);
    }
  }

  const botMember = guild.members.me ?? await guild.members.fetchMe().catch(() => null);
  if (!botMember) {
    addCheck(false, "Bot permissions", "I couldn't inspect my server permissions. Check that I am still in this server.");
  } else {
    const canManageChannels = botMember.permissions.has(PermissionsBitField.Flags.ManageChannels);
    const canMoveMembers = botMember.permissions.has(PermissionsBitField.Flags.MoveMembers);
    addCheck(canManageChannels, "Manage Channels", canManageChannels
      ? "Granted; required to create and remove temporary channels."
      : "Missing; grant this permission so I can create and clean up temporary channels.");
    addCheck(canMoveMembers, "Move Members", canMoveMembers
      ? "Granted; required to move members into their new channels."
      : "Missing; grant this permission so I can move members into their new channels.");

    if (hub) {
      const canViewHub = Boolean(hub.permissionsFor(botMember)?.has(PermissionsBitField.Flags.ViewChannel));
      addCheck(canViewHub, "Hub visibility", canViewHub
        ? "I can access the configured hub."
        : "I cannot view the hub. Allow View Channel for the bot in the hub or its category.");
    }

    const moderationChannelId = moderationLogChannels.get(guild.id);
    if (!moderationChannelId) {
      checks.push({ ok: null, label: "Moderation log", detail: "No log channel selected yet; configure one in `/vchub admin`." });
    } else {
      const moderationChannel = guild.channels.cache.get(moderationChannelId)
        ?? await guild.channels.fetch(moderationChannelId).catch(() => null);
      if (!moderationChannel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(moderationChannel.type)) {
        addCheck(false, "Moderation log", "The saved log channel is unavailable. Select a new text channel in `/vchub admin`.");
      } else {
        const channelPermissions = moderationChannel.permissionsFor(botMember);
        const canView = Boolean(channelPermissions?.has(PermissionsBitField.Flags.ViewChannel));
        const canSend = Boolean(channelPermissions?.has(PermissionsBitField.Flags.SendMessages));
        addCheck(canView && canSend, "Moderation log", canView && canSend
          ? `${moderationChannel} is available for log messages.`
          : `I need View Channel and Send Messages in ${moderationChannel}.`);
      }
      const canViewAuditLog = botMember.permissions.has(PermissionsBitField.Flags.ViewAuditLog);
      addCheck(canViewAuditLog, "View Audit Log", canViewAuditLog
        ? "Granted; required to identify moderation actions and their moderators."
        : "Missing; grant this permission for moderation log details.");
    }
  }

  const hasVoiceStateIntent = client.options.intents.has(GatewayIntentBits.GuildVoiceStates);
  addCheck(hasVoiceStateIntent, "Voice state events", hasVoiceStateIntent
    ? "Enabled; I can detect members joining the hub."
    : "Missing; enable the Guild Voice States intent in the bot configuration.");
  const hasModerationIntent = client.options.intents.has(GatewayIntentBits.GuildModeration);
  addCheck(hasModerationIntent, "Moderation events", hasModerationIntent
    ? "Enabled; I can receive moderation audit log events."
    : "Missing; enable the Guild Moderation intent in the bot configuration.");

  const setupRoleIds = getConfiguredAccessRoles(guild, "setup");
  if (setupRoleIds.length === 0) {
    checks.push({ ok: null, label: "Setup access", detail: "No role requirement configured; users still need Manage Channels to run setup." });
  } else {
    const roleNames = setupRoleIds.map((roleId) => guild.roles.cache.get(roleId)?.name).filter(Boolean);
    checks.push({
      ok: null,
      label: "Setup access",
      detail: `Restricted to ${roleNames.slice(0, 8).map((name) => `**${name}**`).join(", ")}`
        + `${roleNames.length > 8 ? ` and ${roleNames.length - 8} more` : ""}; users also need Manage Channels.`,
    });
  }

  const failures = checks.filter((check) => check.ok === false).length;
  const summary = failures === 0 ? "Setup looks ready." : `${failures} issue${failures === 1 ? "" : "s"} need attention.`;
  return [
    "## Setup diagnostics",
    `**${summary}**`,
    ...checks.map((check) => `${check.ok === false ? "❌" : check.ok === true ? "✅" : "ℹ️"} **${check.label}:** ${check.detail}`),
    "",
    buildServerAnalyticsSummary(guild),
  ].join("\n");
}

function canUseConfiguredCommand(interaction, command) {
  const requiredRoleIds = getConfiguredAccessRoles(interaction.guild, command);
  if (requiredRoleIds.length === 0) return true;

  const memberRoles = interaction.member?.roles;
  const memberRoleIds = memberRoles?.cache
    ? [...memberRoles.cache.keys()]
    : Array.isArray(memberRoles) ? memberRoles : [];
  return requiredRoleIds.some((roleId) => memberRoleIds.includes(roleId));
}

function roleAccessDeniedMessage(guild, target) {
  const roleNames = getConfiguredAccessRoles(guild, target)
    .map((roleId) => guild.roles.cache.get(roleId)?.name)
    .filter(Boolean);
  const summary = roleNames.slice(0, 10).join(", ");
  const remaining = roleNames.length > 10 ? `, or ${roleNames.length - 10} other configured role(s)` : "";
  const accessTarget = ACCESS_TARGETS.find((entry) => entry.key === target);
  return `You need one of these roles to use ${accessTarget?.label ?? "this feature"}: ${summary}${remaining}.`;
}

function hasConfiguredControlRole(interaction, target) {
  const roleIds = getConfiguredAccessRoles(interaction.guild, target);
  if (roleIds.length === 0) return false;
  const memberRoleIds = interaction.member?.roles?.cache
    ? [...interaction.member.roles.cache.keys()]
    : Array.isArray(interaction.member?.roles) ? interaction.member.roles : [];
  return roleIds.some((roleId) => memberRoleIds.includes(roleId));
}

function canManageControl(interaction, controlKey, channel) {
  const requiredRoleIds = getConfiguredAccessRoles(interaction.guild, controlKey);
  return requiredRoleIds.length > 0
    ? hasConfiguredControlRole(interaction, controlKey)
    : canManageChannel(interaction.member, channel);
}

function canManageOwnerProfiles(interaction, channel, config) {
  return interaction.member?.id === config.ownerId
    && canManageControl(interaction, "control-profiles", channel);
}

function canUseControl(interaction, controlKey) {
  const requiredRoleIds = getConfiguredAccessRoles(interaction.guild, controlKey);
  return requiredRoleIds.length === 0 || hasConfiguredControlRole(interaction, controlKey);
}

function canManageCoOwners(interaction, config) {
  const requiredRoleIds = getConfiguredAccessRoles(interaction.guild, "control-coowner");
  return requiredRoleIds.length > 0
    ? hasConfiguredControlRole(interaction, "control-coowner")
    : config.ownerId === interaction.member.id;
}

function canTransferOwnership(interaction, config) {
  const requiredRoleIds = getConfiguredAccessRoles(interaction.guild, "control-transfer");
  return requiredRoleIds.length > 0
    ? hasConfiguredControlRole(interaction, "control-transfer")
    : config.ownerId === interaction.member.id;
}

function getGuildRolePage(guild, page = 0) {
  const roles = [...guild.roles.cache.values()]
    .sort((a, b) => b.position - a.position || a.name.localeCompare(b.name));
  const pageCount = Math.max(1, Math.ceil(roles.length / 25));
  const currentPage = Math.max(0, Math.min(Number.isInteger(page) ? page : 0, pageCount - 1));
  return {
    roles: roles.slice(currentPage * 25, (currentPage + 1) * 25),
    pageCount,
    currentPage,
    totalRoleCount: roles.length,
  };
}

function commandAccessPanel(guild, target, notice = "", page = 0) {
  const roleIds = getConfiguredAccessRoles(guild, target);
  const { roles, pageCount, currentPage, totalRoleCount } = getGuildRolePage(guild, page);
  const targetInfo = ACCESS_TARGETS.find((entry) => entry.key === target);
  const targetMenu = new StringSelectMenuBuilder()
    .setCustomId("vchub:admin:target")
    .setPlaceholder(`Access target: ${targetInfo?.label ?? "Choose a command or control"}`)
    .addOptions(ACCESS_TARGETS.map((entry) => ({
      label: entry.label.slice(0, 100),
      value: entry.key,
      description: entry.description.slice(0, 100),
      default: entry.key === target,
    })));
  const roleMenu = new StringSelectMenuBuilder()
    .setCustomId(`vchub:admin:roles:${target}:${currentPage}`)
    .setPlaceholder(`Choose allowed roles (${currentPage + 1}/${pageCount})...`)
    .setMinValues(0)
    .setMaxValues(Math.min(25, Math.max(1, roles.length)));
  if (roles.length) {
    roleMenu.addOptions(roles.map((role) => ({
      label: role.name.slice(0, 100),
      value: role.id,
      default: roleIds.includes(role.id),
    })));
  }

  const roleSummary = roleIds.length
    ? `${roleIds.slice(0, 10).map((roleId) => `<@&${roleId}>`).join(", ")}${roleIds.length > 10 ? `, and ${roleIds.length - 10} more` : ""} (${roleIds.length} total)`
    : "None (the existing access rules still apply).";
  const moderationChannelId = moderationLogChannels.get(guild.id);
  const moderationChannel = moderationChannelId ? guild.channels.cache.get(moderationChannelId) : null;
  const moderationChannelSelect = new ChannelSelectMenuBuilder()
    .setCustomId("vchub:admin:modlog-channel")
    .setPlaceholder(moderationChannel ? `Log channel: #${moderationChannel.name}` : "Select moderation log channel")
    .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    .setMinValues(1)
    .setMaxValues(1);
  const moderationChannelSummary = moderationChannel
    ? `${moderationChannel}`
    : moderationChannelId
      ? "Saved channel is unavailable; select a replacement or clear it."
      : "Not configured.";
  const targetDescription = target?.startsWith("control-")
    ? "Selected roles are required for everyone; with no roles selected, the control keeps its default access rules."
    : "Members need any selected role; built-in permission checks still apply.";
  const roleRange = totalRoleCount
    ? `Showing roles ${currentPage * 25 + 1}-${currentPage * 25 + roles.length} of ${totalRoleCount}.`
    : "No server roles are available to select.";
  const pageButtons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`vchub:admin:page:${target}:${currentPage - 1}`)
      .setLabel("Previous roles")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(currentPage === 0),
    new ButtonBuilder()
      .setCustomId(`vchub:admin:page:${target}:${currentPage + 1}`)
      .setLabel("Next roles")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(currentPage >= pageCount - 1)
  );

  return {
    content: [
      ...(notice ? [notice] : []),
      "## CosmicBot admin",
      `**${targetInfo?.label ?? "this feature"}**`,
      `Roles: ${roleSummary}`,
      `${targetDescription} ${roleRange}`,
      `Log: ${moderationChannelSummary}`,
    ].join("\n"),
    allowedMentions: { parse: [] },
    components: [
      new ActionRowBuilder().addComponents(targetMenu),
      ...(roles.length ? [new ActionRowBuilder().addComponents(roleMenu)] : []),
      pageButtons,
      new ActionRowBuilder().addComponents(moderationChannelSelect),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`vchub:admin:clear:${target}`)
          .setLabel("Clear role requirement")
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId("vchub:admin:modlog-clear")
          .setLabel("Clear log channel")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(!moderationChannelId),
        new ButtonBuilder()
          .setCustomId("vchub:admin:repair")
          .setLabel("Repair saved temp VCs")
          .setStyle(ButtonStyle.Primary)
      ),
    ],
  };
}

async function cleanupStaleTempChannels() {
  for (const [channelId] of [...tempChannels.entries()]) {
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel) throw new Error("not found");
      if (channel.members.size === 0) {
        tempChannels.delete(channelId);
        await logTempChannelAction(channel.guild, "Room deleted", null, channel, ["Reason: automatic empty-room cleanup."]);
        await channel.delete().catch(() => {});
      }
    } catch {
      tempChannels.delete(channelId);
    }
  }
  saveTempChannels();
}

const VOICE_REGIONS = [
  { label: "Automatic", value: "automatic" },
  { label: "US West", value: "us-west" },
  { label: "US East", value: "us-east" },
  { label: "US Central", value: "us-central" },
  { label: "US South", value: "us-south" },
  { label: "Rotterdam", value: "rotterdam" },
  { label: "London", value: "london" },
  { label: "Singapore", value: "singapore" },
  { label: "Sydney", value: "sydney" },
  { label: "Hong Kong", value: "hongkong" },
  { label: "India", value: "india" },
  { label: "Japan", value: "japan" },
  { label: "South Korea", value: "south-korea" },
  { label: "Brazil", value: "brazil" },
  { label: "South Africa", value: "southafrica" },
];

const CONTROL_SETTINGS_PER_PAGE = 8;

function getControlSettings(channel, config) {
  const region = VOICE_REGIONS.find((entry) => entry.value === config.region)?.label ?? "Automatic";
  const ownerStillHere = Boolean(config.ownerId && channel.members.has(config.ownerId));
  return [
    {
      action: "lock",
      title: "Channel lock",
      description: "Prevent members from joining while the channel is locked.",
      label: config.locked ? "Locked" : "Unlocked",
      style: config.locked ? ButtonStyle.Danger : ButtonStyle.Success,
    },
    {
      action: "ban",
      title: "Ban member",
      description: "Block a member in the channel from joining this VC.",
      label: "Ban",
      style: ButtonStyle.Danger,
    },
    {
      action: "rename",
      title: "Channel name",
      description: `Current name: \`${channel.name}\`\nChange the name shown to members.`,
      label: "Edit",
      style: ButtonStyle.Primary,
    },
    {
      action: "size",
      title: "User limit",
      description: `Current limit: ${config.userLimit || "Unlimited"}\nSet the maximum number of members.`,
      label: "Edit",
      style: ButtonStyle.Primary,
    },
    {
      action: "set-status",
      title: "Channel status",
      description: "Set or clear the status displayed for this voice channel.",
      label: "Edit",
      style: ButtonStyle.Primary,
    },
    {
      action: "bitrate",
      title: "Bitrate",
      description: `Current quality: ${config.bitrate / 1000} kbps\nAdjust the voice audio quality.`,
      label: "Edit",
      style: ButtonStyle.Primary,
    },
    {
      action: "region",
      title: "Region",
      description: `Current region: ${region}\nChoose the voice server region.`,
      label: "Edit",
      style: ButtonStyle.Primary,
    },
    {
      action: "info",
      title: "Channel info",
      description: "View the current owner, access, and voice settings.",
      label: "View",
      style: ButtonStyle.Secondary,
    },
    {
      action: "transfer",
      title: "Transfer ownership",
      description: "Give this VC to another member currently in it.",
      label: "Transfer",
      style: ButtonStyle.Primary,
    },
    {
      action: "profiles",
      title: "Settings profiles",
      description: "Save or load your channel name, access lists, and other settings.",
      label: "Manage",
      style: ButtonStyle.Secondary,
    },
    {
      action: "permit",
      title: "Permit member",
      description: "Allow a member in the channel to join this VC.",
      label: "Edit",
      style: ButtonStyle.Secondary,
    },
    {
      action: "coowner",
      title: "Co-owner",
      description: "Add or remove someone who can manage this VC.",
      label: "Edit",
      style: ButtonStyle.Secondary,
    },
    {
      action: "claim",
      title: "Claim channel",
      description: "Claim this VC after its owner has left.",
      label: "Claim",
      style: ButtonStyle.Secondary,
      disabled: ownerStillHere,
    },
    {
      action: "nsfw",
      title: "NSFW",
      description: "Allow age-restricted content in this voice channel.",
      label: config.nsfw ? "On" : "Off",
      style: config.nsfw ? ButtonStyle.Success : ButtonStyle.Danger,
    },
  ];
}

function buildControlPanel(channel, config, page = 0, intro = "") {
  const settings = getControlSettings(channel, config);
  const pageCount = Math.max(1, Math.ceil(settings.length / CONTROL_SETTINGS_PER_PAGE));
  const currentPage = Math.max(0, Math.min(Number.isInteger(page) ? page : 0, pageCount - 1));
  const pageSettings = settings.slice(
    currentPage * CONTROL_SETTINGS_PER_PAGE,
    (currentPage + 1) * CONTROL_SETTINGS_PER_PAGE
  );
  const container = new ContainerBuilder()
    .setAccentColor(0x8b5cf6)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent("## Temporary VC Settings"));

  if (intro) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(intro));
  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));

  for (const setting of pageSettings) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`**${setting.title}**\n${setting.description}`))
        .setButtonAccessory(
          new ButtonBuilder()
            .setCustomId(`vct:setting:${setting.action}:${currentPage}`)
            .setLabel(setting.label)
            .setStyle(setting.style)
            .setDisabled(Boolean(setting.disabled))
        )
    );
  }

  container
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# Page ${currentPage + 1} of ${pageCount}`))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`vct:nav:first:${currentPage}`).setLabel("«").setStyle(ButtonStyle.Secondary).setDisabled(currentPage === 0),
        new ButtonBuilder().setCustomId(`vct:nav:previous:${currentPage}`).setLabel("‹").setStyle(ButtonStyle.Secondary).setDisabled(currentPage === 0),
        new ButtonBuilder().setCustomId(`vct:nav:refresh:${currentPage}`).setLabel("⟳").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`vct:nav:next:${currentPage}`).setLabel("›").setStyle(ButtonStyle.Secondary).setDisabled(currentPage >= pageCount - 1),
        new ButtonBuilder().setCustomId(`vct:nav:last:${currentPage}`).setLabel("»").setStyle(ButtonStyle.Secondary).setDisabled(currentPage >= pageCount - 1)
      )
    );

  return [container];
}

function controlPanelPageFromId(customId) {
  const page = Number.parseInt(customId.split(":").pop(), 10);
  return Number.isInteger(page) && page >= 0 ? page : 0;
}

async function refreshControlPanelMessage(interaction, channel, config) {
  if (!interaction.message) return;
  await interaction.message.edit({
    components: buildControlPanel(channel, config, controlPanelPageFromId(interaction.customId)),
    allowedMentions: { parse: [] },
  }).catch(() => {});
}

async function postControlPanel(channel, content) {
  try {
    const config = tempChannels.get(channel.id);
    const mentionedUsers = [...content.matchAll(/<@!?(\d+)>/g)].map((match) => match[1]);
    await channel.send({
      components: buildControlPanel(channel, config, 0, content),
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { users: mentionedUsers },
    });
    return true;
  } catch (err) {
    console.error(`Failed to post the temp VC control panel in ${channel.id}:`, err);
    return false;
  }
}

async function syncChannelPermissions(channel, config) {
  if (!channel) return;

  const managedMemberIds = new Set([
    config.ownerId,
    client.user.id,
    ...config.coOwners,
    ...config.permitted,
    ...config.banned,
  ].filter(Boolean));
  const overwriteUpdates = new Map();

  for (const overwrite of channel.permissionOverwrites.cache.values()) {
    if (overwrite.type === OverwriteType.Member && !managedMemberIds.has(overwrite.id)) {
      overwriteUpdates.set(overwrite.id, null);
    }
  }

  overwriteUpdates.set(channel.guild.roles.everyone.id, {
    ViewChannel: true,
    Connect: config.locked ? false : true,
    Speak: true,
  });

  if (config.ownerId) {
    overwriteUpdates.set(config.ownerId, {
      ViewChannel: true,
      Connect: true,
      Speak: true,
      ManageChannels: true,
      MoveMembers: true,
    });
  }

  for (const userId of config.coOwners) {
    overwriteUpdates.set(userId, {
      ViewChannel: true,
      Connect: true,
      Speak: true,
      ManageChannels: true,
      MoveMembers: true,
    });
  }

  for (const userId of config.permitted) {
    overwriteUpdates.set(userId, {
      ViewChannel: true,
      Connect: true,
      Speak: true,
    });
  }

  for (const userId of config.banned) {
    overwriteUpdates.set(userId, {
      ViewChannel: true,
      Connect: false,
      Speak: false,
    });
  }

  await Promise.all([...overwriteUpdates].map(([id, permissions]) => (
    permissions
      ? channel.permissionOverwrites.edit(id, permissions).catch(() => {})
      : channel.permissionOverwrites.delete(id).catch(() => {})
  )));
}

async function syncTempChannelSettings(channel, config, name = null) {
  const options = {
    bitrate: config.bitrate || 64000,
    userLimit: config.userLimit || 0,
    nsfw: Boolean(config.nsfw),
    rtcRegion: config.region && config.region !== "automatic" ? config.region : null,
  };
  if (typeof name === "string" && name !== channel.name) options.name = name;
  await channel.edit(options).catch(() => {});
}

async function reapplyTempChannelBan(channel, userId) {
  try {
    await channel.permissionOverwrites.edit(userId, {
      ViewChannel: true,
      Connect: false,
      Speak: false,
    });
    return true;
  } catch (err) {
    console.error(`Failed to reapply VC ban for ${userId} in ${channel.id}:`, err);
    return false;
  }
}

async function reapplySavedTempChannelBans() {
  for (const [channelId, config] of tempChannels) {
    if (config.banned.size === 0) continue;
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildVoice) continue;
    for (const userId of config.banned) {
      await reapplyTempChannelBan(channel, userId);
    }
  }
}

async function repairSavedTempChannels(guild = null) {
  let repaired = 0;
  let rebaned = 0;
  let orphaned = 0;

  for (const [channelId, config] of [...tempChannels]) {
    const channel = guild
      ? await guild.channels.fetch(channelId).catch(() => null)
      : await client.channels.fetch(channelId).catch(() => null);

    if (!channel || channel.type !== ChannelType.GuildVoice) {
      tempChannels.delete(channelId);
      orphaned += 1;
      continue;
    }

    if (guild && channel.guildId !== guild.id) continue;

    await syncChannelPermissions(channel, config);
    if (config.status) {
      await client.rest.put(Routes.channelVoiceStatus(channel.id), {
        body: { status: config.status },
      }).catch(() => {});
    }

    if (config.banned.size > 0) {
      for (const userId of config.banned) {
        await reapplyTempChannelBan(channel, userId);
      }
      rebaned += config.banned.size;
    }

    repaired += 1;
  }

  saveTempChannels();
  return { repaired, rebaned, orphaned };
}

async function cleanupTempChannelsForGuild(guild = null) {
  let removed = 0;

  for (const [channelId, config] of [...tempChannels]) {
    const channel = guild
      ? await guild.channels.fetch(channelId).catch(() => null)
      : await client.channels.fetch(channelId).catch(() => null);

    if (!channel || channel.type !== ChannelType.GuildVoice) {
      tempChannels.delete(channelId);
      removed += 1;
      continue;
    }

    if (guild && channel.guildId !== guild.id) continue;

    const ownerStillHere = Boolean(config.ownerId && channel.members.has(config.ownerId));
    if (channel.members.size === 0 && !ownerStillHere) {
      tempChannels.delete(channelId);
      await logTempChannelAction(channel.guild, "Room deleted", null, channel, ["Reason: admin cleanup of stale empty room."]);
      await channel.delete().catch(() => {});
      removed += 1;
    }
  }

  saveTempChannels();
  return removed;
}

async function seedOwnerProfilesFromActiveChannels() {
  let profilesChanged = false;
  let channelsChanged = false;
  for (const [channelId, config] of tempChannels) {
    if (!config.ownerId) continue;
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildVoice) continue;
    const key = getOwnerPreferenceKey(channel.guildId, config.ownerId);
    if (ownerProfiles.has(key)) continue;

    config.nameOverride ||= channel.name;
    config.status ||= channel.status || "";
    config.profileOwnerId = config.ownerId;
    config.profileName = "Default";
    const profile = normalizeOwnerProfile(config);
    profile.nsfw = false;
    ownerProfiles.set(key, normalizeOwnerProfileSet({
      selectedProfile: "Default",
      profiles: { Default: profile },
    }));
    profilesChanged = true;
    channelsChanged = true;
  }
  if (profilesChanged) saveOwnerProfiles();
  if (channelsChanged) saveTempChannels();
}

function canManageChannel(member, channel) {
  if (!member || !channel) return false;
  const config = tempChannels.get(channel.id);
  if (!config) return false;
  return member.id === config.ownerId || config.coOwners.has(member.id);
}

async function safeReply(interaction, payload) {
  if (!interaction || !interaction.isRepliable?.()) return false;
  try {
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(payload);
    } else {
      await interaction.reply(payload);
    }
    return true;
  } catch {
    return false;
  }
}

async function safeShowModal(interaction, modal) {
  if (!interaction || !interaction.isRepliable?.()) return false;
  try {
    await interaction.showModal(modal);
    return true;
  } catch {
    return false;
  }
}

function buildMemberIdModal(action) {
  const label = action === "permit" ? "Permit member" : "Ban member";
  const input = new TextInputBuilder()
    .setCustomId("user-id")
    .setLabel("Discord user ID or mention")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(25)
    .setPlaceholder("123456789012345678 or <@user_id>");
  return new ModalBuilder()
    .setCustomId(`vct:${action}-id-modal`)
    .setTitle(`${label} by ID`)
    .addComponents(new ActionRowBuilder().addComponents(input));
}

function buildMemberAccessPicker(action) {
  const select = new UserSelectMenuBuilder()
    .setCustomId(`vct:${action}-select`)
    .setPlaceholder("Search all server members...")
    .setMinValues(1)
    .setMaxValues(1);
  const enterId = new ButtonBuilder()
    .setCustomId(`vct:${action}-id`)
    .setLabel("Enter user ID")
    .setStyle(ButtonStyle.Secondary);
  const verb = action === "permit" ? "allow" : "ban";
  return {
    content: `Search for a server member or enter their Discord user ID to ${verb} them ${verb === "allow" ? "into" : "from"} this VC:`,
    components: [new ActionRowBuilder().addComponents(select), new ActionRowBuilder().addComponents(enterId)],
  };
}

function buildOwnerProfilePanel(guildId, userId, pendingProfile = null) {
  const profileSet = getOwnerProfileSet(guildId, userId);
  const highlightedProfile = pendingProfile ?? profileSet.selectedProfile;
  const select = new StringSelectMenuBuilder()
    .setCustomId("vct:profile-select")
    .setPlaceholder("Choose a profile, then press Load...")
    .addOptions([...profileSet.profiles.keys()].slice(0, 25).map((name) => ({
      label: name,
      value: name,
      description: name === profileSet.selectedProfile ? "Selected for your next VC" : "Choose this profile to load",
      default: name === highlightedProfile,
    })));
  const saveCurrent = new ButtonBuilder()
    .setCustomId("vct:profile-save-current")
    .setLabel("Save to selected profile")
    .setStyle(ButtonStyle.Secondary);
  const saveAs = new ButtonBuilder()
    .setCustomId("vct:profile-save-as")
    .setLabel("Save as new profile")
    .setStyle(ButtonStyle.Primary);
  const loadSelected = new ButtonBuilder()
    .setCustomId("vct:profile-load")
    .setLabel("Load profile")
    .setStyle(ButtonStyle.Success);
  const deleteSelected = new ButtonBuilder()
    .setCustomId("vct:profile-delete")
    .setLabel("Delete selected")
    .setStyle(ButtonStyle.Danger)
    .setDisabled(profileSet.profiles.size <= 1);
  return {
    content: "Choose a profile to load it into this VC immediately, or press **Load profile** to apply it again. Room changes automatically save to the profile attached to this channel.",
    components: [
      new ActionRowBuilder().addComponents(select),
      new ActionRowBuilder().addComponents(saveCurrent, loadSelected, saveAs, deleteSelected),
    ],
  };
}

function buildOwnerProfileNameModal() {
  const name = new TextInputBuilder()
    .setCustomId("profile-name")
    .setLabel("Profile name")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(50)
    .setPlaceholder("Gaming, Study, Private...");
  return new ModalBuilder()
    .setCustomId("vct:profile-save-as-modal")
    .setTitle("Save VC profile")
    .addComponents(new ActionRowBuilder().addComponents(name));
}

async function applyOwnerProfileToChannel(channel, config, profileName, owner) {
  const profileSet = getOwnerProfileSet(channel.guildId, owner.id);
  const profile = profileSet.profiles.get(profileName);
  if (!profile) return false;

  const saved = normalizeOwnerProfile(profile);
  config.nameOverride = saved.nameOverride;
  config.status = saved.status;
  config.coOwners = saved.coOwners;
  config.permitted = saved.permitted;
  config.banned = saved.banned;
  config.bitrate = saved.bitrate;
  config.userLimit = saved.userLimit;
  config.nsfw = saved.nsfw;
  config.locked = saved.locked;
  config.region = saved.region;
  config.coOwners.delete(owner.id);
  config.permitted.delete(owner.id);
  config.banned.delete(owner.id);
  config.profileOwnerId = owner.id;
  config.profileName = profileName;
  profileSet.selectedProfile = profileName;

  const channelName = config.nameOverride || `${owner.displayName}'s VC`;
  await Promise.all([
    syncTempChannelSettings(channel, config, channelName),
    syncChannelPermissions(channel, config),
    client.rest.put(Routes.channelVoiceStatus(channel.id), {
      body: { status: config.status || null },
    }).catch(() => {}),
  ]);
  await Promise.all([...config.banned].map((userId) => {
    const bannedMember = channel.members.get(userId);
    return bannedMember?.voice.disconnect().catch(() => {});
  }));

  saveOwnerProfiles();
  saveTempChannels();
  return true;
}

function parseDiscordUserId(input) {
  const match = input.trim().match(/^(?:<@!?(\d{17,20})>|(\d{17,20}))$/);
  return match?.[1] ?? match?.[2] ?? null;
}

async function applyTempChannelMemberAction(interaction, action, targetId) {
  const channel = interaction.member?.voice?.channel;
  const config = channel && tempChannels.get(channel.id);
  const controlKey = `control-${action}`;
  if (!channel || !config || !canManageControl(interaction, controlKey, channel)) {
    await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
    return;
  }

  const targetMember = await interaction.guild.members.fetch(targetId).catch(() => null);
  if (!targetMember) {
    await safeReply(interaction, { content: "That user ID doesn't belong to a current server member.", flags: MessageFlags.Ephemeral });
    return;
  }
  if (targetId === config.ownerId || config.coOwners.has(targetId)) {
    await safeReply(interaction, { content: "The owner and co-owners can't be permitted or banned from their own VC.", flags: MessageFlags.Ephemeral });
    return;
  }

  if (action === "permit") {
    config.banned.delete(targetId);
    config.permitted.add(targetId);
    recordServerAnalytics(interaction.guild.id, "member-permitted");
  } else {
    config.permitted.delete(targetId);
    config.banned.add(targetId);
    recordServerAnalytics(interaction.guild.id, "member-banned");
    if (targetMember.voice.channelId === channel.id) {
      await targetMember.voice.disconnect().catch(() => {});
    }
  }
  await syncChannelPermissions(channel, config);
  persistTempChannel(channel, config);
  await logTempChannelAction(interaction.guild, action === "permit" ? "Member permitted" : "Member banned", interaction.user.id, channel, [`Target: <@${targetId}> (${targetId})`]);
  await safeReply(interaction, {
    content: action === "permit" ? `Permitted ${targetMember} to join this VC.` : `Banned ${targetMember} from this VC.`,
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

client.once("clientReady", async () => {
  console.log(`Logged in as ${client.user.tag}`);
  client.user.setPresence({ activities: [{ name: "Away", type: 3 }], status: "idle" });
  await seedOwnerProfilesFromActiveChannels();
  await cleanupStaleTempChannels();
  console.log("Checked for and cleaned up any stale temp channels from before startup.");
  const repairSummary = await repairSavedTempChannels();
  console.log(`Restored temp VC state: ${repairSummary.repaired} repaired, ${repairSummary.rebaned} bans re-applied, ${repairSummary.orphaned} orphaned entries removed.`);
  setInterval(cleanupStaleTempChannels, 5 * 60 * 1000);
});

loadHubChannels();
loadTempChannels();
loadOwnerProfiles();
loadCommandRoles();
loadModerationLogChannels();

client.on("guildCreate", async (guild) => {
  const welcomeMessage = [
    "Thanks for adding me! Here is how to get started:",
    "- A server admin can run `/vchub setup` and choose the voice channel members will join to create their own temporary VC.",
    "- Run `/vchub diagnostics` to check the hub setup and required permissions.",
    "- Use `/vchub admin` to configure roles for setup, panel posting, and individual temp VC controls.",
    "- In `/vchub admin`, select a text channel for moderation logs (grant View Audit Log so I can identify moderators).",
    "- Members get a control menu in each temporary VC's chat, or can run `/vchub panel` while in their temp VC to post it again.",
  ].join("\n");
  const candidates = [
    guild.systemChannel,
    ...guild.channels.cache.values(),
  ].filter((channel, index, channels) =>
    channel?.type === ChannelType.GuildText && channels.findIndex((candidate) => candidate?.id === channel.id) === index
  );

  for (const channel of candidates) {
    try {
      await channel.send(welcomeMessage);
      return;
    } catch {
      // Try the next text channel the bot can access.
    }
  }
});

client.on("guildMemberAdd", async (member) => {
  for (const [channelId, config] of tempChannels) {
    if (!config.banned.has(member.id)) continue;
    const channel = member.guild.channels.cache.get(channelId)
      ?? await member.guild.channels.fetch(channelId).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildVoice || channel.guildId !== member.guild.id) continue;
    await reapplyTempChannelBan(channel, member.id);
  }
});

client.on("interactionCreate", async (interaction) => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === "commands") {
      const commandList = [
        "## CosmicBot commands",
        "**/commands** — Show every command and what it does.",
        "**/vc setup** — Set the hub channel members join to create temporary VCs.",
        "**/vc panel** — Post the current VC control panel in your temp channel.",
        "**/vc lock** — Lock or unlock the current temporary VC.",
        "**/vc size** — Set the user limit for the current temporary VC.",
        "**/vc permit** — Allow a specific member to join your temporary VC.",
        "**/vc ban** — Block a member from joining your temporary VC.",
        "**/vc claim** — Claim an abandoned temporary VC.",
        "**/vc admin** — Open the admin role and access panel.",
        "**/vc admin-role** — Set the server role that can manage bot settings.",
        "**/vc repair** — Repair saved temp-VC permissions and bans after a restart.",
        "**/vc cleanup** — Remove stale temporary VC entries and invalid rooms.",
        "**/vc diagnostics** — Check hub permissions and bot setup health.",
        "",
        "Use /commands anytime to see the available commands and their purpose.",
      ].join("\n");
      await safeReply(interaction, {
        content: commandList,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === "vc") {
      const sub = interaction.options.getSubcommand();
      if (!enforceRateLimit(interaction, `command:${sub}`, 6)) {
        await safeReply(interaction, {
          content: "You’re sending actions too quickly. Please wait a moment before trying again.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (sub === "admin-role") {
        const isGuildOwner = interaction.guild.ownerId === interaction.user.id;
        if (!isGuildOwner && !interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
          await safeReply(interaction, { content: "You need Manage Server to configure the admin role.", flags: MessageFlags.Ephemeral });
          return;
        }

        const role = interaction.options.getRole("role");
        const roleIdText = interaction.options.getString("role-id");
        let resolvedRole = role;

        if (!resolvedRole && roleIdText) {
          const parsedRoleId = roleIdText.trim();
          resolvedRole = interaction.guild.roles.cache.get(parsedRoleId)
            ?? await interaction.guild.roles.fetch(parsedRoleId).catch(() => null);
        }

        if (!resolvedRole) {
          const saved = setConfiguredAccessRoles(interaction.guild.id, ADMIN_ROLE_KEY, []);
          await safeReply(interaction, {
            content: saved ? "The admin role has been cleared. Server admin permission will be required again." : "Could not clear the admin role from disk.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        const saved = setConfiguredAccessRoles(interaction.guild.id, ADMIN_ROLE_KEY, [resolvedRole.id]);
        await safeReply(interaction, {
          content: saved ? `The admin role is now set to ${resolvedRole}. Members with this role can manage CosmicBot settings.` : "Could not save the admin role to disk.",
          flags: MessageFlags.Ephemeral,
          allowedMentions: { parse: [] },
        });
        return;
      }

      if (sub === "admin") {
        if (!hasConfiguredAdminRole(interaction.guild, interaction.member)) {
          await safeReply(interaction, { content: "You need the configured admin role or Manage Server to configure access roles.", flags: MessageFlags.Ephemeral });
          return;
        }
        await safeReply(interaction, { ...commandAccessPanel(interaction.guild, "setup"), flags: MessageFlags.Ephemeral });
        return;
      }

      if (sub === "diagnostics") {
        if (!hasConfiguredAdminRole(interaction.guild, interaction.member)) {
          await safeReply(interaction, { content: "You need the configured admin role or Manage Server to run setup diagnostics.", flags: MessageFlags.Ephemeral });
          return;
        }
        await safeReply(interaction, {
          content: await buildSetupDiagnostics(interaction.guild),
          flags: MessageFlags.Ephemeral,
          allowedMentions: { parse: [] },
        });
        return;
      }

      if (sub === "repair") {
        if (!hasConfiguredAdminRole(interaction.guild, interaction.member)) {
          await safeReply(interaction, { content: "You need the configured admin role or Manage Server to repair saved temp VC state.", flags: MessageFlags.Ephemeral });
          return;
        }

        const result = await repairSavedTempChannels(interaction.guild);
        await safeReply(interaction, {
          content: [
            "Saved temp VC state repaired.",
            `Recovered rooms: ${result.repaired}`,
            `Reapplied bans: ${result.rebaned}`,
            `Removed invalid entries: ${result.orphaned}`,
            "Permissions and bans were refreshed for existing temp channels.",
          ].join("\n"),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (sub === "cleanup") {
        if (!hasConfiguredAdminRole(interaction.guild, interaction.member)) {
          await safeReply(interaction, { content: "You need the configured admin role or Manage Server to clean up stale temp VCs.", flags: MessageFlags.Ephemeral });
          return;
        }

        const removed = await cleanupTempChannelsForGuild(interaction.guild);
        await safeReply(interaction, {
          content: removed > 0
            ? `Stale temp VC entries were cleaned up: ${removed} removed.`
            : "No stale temp VC entries needed cleanup.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (sub === "setup") {
        if (!canUseConfiguredCommand(interaction, "setup")) {
          await safeReply(interaction, { content: roleAccessDeniedMessage(interaction.guild, "setup"), flags: MessageFlags.Ephemeral });
          return;
        }
        if (!interaction.memberPermissions.has(PermissionsBitField.Flags.ManageChannels)) {
          await safeReply(interaction, { content: "You need Manage Channels.", flags: MessageFlags.Ephemeral });
          return;
        }

        const channel = interaction.options.getChannel("channel");
        if (!channel || channel.type !== 2) {
          await safeReply(interaction, { content: "Please pick a valid voice channel.", flags: MessageFlags.Ephemeral });
          return;
        }

        hubChannels.set(interaction.guild.id, channel.id);
        saveHubChannels();
        await safeReply(interaction, { content: `${channel} is now the hub channel.`, flags: MessageFlags.Ephemeral });
        return;
      }

      if (sub === "panel") {
        if (!canUseConfiguredCommand(interaction, "panel")) {
          await safeReply(interaction, { content: roleAccessDeniedMessage(interaction.guild, "panel"), flags: MessageFlags.Ephemeral });
          return;
        }
        const channel = interaction.member.voice?.channel;
        if (!channel || !tempChannels.has(channel.id)) {
          await safeReply(interaction, { content: "You need to be in your custom voice channel first.", flags: MessageFlags.Ephemeral });
          return;
        }

        const posted = await postControlPanel(channel, "Use this menu to manage your temporary voice channel.");
        await safeReply(interaction, {
          content: posted
            ? `The control menu was posted in ${channel}'s chat.`
            : `I couldn't post in ${channel}'s chat. Check that I have View Channel, Connect, Send Messages, and Read Message History permissions there.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (sub === "lock") {
        const channel = interaction.member.voice?.channel;
        if (!channel || !tempChannels.has(channel.id)) {
          await safeReply(interaction, { content: "You need to be in your custom voice channel first.", flags: MessageFlags.Ephemeral });
          return;
        }
        if (!canManageControl(interaction, "control-lock", channel)) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }

        const stateInput = interaction.options.getString("state") || "toggle";
        const config = tempChannels.get(channel.id);
        const nextState = stateInput === "on" ? true : stateInput === "off" ? false : !config.locked;
        config.locked = nextState;
        await syncChannelPermissions(channel, config);
        persistTempChannel(channel, config);
        await logTempChannelAction(interaction.guild, "Channel lock changed", interaction.user.id, channel, [`Locked: ${config.locked ? "Yes" : "No"}`]);
        await safeReply(interaction, { content: config.locked ? "Channel is now **locked**." : "Channel is now **unlocked**.", flags: MessageFlags.Ephemeral });
        return;
      }

      if (sub === "size") {
        const channel = interaction.member.voice?.channel;
        if (!channel || !tempChannels.has(channel.id)) {
          await safeReply(interaction, { content: "You need to be in your custom voice channel first.", flags: MessageFlags.Ephemeral });
          return;
        }
        if (!canManageControl(interaction, "control-size", channel)) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }

        const value = Math.max(0, Math.min(99, interaction.options.getInteger("limit", true)));
        const config = tempChannels.get(channel.id);
        config.userLimit = value;
        await channel.setUserLimit(value).catch(() => {});
        persistTempChannel(channel, config);
        await logTempChannelAction(interaction.guild, "Channel size changed", interaction.user.id, channel, [`User limit: ${value || "unlimited"}`]);
        await safeReply(interaction, { content: `Channel size set to **${value || "unlimited"}**.`, flags: MessageFlags.Ephemeral });
        return;
      }

      if (sub === "permit" || sub === "ban") {
        const user = interaction.options.getUser("user", true);
        await applyTempChannelMemberAction(interaction, sub, user.id);
        return;
      }

      if (sub === "claim") {
        const channel = interaction.member.voice?.channel;
        if (!channel || !tempChannels.has(channel.id)) {
          await safeReply(interaction, { content: "You need to be in your custom voice channel first.", flags: MessageFlags.Ephemeral });
          return;
        }

        const config = tempChannels.get(channel.id);
        const ownerId = config.ownerId;
        if (!ownerId || ownerId === interaction.user.id) {
          await safeReply(interaction, { content: "You already own this channel or it is not abandoned.", flags: MessageFlags.Ephemeral });
          return;
        }

        const ownerMember = channel.guild.members.cache.get(ownerId)
          ?? await channel.guild.members.fetch(ownerId).catch(() => null);
        if (ownerMember && channel.members.has(ownerId)) {
          await safeReply(interaction, { content: "This channel still has its owner in it. You cannot claim it while they are present.", flags: MessageFlags.Ephemeral });
          return;
        }

        if (!canUseControl(interaction, "control-claim")) {
          await safeReply(interaction, { content: roleAccessDeniedMessage(interaction.guild, "control-claim"), flags: MessageFlags.Ephemeral });
          return;
        }

        config.ownerId = interaction.user.id;
        config.coOwners.delete(interaction.user.id);
        config.profileOwnerId = interaction.user.id;
        config.profileName = null;
        await syncTempChannelSettings(channel, config, `${interaction.user.displayName}'s VC`);
        await syncChannelPermissions(channel, config);
        persistTempChannel(channel, config);
        await logTempChannelAction(interaction.guild, "Voice channel claimed", interaction.user.id, channel, [`Previous owner: <@${ownerId}> (${ownerId})`]);
        await safeReply(interaction, { content: `You have claimed **${channel.name}**.`, flags: MessageFlags.Ephemeral });
        return;
      }
    }

    if (interaction.isStringSelectMenu() && interaction.customId === "vchub:admin:target") {
      if (!enforceRateLimit(interaction, "admin:target", 5)) {
        await safeReply(interaction, { content: "Too many admin actions. Please wait a moment and try again.", flags: MessageFlags.Ephemeral });
        return;
      }
      if (!hasConfiguredAdminRole(interaction.guild, interaction.member)) {
        await safeReply(interaction, { content: "You need the configured admin role or Manage Server to configure access roles.", flags: MessageFlags.Ephemeral });
        return;
      }
      const target = interaction.values[0];
      if (!ACCESS_ROLE_KEYS.includes(target)) {
        await safeReply(interaction, { content: "That command or control cannot be configured here.", flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.update(commandAccessPanel(interaction.guild, target));
      return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId.startsWith("vchub:admin:roles:")) {
      if (!enforceRateLimit(interaction, "admin:role-config", 5)) {
        await safeReply(interaction, { content: "Too many admin actions. Please wait a moment and try again.", flags: MessageFlags.Ephemeral });
        return;
      }
      if (!hasConfiguredAdminRole(interaction.guild, interaction.member)) {
        await safeReply(interaction, { content: "You need the configured admin role or Manage Server to configure access roles.", flags: MessageFlags.Ephemeral });
        return;
      }
      const [target, pageText] = interaction.customId.slice("vchub:admin:roles:".length).split(":");
      const page = Number.parseInt(pageText, 10);
      if (!ACCESS_ROLE_KEYS.includes(target) || !Number.isInteger(page) || page < 0) {
        await safeReply(interaction, { content: "That command or control cannot be configured here.", flags: MessageFlags.Ephemeral });
        return;
      }
      const pageRoleIds = new Set(getGuildRolePage(interaction.guild, page).roles.map((role) => role.id));
      const otherPageRoleIds = getConfiguredAccessRoles(interaction.guild, target)
        .filter((roleId) => !pageRoleIds.has(roleId));
      const selectedPageRoleIds = interaction.values.filter((roleId) => pageRoleIds.has(roleId));
      const saved = setConfiguredAccessRoles(interaction.guild.id, target, [
        ...otherPageRoleIds,
        ...selectedPageRoleIds,
      ]);
      await interaction.update(commandAccessPanel(
        interaction.guild,
        target,
        saved ? "Role access saved." : "Could not save role access to disk; these changes may not survive a restart.",
        page
      ));
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith("vchub:admin:page:")) {
      if (!enforceRateLimit(interaction, "admin:page", 5)) {
        await safeReply(interaction, { content: "Too many admin actions. Please wait a moment and try again.", flags: MessageFlags.Ephemeral });
        return;
      }
      if (!hasConfiguredAdminRole(interaction.guild, interaction.member)) {
        await safeReply(interaction, { content: "You need the configured admin role or Manage Server to configure access roles.", flags: MessageFlags.Ephemeral });
        return;
      }
      const [target, pageText] = interaction.customId.slice("vchub:admin:page:".length).split(":");
      const page = Number.parseInt(pageText, 10);
      if (!ACCESS_ROLE_KEYS.includes(target) || !Number.isInteger(page) || page < 0) {
        await safeReply(interaction, { content: "That command or control cannot be configured here.", flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.update(commandAccessPanel(interaction.guild, target, "", page));
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith("vchub:admin:clear:")) {
      if (!enforceRateLimit(interaction, "admin:clear", 5)) {
        await safeReply(interaction, { content: "Too many admin actions. Please wait a moment and try again.", flags: MessageFlags.Ephemeral });
        return;
      }
      if (!hasConfiguredAdminRole(interaction.guild, interaction.member)) {
        await safeReply(interaction, { content: "You need the configured admin role or Manage Server to configure access roles.", flags: MessageFlags.Ephemeral });
        return;
      }
      const target = interaction.customId.slice("vchub:admin:clear:".length);
      if (!ACCESS_ROLE_KEYS.includes(target)) {
        await safeReply(interaction, { content: "That command or control cannot be configured here.", flags: MessageFlags.Ephemeral });
        return;
      }
      const saved = setConfiguredAccessRoles(interaction.guild.id, target, []);
      await interaction.update(commandAccessPanel(
        interaction.guild,
        target,
        saved ? "Role requirement cleared." : "Could not save the change to disk; it may not survive a restart."
      ));
      return;
    }

    if (interaction.isButton() && interaction.customId === "vchub:admin:repair") {
      if (!enforceRateLimit(interaction, "admin:repair", 5)) {
        await safeReply(interaction, { content: "Too many admin actions. Please wait a moment and try again.", flags: MessageFlags.Ephemeral });
        return;
      }
      if (!hasConfiguredAdminRole(interaction.guild, interaction.member)) {
        await safeReply(interaction, { content: "You need the configured admin role or Manage Server to repair temporary voice channels.", flags: MessageFlags.Ephemeral });
        return;
      }

      const result = await repairSavedTempChannels(interaction.guild);
      await interaction.update(commandAccessPanel(
        interaction.guild,
        "setup",
        [
          "Saved temp VC state repaired.",
          `Recovered rooms: ${result.repaired}`,
          `Reapplied bans: ${result.rebaned}`,
          `Removed invalid entries: ${result.orphaned}`,
        ].join("\n")
      ));
      return;
    }

    if (interaction.isChannelSelectMenu() && interaction.customId === "vchub:admin:modlog-channel") {
      if (!enforceRateLimit(interaction, "admin:modlog", 5)) {
        await safeReply(interaction, { content: "Too many admin actions. Please wait a moment and try again.", flags: MessageFlags.Ephemeral });
        return;
      }
      if (!hasConfiguredAdminRole(interaction.guild, interaction.member)) {
        await safeReply(interaction, { content: "You need the configured admin role or Manage Server to configure the moderation log channel.", flags: MessageFlags.Ephemeral });
        return;
      }
      const channel = interaction.guild.channels.cache.get(interaction.values[0])
        ?? await interaction.guild.channels.fetch(interaction.values[0]).catch(() => null);
      if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
        await interaction.update(commandAccessPanel(interaction.guild, "setup", "Choose a server text channel for moderation logs."));
        return;
      }
      const botMember = interaction.guild.members.me ?? await interaction.guild.members.fetchMe().catch(() => null);
      if (!botMember?.permissions.has(PermissionsBitField.Flags.ViewAuditLog)) {
        await interaction.update(commandAccessPanel(interaction.guild, "setup", "Grant the bot View Audit Log before selecting a moderation log channel."));
        return;
      }
      const permissions = botMember ? channel.permissionsFor(botMember) : null;
      if (!permissions?.has(PermissionsBitField.Flags.ViewChannel) || !permissions.has(PermissionsBitField.Flags.SendMessages)) {
        await interaction.update(commandAccessPanel(interaction.guild, "setup", `I need View Channel and Send Messages in ${channel} before it can receive moderation logs.`));
        return;
      }

      const previousChannelId = moderationLogChannels.get(interaction.guild.id);
      moderationLogChannels.set(interaction.guild.id, channel.id);
      if (!saveModerationLogChannels()) {
        if (previousChannelId) moderationLogChannels.set(interaction.guild.id, previousChannelId);
        else moderationLogChannels.delete(interaction.guild.id);
        await interaction.update(commandAccessPanel(interaction.guild, "setup", "Could not save the moderation log channel."));
        return;
      }
      const confirmation = await channel.send({
        content: "Moderation logging is enabled for this server.",
        allowedMentions: { parse: [] },
      }).then(() => true).catch(() => false);
      if (!confirmation) {
        if (previousChannelId) moderationLogChannels.set(interaction.guild.id, previousChannelId);
        else moderationLogChannels.delete(interaction.guild.id);
        saveModerationLogChannels();
        await interaction.update(commandAccessPanel(interaction.guild, "setup", `I couldn't post in ${channel}; the previous log channel setting was restored.`));
        return;
      }
      await interaction.update(commandAccessPanel(interaction.guild, "setup", `Moderation logs will be posted in ${channel}.`));
      return;
    }

    if (interaction.isButton() && interaction.customId === "vchub:admin:modlog-clear") {
      if (!enforceRateLimit(interaction, "admin:modlog-clear", 5)) {
        await safeReply(interaction, { content: "Too many admin actions. Please wait a moment and try again.", flags: MessageFlags.Ephemeral });
        return;
      }
      const isGuildOwner = interaction.guild.ownerId === interaction.user.id;
      if (!isGuildOwner && !interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
        await safeReply(interaction, { content: "You need Manage Server to configure the moderation log channel.", flags: MessageFlags.Ephemeral });
        return;
      }
      moderationLogChannels.delete(interaction.guild.id);
      const saved = saveModerationLogChannels();
      await interaction.update(commandAccessPanel(
        interaction.guild,
        "setup",
        saved ? "Moderation log channel cleared." : "Could not save the change to disk; it may not survive a restart."
      ));
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith("vct:nav:")) {
      if (!enforceRateLimit(interaction, "vc-panel-navigation", 12)) {
        await safeReply(interaction, { content: "You’re scrolling through the panel too quickly. Please slow down.", flags: MessageFlags.Ephemeral });
        return;
      }
      const channel = interaction.member.voice?.channel;
      const config = channel && tempChannels.get(channel.id);
      if (!channel || !config) {
        await safeReply(interaction, { content: "Join your custom VC first.", flags: MessageFlags.Ephemeral });
        return;
      }
      const [, , action, pageText] = interaction.customId.split(":");
      const currentPage = Number.parseInt(pageText, 10);
      const pageCount = Math.ceil(getControlSettings(channel, config).length / CONTROL_SETTINGS_PER_PAGE);
      if (!Number.isInteger(currentPage) || currentPage < 0 || !["first", "previous", "refresh", "next", "last"].includes(action)) {
        await safeReply(interaction, { content: "That settings page is no longer available.", flags: MessageFlags.Ephemeral });
        return;
      }
      const nextPage = action === "first" ? 0
        : action === "previous" ? currentPage - 1
          : action === "next" ? currentPage + 1
            : action === "last" ? pageCount - 1
              : currentPage;
      await interaction.update({
        components: buildControlPanel(channel, config, nextPage),
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (
      (interaction.isButton() && interaction.customId.startsWith("vct:setting:")) ||
      (interaction.isStringSelectMenu() && interaction.customId === "vct:control")
    ) {
      if (!enforceRateLimit(interaction, "vc-control-action", 12)) {
        await safeReply(interaction, { content: "Too many room actions in a short period. Please wait a moment.", flags: MessageFlags.Ephemeral });
        return;
      }
      const settingParts = interaction.isButton() ? interaction.customId.split(":") : [];
      const controlAction = interaction.isButton() ? settingParts[2] : interaction.values[0];
      const controlPage = interaction.isButton() ? Number.parseInt(settingParts[3], 10) || 0 : 0;
      const controlId = `vct:${controlAction}`;
      const member = interaction.member;
      const channel = member.voice?.channel;
      if (!channel || !tempChannels.has(channel.id)) {
        await safeReply(interaction, { content: "Join your custom VC first.", flags: MessageFlags.Ephemeral });
        return;
      }

      const config = tempChannels.get(channel.id);
      const control = INTERFACE_CONTROLS.find((entry) =>
        entry.action === controlAction || (entry.action === "info" && controlAction === "status")
      );
      const canManage = control
        ? canManageControl(interaction, control.key, channel)
        : canManageChannel(member, channel);
      if (control && !canUseControl(interaction, control.key)) {
        await safeReply(interaction, { content: roleAccessDeniedMessage(interaction.guild, control.key), flags: MessageFlags.Ephemeral });
        return;
      }

      if (controlId === "vct:profiles") {
        if (!canManageOwnerProfiles(interaction, channel, config)) {
          await safeReply(interaction, { content: "Only this channel's owner can manage personal settings profiles.", flags: MessageFlags.Ephemeral });
          return;
        }
        if (interaction.message) {
          ownerProfilePanelContexts.set(
            getOwnerProfilePanelKey(interaction.guild.id, member.id, channel.id),
            { message: interaction.message, page: controlPage }
          );
        }
        await safeReply(interaction, {
          ...buildOwnerProfilePanel(interaction.guild.id, member.id),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (controlId === "vct:rename") {
        if (!canManage) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        const modal = new ModalBuilder().setCustomId(`vct:rename-modal:${controlPage}`).setTitle("Rename channel");
        const input = new TextInputBuilder().setCustomId("name").setLabel("New channel name").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100);
        modal.addComponents(new ActionRowBuilder().addComponents(input));
        await safeShowModal(interaction, modal);
        return;
      }

      if (controlId === "vct:size") {
        if (!canManage) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        const modal = new ModalBuilder().setCustomId(`vct:size-modal:${controlPage}`).setTitle("Set channel size");
        const input = new TextInputBuilder().setCustomId("size").setLabel("User limit (0 = unlimited)").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(2);
        modal.addComponents(new ActionRowBuilder().addComponents(input));
        await safeShowModal(interaction, modal);
        return;
      }

      if (controlId === "vct:bitrate") {
        if (!canManage) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        const modal = new ModalBuilder().setCustomId(`vct:bitrate-modal:${controlPage}`).setTitle("Set bitrate");
        const input = new TextInputBuilder().setCustomId("bitrate").setLabel("Bitrate in kbps").setStyle(TextInputStyle.Short).setRequired(true).setPlaceholder("64");
        modal.addComponents(new ActionRowBuilder().addComponents(input));
        await safeShowModal(interaction, modal);
        return;
      }

      if (controlId === "vct:region") {
        if (!canManage) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        const select = new StringSelectMenuBuilder()
          .setCustomId("vct:region-select")
          .setPlaceholder("Choose a region...")
          .addOptions(VOICE_REGIONS.map((region) => ({ label: region.label, value: region.value })));
        await safeReply(interaction, { content: "Pick a region:", components: [new ActionRowBuilder().addComponents(select)], flags: MessageFlags.Ephemeral });
        return;
      }

      if (controlId === "vct:set-status") {
        if (!canManage) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        const modal = new ModalBuilder().setCustomId(`vct:status-modal:${controlPage}`).setTitle("Edit channel status");
        const input = new TextInputBuilder()
          .setCustomId("status")
          .setLabel("Status (leave blank to clear)")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false)
          .setMaxLength(500)
          .setPlaceholder("What are you doing in this voice channel?");
        modal.addComponents(new ActionRowBuilder().addComponents(input));
        await safeShowModal(interaction, modal);
        return;
      }

      if (controlId === "vct:nsfw") {
        if (!canManage) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        config.nsfw = !config.nsfw;
        await channel.setNSFW(config.nsfw).catch(() => {});
        persistTempChannel(channel, config);
        await logTempChannelAction(interaction.guild, "NSFW setting changed", interaction.user.id, channel, [`NSFW: ${config.nsfw ? "On" : "Off"}`]);
        if (interaction.isButton()) {
          await interaction.update({ components: buildControlPanel(channel, config, controlPage), allowedMentions: { parse: [] } });
        } else {
          await safeReply(interaction, { content: config.nsfw ? "Channel is now **NSFW**." : "Channel is now **SFW**.", flags: MessageFlags.Ephemeral });
        }
        return;
      }

      if (controlId === "vct:lock") {
        if (!canManage) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        config.locked = !config.locked;
        await syncChannelPermissions(channel, config);
        persistTempChannel(channel, config);
        await logTempChannelAction(interaction.guild, "Channel lock changed", interaction.user.id, channel, [`Locked: ${config.locked ? "Yes" : "No"}`]);
        if (interaction.isButton()) {
          await interaction.update({ components: buildControlPanel(channel, config, controlPage), allowedMentions: { parse: [] } });
        } else {
          await safeReply(interaction, { content: config.locked ? "Channel is now **locked**." : "Channel is now **unlocked**.", flags: MessageFlags.Ephemeral });
        }
        return;
      }

      if (controlId === "vct:permit") {
        if (!canManage) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        await safeReply(interaction, { ...buildMemberAccessPicker("permit"), flags: MessageFlags.Ephemeral });
        return;
      }

      if (controlId === "vct:ban") {
        if (!canManage) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        await safeReply(interaction, { ...buildMemberAccessPicker("ban"), flags: MessageFlags.Ephemeral });
        return;
      }

      if (controlId === "vct:coowner") {
        if (!canManageCoOwners(interaction, config)) {
          await safeReply(interaction, { content: "Only the owner can manage co-owners.", flags: MessageFlags.Ephemeral });
          return;
        }
        const members = [...channel.members.values()].filter((m) => m.id !== config.ownerId);
        if (members.length === 0) {
          await safeReply(interaction, { content: "No users are in the channel to assign.", flags: MessageFlags.Ephemeral });
          return;
        }
        const select = new StringSelectMenuBuilder()
          .setCustomId("vct:coowner-select")
          .setPlaceholder("Add/remove co-owner...")
          .addOptions(members.slice(0, 25).map((candidate) => ({
            label: candidate.displayName.slice(0, 100),
            value: candidate.id,
          })));
        await safeReply(interaction, { content: "Choose a co-owner:", components: [new ActionRowBuilder().addComponents(select)], flags: MessageFlags.Ephemeral });
        return;
      }

      if (controlId === "vct:transfer") {
        if (!canTransferOwnership(interaction, config)) {
          await safeReply(interaction, { content: "Only the channel owner or a role authorized for ownership transfer can do this.", flags: MessageFlags.Ephemeral });
          return;
        }
        const members = [...channel.members.values()].filter((candidate) => candidate.id !== config.ownerId);
        if (members.length === 0) {
          await safeReply(interaction, { content: "No other members are in the channel to transfer ownership to.", flags: MessageFlags.Ephemeral });
          return;
        }
        const select = new StringSelectMenuBuilder()
          .setCustomId(`vct:transfer-select:${controlPage}`)
          .setPlaceholder("Choose the new owner...")
          .addOptions(members.slice(0, 25).map((candidate) => ({
            label: candidate.displayName.slice(0, 100),
            value: candidate.id,
          })));
        await safeReply(interaction, { content: "Transfer ownership to:", components: [new ActionRowBuilder().addComponents(select)], flags: MessageFlags.Ephemeral });
        return;
      }

      if (controlId === "vct:claim") {
        const ownerStillHere = channel.members.has(config.ownerId);
        if (ownerStillHere) {
          await safeReply(interaction, { content: "The current owner is still in the channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        const existingRoom = await findOwnedTempChannel(interaction.guild, member.id, channel.id);
        if (existingRoom) {
          await safeReply(interaction, { content: `You already own ${existingRoom}. Transfer it or leave it before claiming another room.`, flags: MessageFlags.Ephemeral });
          return;
        }
        const profileSet = getOwnerProfileSet(interaction.guild.id, member.id);
        if (profileSet.profiles.size >= MAX_OWNER_PROFILES) {
          await safeReply(interaction, { content: "Your profile list is full. Delete a profile before claiming this room.", flags: MessageFlags.Ephemeral });
          return;
        }
        const previousOwnerId = config.ownerId;
        config.ownerId = member.id;
        config.coOwners.delete(member.id);
        config.permitted.delete(member.id);
        config.banned.delete(member.id);
        const profileName = saveOwnershipProfile(interaction.guild.id, member.id, `Claimed ${channel.name}`, config);
        config.profileOwnerId = member.id;
        config.profileName = profileName;
        await syncChannelPermissions(channel, config);
        persistTempChannel(channel, config);
        await logTempChannelAction(interaction.guild, "Room claimed", interaction.user.id, channel, [`Previous owner: <@${previousOwnerId}> (${previousOwnerId})`, `Saved profile: ${profileName ?? "not saved"}`]);
        if (!profileName) {
          await safeReply(interaction, { content: "You now own this channel, but I couldn't save its settings as a profile.", flags: MessageFlags.Ephemeral });
          return;
        }
        if (interaction.isButton()) {
          await interaction.update({ components: buildControlPanel(channel, config, controlPage), allowedMentions: { parse: [] } });
        } else {
          await safeReply(interaction, { content: "You now own this channel.", flags: MessageFlags.Ephemeral });
        }
        return;
      }

      if (controlId === "vct:info" || controlId === "vct:status") {
        await safeReply(interaction, {
          content: [
            `Owner: <@${config.ownerId}>`,
            `Co-owners: ${config.coOwners.size ? [...config.coOwners].map((id) => `<@${id}>`).join(", ") : "None"}`,
            `Size: ${config.userLimit || "Unlimited"}`,
            `Bitrate: ${config.bitrate / 1000} kbps`,
            `Region: ${VOICE_REGIONS.find((r) => r.value === config.region)?.label ?? "Automatic"}`,
            `NSFW: ${config.nsfw ? "On" : "Off"}`,
            `Locked: ${config.locked ? "Yes" : "No"}`,
            `Permitted: ${config.permitted.size ? [...config.permitted].map((id) => `<@${id}>`).join(", ") : "None"}`,
            `Banned: ${config.banned.size ? [...config.banned].map((id) => `<@${id}>`).join(", ") : "None"}`,
          ].join("\n"),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
    }

    if (interaction.isStringSelectMenu() && interaction.customId === "vct:region-select") {
      const channel = interaction.member.voice?.channel;
      const config = channel && tempChannels.get(channel.id);
      if (!channel || !config || !canManageControl(interaction, "control-region", channel)) {
        await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
        return;
      }
      config.region = interaction.values[0] || "automatic";
      await channel.setRTCRegion(config.region === "automatic" ? null : config.region).catch(() => {});
      persistTempChannel(channel, config);
      const regionLabel = VOICE_REGIONS.find((region) => region.value === config.region)?.label ?? "Automatic";
      await logTempChannelAction(interaction.guild, "Voice region changed", interaction.user.id, channel, [`Region: ${regionLabel}`]);
      await safeReply(interaction, {
        content: `Voice region set to **${regionLabel}**.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.isButton() && ["vct:permit-id", "vct:ban-id"].includes(interaction.customId)) {
      const action = interaction.customId === "vct:permit-id" ? "permit" : "ban";
      const channel = interaction.member?.voice?.channel;
      if (!channel || !tempChannels.has(channel.id) || !canManageControl(interaction, `control-${action}`, channel)) {
        await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
        return;
      }
      await safeShowModal(interaction, buildMemberIdModal(action));
      return;
    }

    if (interaction.isButton() && ["vct:profile-save-current", "vct:profile-save-as", "vct:profile-delete"].includes(interaction.customId)) {
      const channel = interaction.member?.voice?.channel;
      const config = channel && tempChannels.get(channel.id);
      if (!channel || !config || !canManageOwnerProfiles(interaction, channel, config)) {
        await safeReply(interaction, { content: "Only this channel's owner can manage personal settings profiles.", flags: MessageFlags.Ephemeral });
        return;
      }
      if (interaction.customId === "vct:profile-delete") {
        const profileSet = getOwnerProfileSet(interaction.guild.id, config.ownerId);
        const deletedName = profileSet.selectedProfile;
        const wasLoadedHere = config.profileOwnerId === config.ownerId && config.profileName === deletedName;
        const nextProfile = deleteOwnerProfile(interaction.guild.id, config.ownerId, deletedName);
        if (!nextProfile) {
          await safeReply(interaction, { content: "Keep at least one profile, and check that the profile was saved successfully.", flags: MessageFlags.Ephemeral });
          return;
        }
        if (wasLoadedHere) await applyOwnerProfileToChannel(channel, config, nextProfile, interaction.member);
        await logTempChannelAction(interaction.guild, "Settings profile deleted", interaction.user.id, channel, [`Profile: ${deletedName}`]);
        await interaction.update({
          ...buildOwnerProfilePanel(interaction.guild.id, config.ownerId),
          content: wasLoadedHere
            ? `Deleted **${deletedName}** and loaded **${nextProfile}** into this room.`
            : `Deleted **${deletedName}**.`,
          allowedMentions: { parse: [] },
        });
        return;
      }
      if (interaction.customId === "vct:profile-save-as") {
        await safeShowModal(interaction, buildOwnerProfileNameModal());
        return;
      }

      const profileSet = getOwnerProfileSet(interaction.guild.id, config.ownerId);
      config.profileOwnerId = config.ownerId;
      config.profileName = profileSet.selectedProfile;
      const saved = saveChannelOwnerProfile(channel, config);
      saveTempChannels();
      if (!saved) {
        await safeReply(interaction, { content: "I couldn't save the selected profile to disk.", flags: MessageFlags.Ephemeral });
        return;
      }
      await logTempChannelAction(interaction.guild, "Settings profile saved", interaction.user.id, channel, [`Profile: ${profileSet.selectedProfile}`]);
      await interaction.update({
        ...buildOwnerProfilePanel(interaction.guild.id, config.ownerId),
        content: `Saved the current room to **${profileSet.selectedProfile}**. Changes will keep saving to this profile.`,
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (interaction.isUserSelectMenu() && ["vct:permit-select", "vct:ban-select"].includes(interaction.customId)) {
      const action = interaction.customId === "vct:permit-select" ? "permit" : "ban";
      await applyTempChannelMemberAction(interaction, action, interaction.values[0]);
      return;
    }

    if (interaction.isButton() && interaction.customId === "vct:profile-load") {
      const channel = interaction.member?.voice?.channel;
      const config = channel && tempChannels.get(channel.id);
      if (!channel || !config || !canManageOwnerProfiles(interaction, channel, config)) {
        await safeReply(interaction, { content: "Only this channel's owner can manage personal settings profiles.", flags: MessageFlags.Ephemeral });
        return;
      }
      const profileSet = getOwnerProfileSet(interaction.guild.id, config.ownerId);
      const profileName = pendingOwnerProfileLoads.get(interaction.message.id) ?? profileSet.selectedProfile;
      if (!profileSet.profiles.has(profileName)) {
        await safeReply(interaction, { content: "Choose an available profile before loading it.", flags: MessageFlags.Ephemeral });
        return;
      }

      await interaction.deferUpdate();
      const panelKey = getOwnerProfilePanelKey(interaction.guild.id, config.ownerId, channel.id);
      const panelContext = ownerProfilePanelContexts.get(panelKey);
      const profilePage = Math.floor(
        getControlSettings(channel, config).findIndex((setting) => setting.action === "profiles")
          / CONTROL_SETTINGS_PER_PAGE
      );
      const panelPage = panelContext?.page ?? profilePage;
      if (panelContext?.message?.edit) {
        await panelContext.message.edit({
          components: buildControlPanel(channel, config, panelPage, `Loading profile **${profileName}**...`),
          allowedMentions: { parse: [] },
        }).catch(() => {});
      }

      const loaded = await applyOwnerProfileToChannel(channel, config, profileName, interaction.member).catch((err) => {
        console.error(`Failed to load VC profile ${profileName} into ${channel.id}:`, err);
        return false;
      });
      if (loaded) {
        pendingOwnerProfileLoads.set(interaction.message.id, profileName);
        await logTempChannelAction(interaction.guild, "Settings profile loaded", interaction.user.id, channel, [`Profile: ${profileName}`]);
      }
      if (panelContext?.message?.edit) {
        await panelContext.message.edit({
          components: buildControlPanel(channel, config, panelPage, loaded ? "" : `Couldn't load profile **${profileName}**.`),
          allowedMentions: { parse: [] },
        }).catch(() => {});
      }
      await interaction.editReply({
        ...buildOwnerProfilePanel(interaction.guild.id, config.ownerId, loaded ? profileName : null),
        content: loaded
          ? `Loaded **${profileName}** into this VC. The in-channel panel has been refreshed.`
          : `Couldn't load **${profileName}**. Check the bot's channel permissions and try again.`,
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === "vct:profile-select") {
      const channel = interaction.member?.voice?.channel;
      const config = channel && tempChannels.get(channel.id);
      if (!channel || !config || !canManageOwnerProfiles(interaction, channel, config)) {
        await safeReply(interaction, { content: "Only this channel's owner can manage personal settings profiles.", flags: MessageFlags.Ephemeral });
        return;
      }
      const profileName = interaction.values[0];
      const profileSet = getOwnerProfileSet(interaction.guild.id, config.ownerId);
      if (!profileSet.profiles.has(profileName)) {
        await safeReply(interaction, { content: "That saved profile is no longer available.", flags: MessageFlags.Ephemeral });
        return;
      }
      pendingOwnerProfileLoads.set(interaction.message.id, profileName);
      await interaction.deferUpdate();
      const panelKey = getOwnerProfilePanelKey(interaction.guild.id, config.ownerId, channel.id);
      const panelContext = ownerProfilePanelContexts.get(panelKey);
      const profilePage = Math.floor(
        getControlSettings(channel, config).findIndex((setting) => setting.action === "profiles")
          / CONTROL_SETTINGS_PER_PAGE
      );
      const panelPage = panelContext?.page ?? profilePage;
      await interaction.editReply({
        ...buildOwnerProfilePanel(interaction.guild.id, config.ownerId, profileName),
        content: `Loading profile **${profileName}**...`,
        allowedMentions: { parse: [] },
      });
      if (panelContext?.message?.edit) {
        await panelContext.message.edit({
          components: buildControlPanel(channel, config, panelPage, `Loading profile **${profileName}**...`),
          allowedMentions: { parse: [] },
        }).catch(() => {});
      }

      const loaded = await applyOwnerProfileToChannel(channel, config, profileName, interaction.member).catch((err) => {
        console.error(`Failed to load VC profile ${profileName} into ${channel.id}:`, err);
        return false;
      });
      if (loaded) {
        await logTempChannelAction(interaction.guild, "Settings profile loaded", interaction.user.id, channel, [`Profile: ${profileName}`]);
      }
      if (panelContext?.message?.edit) {
        await panelContext.message.edit({
          components: buildControlPanel(channel, config, panelPage, loaded ? "" : `Couldn't load profile **${profileName}**.`),
          allowedMentions: { parse: [] },
        }).catch(() => {});
      }
      await interaction.editReply({
        ...buildOwnerProfilePanel(interaction.guild.id, config.ownerId, profileName),
        content: loaded
          ? `Loaded **${profileName}** into this VC. The in-channel panel has been refreshed.`
          : `Couldn't load **${profileName}**. Check the bot's channel permissions and try again.`,
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === "vct:coowner-select") {
      const channel = interaction.member.voice?.channel;
      const config = channel && tempChannels.get(channel.id);
      if (!channel || !config || !canManageCoOwners(interaction, config)) {
        await safeReply(interaction, { content: "Only the owner can manage co-owners.", flags: MessageFlags.Ephemeral });
        return;
      }
      const targetId = interaction.values[0];
      if (config.coOwners.has(targetId)) {
        config.coOwners.delete(targetId);
      } else {
        config.coOwners.add(targetId);
      }
      await syncChannelPermissions(channel, config);
      persistTempChannel(channel, config);
      const added = config.coOwners.has(targetId);
      await logTempChannelAction(interaction.guild, added ? "Co-owner added" : "Co-owner removed", interaction.user.id, channel, [`Target: <@${targetId}> (${targetId})`]);
      const notice = added
        ? `Added <@${targetId}> as co-owner.`
        : `Removed <@${targetId}> as co-owner.`;
      await safeReply(interaction, {
        content: notice,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId.startsWith("vct:transfer-select:")) {
      const channel = interaction.member.voice?.channel;
      const config = channel && tempChannels.get(channel.id);
      if (!channel || !config || !canTransferOwnership(interaction, config)) {
        await safeReply(interaction, { content: "You are not allowed to transfer this channel's ownership.", flags: MessageFlags.Ephemeral });
        return;
      }
      const newOwnerId = interaction.values[0];
      const newOwner = channel.members.get(newOwnerId);
      if (!newOwner || newOwnerId === config.ownerId) {
        await safeReply(interaction, { content: "Choose another member who is currently in this channel.", flags: MessageFlags.Ephemeral });
        return;
      }

      const existingRoom = await findOwnedTempChannel(interaction.guild, newOwnerId, channel.id);
      if (existingRoom) {
        await safeReply(interaction, { content: `${newOwner.displayName} already owns ${existingRoom}; each member can own one temporary room at a time.`, flags: MessageFlags.Ephemeral });
        return;
      }
      const newOwnerProfileSet = getOwnerProfileSet(interaction.guild.id, newOwnerId);
      if (newOwnerProfileSet.profiles.size >= MAX_OWNER_PROFILES) {
        await safeReply(interaction, { content: `${newOwner.displayName}'s profile list is full. They must delete a profile before receiving this room.`, flags: MessageFlags.Ephemeral });
        return;
      }

      const previousOwnerId = config.ownerId;
      if (previousOwnerId && channel.permissionOverwrites.cache.has(previousOwnerId)) {
        try {
          await channel.permissionOverwrites.delete(previousOwnerId);
        } catch {
          await safeReply(interaction, {
            content: "I couldn't remove the previous owner's channel permissions. Check that I have Manage Channels, then try again.",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
      }
      config.ownerId = newOwnerId;
      config.coOwners.delete(previousOwnerId);
      config.coOwners.delete(newOwnerId);
      config.permitted.delete(newOwnerId);
      config.banned.delete(newOwnerId);
      const previousOwner = interaction.guild.members.cache.get(previousOwnerId);
      const profileName = saveOwnershipProfile(
        interaction.guild.id,
        newOwnerId,
        `From ${previousOwner?.displayName ?? "previous owner"}`,
        config
      );
      config.profileOwnerId = newOwnerId;
      config.profileName = profileName;
      await syncChannelPermissions(channel, config);
      persistTempChannel(channel, config);
      await logTempChannelAction(interaction.guild, "Ownership transferred", interaction.user.id, channel, [`New owner: <@${newOwnerId}> (${newOwnerId})`, `Incoming profile: ${profileName ?? "not saved"}`]);
      await safeReply(interaction, {
        content: profileName
          ? `Ownership transferred to **${newOwner.displayName}**. The room settings were saved as **${profileName}** without changing their selected profile.`
          : `Ownership transferred to **${newOwner.displayName}**, but I couldn't save a profile snapshot.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.isModalSubmit()) {
      const channel = interaction.member.voice?.channel;
      const config = channel && tempChannels.get(channel.id);
      if (!channel || !config) {
        await safeReply(interaction, { content: "You must be in your custom VC.", flags: MessageFlags.Ephemeral });
        return;
      }

      if (interaction.customId === "vct:profile-save-as-modal") {
        if (!canManageOwnerProfiles(interaction, channel, config)) {
          await safeReply(interaction, { content: "Only this channel's owner can manage personal settings profiles.", flags: MessageFlags.Ephemeral });
          return;
        }
        const profileName = interaction.fields.getTextInputValue("profile-name").trim();
        const profileSet = getOwnerProfileSet(interaction.guild.id, config.ownerId);
        if (profileSet.profiles.has(profileName)) {
          await safeReply(interaction, { content: "A profile with that name already exists. Choose a different name.", flags: MessageFlags.Ephemeral });
          return;
        }
        if (profileSet.profiles.size >= MAX_OWNER_PROFILES) {
          await safeReply(interaction, { content: `You can save up to ${MAX_OWNER_PROFILES} profiles.`, flags: MessageFlags.Ephemeral });
          return;
        }
        if (!addOwnerProfile(interaction.guild.id, config.ownerId, profileName, config, true)) {
          await safeReply(interaction, { content: "I couldn't save that profile. Try a different name.", flags: MessageFlags.Ephemeral });
          return;
        }
        config.profileOwnerId = config.ownerId;
        config.profileName = profileName.slice(0, 50);
        saveTempChannels();
        saveChannelOwnerProfile(channel, config);
        await logTempChannelAction(interaction.guild, "Settings profile created", interaction.user.id, channel, [`Profile: ${config.profileName}`]);
        await safeReply(interaction, { content: `Saved and selected **${config.profileName}**.`, flags: MessageFlags.Ephemeral });
        return;
      }

      const memberIdAction = interaction.customId.match(/^vct:(permit|ban)-id-modal$/);
      if (memberIdAction) {
        const targetId = parseDiscordUserId(interaction.fields.getTextInputValue("user-id"));
        if (!targetId) {
          await safeReply(interaction, { content: "Enter a valid Discord user ID or user mention.", flags: MessageFlags.Ephemeral });
          return;
        }
        await applyTempChannelMemberAction(interaction, memberIdAction[1], targetId);
        return;
      }

      if (interaction.customId === "vct:status-modal" || interaction.customId.startsWith("vct:status-modal:")) {
        if (!canManageControl(interaction, "control-status", channel)) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        const status = interaction.fields.getTextInputValue("status").trim();
        try {
          const botPermissions = channel.permissionsFor(channel.guild.members.me);
          if (
            !botPermissions?.has(PermissionsBitField.Flags.SetVoiceChannelStatus) ||
            !botPermissions?.has(PermissionsBitField.Flags.ManageChannels)
          ) {
            await safeReply(interaction, {
              content: "I need Set Voice Channel Status and Manage Channels permissions in this channel to update its status.",
              flags: MessageFlags.Ephemeral,
            });
            return;
          }
          await client.rest.put(Routes.channelVoiceStatus(channel.id), {
            body: { status: status || null },
          });
          config.status = status;
          persistTempChannel(channel, config);
          await logTempChannelAction(interaction.guild, status ? "Channel status updated" : "Channel status cleared", interaction.user.id, channel, [`Status: ${status || "(empty)"}`]);
          await refreshControlPanelMessage(interaction, channel, config);
          await safeReply(interaction, {
            content: status ? "Voice channel status updated." : "Voice channel status cleared.",
            flags: MessageFlags.Ephemeral,
          });
        } catch (err) {
          console.error(`Failed to update voice channel status for ${channel.id}:`, err);
          await safeReply(interaction, {
            content: "I couldn't update the status. Check that I have Manage Channels and Set Voice Channel Status permissions.",
            flags: MessageFlags.Ephemeral,
          });
        }
        return;
      }

      if (interaction.customId === "vct:rename-modal" || interaction.customId.startsWith("vct:rename-modal:")) {
        if (!canManageControl(interaction, "control-rename", channel)) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        const name = interaction.fields.getTextInputValue("name").trim();
        if (!name) {
          await safeReply(interaction, { content: "Name cannot be empty.", flags: MessageFlags.Ephemeral });
          return;
        }
        const channelName = name.slice(0, 100);
        try {
          await channel.setName(channelName);
        } catch {
          await safeReply(interaction, { content: "I couldn't rename this channel. Check that I have Manage Channels.", flags: MessageFlags.Ephemeral });
          return;
        }
        config.nameOverride = channelName;
        persistTempChannel(channel, config);
        await logTempChannelAction(interaction.guild, "Channel renamed", interaction.user.id, channel, [`New name: ${channelName}`]);
        await refreshControlPanelMessage(interaction, channel, config);
        await safeReply(interaction, { content: `Renamed to **${channelName}**.`, flags: MessageFlags.Ephemeral });
        return;
      }

      if (interaction.customId === "vct:size-modal" || interaction.customId.startsWith("vct:size-modal:")) {
        if (!canManageControl(interaction, "control-size", channel)) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        const value = Math.max(0, Math.min(99, Number.parseInt(interaction.fields.getTextInputValue("size"), 10) || 0));
        config.userLimit = value;
        await channel.setUserLimit(value).catch(() => {});
        persistTempChannel(channel, config);
        await logTempChannelAction(interaction.guild, "Channel size changed", interaction.user.id, channel, [`User limit: ${value || "unlimited"}`]);
        await refreshControlPanelMessage(interaction, channel, config);
        await safeReply(interaction, { content: `Channel size set to **${value || "unlimited"}**.`, flags: MessageFlags.Ephemeral });
        return;
      }

      if (interaction.customId === "vct:bitrate-modal" || interaction.customId.startsWith("vct:bitrate-modal:")) {
        if (!canManageControl(interaction, "control-bitrate", channel)) {
          await safeReply(interaction, { content: "You must own or co-own this channel.", flags: MessageFlags.Ephemeral });
          return;
        }
        const kbps = Number.parseInt(interaction.fields.getTextInputValue("bitrate"), 10);
        const valid = [8, 16, 32, 64, 128, 256];
        if (!valid.includes(kbps)) {
          await safeReply(interaction, { content: "Use a valid bitrate: 8, 16, 32, 64, 128, or 256 kbps.", flags: MessageFlags.Ephemeral });
          return;
        }
        config.bitrate = kbps * 1000;
        await channel.setBitrate(config.bitrate).catch(() => {});
        persistTempChannel(channel, config);
        await logTempChannelAction(interaction.guild, "Channel bitrate changed", interaction.user.id, channel, [`Bitrate: ${kbps} kbps`]);
        await refreshControlPanelMessage(interaction, channel, config);
        await safeReply(interaction, { content: `Bitrate set to **${kbps} kbps**.`, flags: MessageFlags.Ephemeral });
        return;
      }
    }
  } catch (err) {
    console.error(err);
    if (interaction && interaction.isRepliable?.() && !interaction.replied && !interaction.deferred) {
      await safeReply(interaction, { content: "Something went wrong.", flags: MessageFlags.Ephemeral });
    }
  }
});

async function handleHubVoiceJoin(guild, member, hubChannel) {
  const existingRoom = await findOwnedTempChannel(guild, member.id);
  if (existingRoom) {
    await member.voice.setChannel(existingRoom).catch(() => {});
    return existingRoom.id;
  }

  const profileSet = getOwnerProfileSet(guild.id, member.id);
  const cooldownRemaining = ROOM_CREATION_COOLDOWN_MS - (Date.now() - profileSet.lastCreatedAt);
  if (cooldownRemaining > 0) {
    const cooldownKey = `${guild.id}:${member.id}`;
    const now = Date.now();
    const lastNoticeAt = roomCreationCooldownNotices.get(cooldownKey) ?? 0;
    const seconds = Math.ceil(cooldownRemaining / 1000);
    if (now - lastNoticeAt >= 5000) {
      roomCreationCooldownNotices.set(cooldownKey, now);
      await hubChannel.send({
        content: `${member}, wait ${seconds} second${seconds === 1 ? "" : "s"} before creating another temporary room.`,
        allowedMentions: { users: [member.id] },
      }).catch(() => {});
    }
    return null;
  }
  roomCreationCooldownNotices.delete(`${guild.id}:${member.id}`);
  const joinKey = `${guild.id}:${member.id}`;
  const lastJoinAttempt = recentHubJoins.get(joinKey) ?? 0;
  if (Date.now() - lastJoinAttempt < 4000) {
    return null;
  }
  recentHubJoins.set(joinKey, Date.now());

  const config = buildTempConfigFromOwnerProfile(guild.id, member.id);
  config.coOwners.delete(member.id);
  config.permitted.delete(member.id);
  config.banned.delete(member.id);
  const channel = await guild.channels.create({
    name: config.nameOverride || `${member.displayName}'s VC`,
    type: ChannelType.GuildVoice,
    parent: hubChannel.parent ?? hubChannel.parentId ?? null,
    bitrate: config.bitrate,
    userLimit: config.userLimit,
    rtcRegion: config.region === "automatic" ? null : config.region,
    nsfw: Boolean(config.nsfw),
    permissionOverwrites: [
      {
        id: guild.roles.everyone.id,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.Connect,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory,
        ],
      },
      {
        id: member.id,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.Connect,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory,
          PermissionsBitField.Flags.ManageChannels,
          PermissionsBitField.Flags.MoveMembers,
        ],
      },
      {
        id: client.user.id,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.Connect,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory,
          PermissionsBitField.Flags.SetVoiceChannelStatus,
          PermissionsBitField.Flags.ManageChannels,
          PermissionsBitField.Flags.MoveMembers,
        ],
      },
    ],
  }).catch((err) => {
    console.error(`Failed to create a temp VC for ${member.id}:`, err);
    return null;
  });

  if (!channel) return null;
  tempChannels.set(channel.id, config);
  await syncChannelPermissions(channel, config);
  if (config.status) {
    await client.rest.put(Routes.channelVoiceStatus(channel.id), {
      body: { status: config.status },
    }).catch(() => {});
  }

  try {
    await member.voice.setChannel(channel);
  } catch (err) {
    console.error(`Failed to move ${member.id} into temp VC ${channel.id}:`, err);
    tempChannels.delete(channel.id);
    await channel.delete().catch(() => {});
    saveTempChannels();
    return null;
  }

  recordOwnerRoomCreation(guild.id, member.id);
  recordServerAnalytics(guild.id, "room-created");
  persistTempChannel(channel, config);
  await postControlPanel(channel, `${member}, this is your temporary voice channel. Use the menu below to manage it.`);
  await logTempChannelAction(guild, "Room created", member.id, channel, [`Hub: <#${hubChannel.id}>`]);
  return null;
}

client.on("voiceStateUpdate", async (oldState, newState) => {
  const guild = newState.guild ?? oldState.guild;
  const hubId = hubChannels.get(guild.id);
  let reusedRoomId = null;

  if (newState.channelId === oldState.channelId) return;

  if (hubId && newState.channelId === hubId && oldState.channelId !== hubId) {
    const member = newState.member;
    if (!member) return;
    const joinKey = `${guild.id}:${member.id}`;
    const now = Date.now();
    const lastAttemptAt = recentHubJoins.get(joinKey) ?? 0;
    if (now - lastAttemptAt < 4000) return;
    const lockKey = `${guild.id}:${member.id}`;
    if (roomCreationLocks.has(lockKey)) return;
    roomCreationLocks.add(lockKey);
    try {
      reusedRoomId = await handleHubVoiceJoin(guild, member, newState.channel);
    } finally {
      roomCreationLocks.delete(lockKey);
    }
  }

  if (oldState.channelId && oldState.channelId !== reusedRoomId && tempChannels.has(oldState.channelId)) {
    const oldChannel = oldState.channel;
    if (oldChannel && oldChannel.members.size === 0) {
      tempChannels.delete(oldChannel.id);
      recordServerAnalytics(guild.id, "room-deleted");
      await oldChannel.delete().catch(() => {});
      saveTempChannels();
      await logTempChannelAction(guild, "Room deleted", oldState.member?.id, oldChannel, ["Reason: the room became empty."]);
    }
  }
});

const MODERATION_AUDIT_ACTIONS = new Map([
  [AuditLogEvent.MemberKick, "Member kicked"],
  [AuditLogEvent.MemberPrune, "Members pruned"],
  [AuditLogEvent.MemberBanAdd, "Member banned"],
  [AuditLogEvent.MemberBanRemove, "Member unbanned"],
  [AuditLogEvent.MemberUpdate, "Member updated or timed out"],
  [AuditLogEvent.MemberRoleUpdate, "Member roles updated"],
  [AuditLogEvent.MemberMove, "Member moved in voice"],
  [AuditLogEvent.MemberDisconnect, "Member disconnected from voice"],
  [AuditLogEvent.MessageDelete, "Message deleted"],
  [AuditLogEvent.MessageBulkDelete, "Messages deleted in bulk"],
]);

client.on("guildAuditLogEntryCreate", async (entry, guild) => {
  const logChannelId = moderationLogChannels.get(guild.id);
  const action = MODERATION_AUDIT_ACTIONS.get(entry.action);
  if (!logChannelId || !action) return;
  recordServerAnalytics(guild.id, "moderation-event");

  const channel = guild.channels.cache.get(logChannelId) ?? await guild.channels.fetch(logChannelId).catch(() => null);
  if (!channel?.isTextBased()) return;

  const targetId = entry.targetId ?? entry.extra?.targetId;
  const target = targetId ? `<@${targetId}>` : entry.target?.username ?? entry.target?.name ?? "Unknown";
  const actor = entry.executorId ? `<@${entry.executorId}>` : entry.executor?.username ?? "Unknown";
  const lines = [
    `**${action}**`,
    `Target: ${target}`,
    `Moderator: ${actor}`,
  ];
  if (entry.extra?.channel?.id) lines.push(`Channel: <#${entry.extra.channel.id}>`);
  if (entry.extra?.count) lines.push(`Count: ${entry.extra.count}`);
  if (entry.reason) lines.push(`Reason: ${entry.reason.replace(/\s+/g, " ").slice(0, 500)}`);
  const changes = (entry.changes ?? []).slice(0, 5).map((change) => {
    const oldValue = change.old === undefined ? "—" : JSON.stringify(change.old);
    const newValue = change.new === undefined ? "—" : JSON.stringify(change.new);
    return `${change.key}: ${String(oldValue).slice(0, 100)} → ${String(newValue).slice(0, 100)}`;
  });
  if (changes.length) lines.push(`Changes: ${changes.join("; ")}`);

  await channel.send({ content: lines.join("\n").slice(0, 1900), allowedMentions: { parse: [] } })
    .catch((err) => console.error(`Failed to post a moderation log in ${channel.id}:`, err));
});

client.login(process.env.DISCORD_TOKEN);
