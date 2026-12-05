require('dotenv/config');

const {
  AuditLogEvent,
  ChannelType,
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');
const { SERVER_LAYOUT, formatLayout } = require('./layout');
const { ROLE_GROUPS, formatRoles, roleDefinitions } = require('./roles');
const {
  awardMiles,
  getBalance,
  getLeaderboard,
  isSheetsConfigured,
  sheetsRequest,
} = require('./sheets');
const { createWebsiteSyncHandler } = require('./website-sync');
const { websiteConfigured, skyMiles } = require('./website-client');
const { webNewsCommand, handleWebNews } = require('./web-news');
const { startWebsiteReleaseMonitor } = require('./website-release');
const {hasSkyMilesAdminRole} = require('./skymiles-admin');
const { flightHostCommand, handleFlightHost } = require('./flight-host');
const {command:flightFormatCommand,preview:previewFlightFormat,action:flightFormatAction}=require('./flight-formats');
const { rosterCommand, handleRosterSync, syncAllGuilds } = require('./roster-sync');
const {command:skyMilesSignupCommand,handle:handleSkyMilesSignup,handleWebsiteButton}=require('./skymiles-command');
const { startHealthServer } = require('./health');
const { INFO_MESSAGES, infoMessagePayload, missingBannerEnvironmentKeys } = require('./info');
const { loadConfig, mergeGuildConfig } = require('./config');
const { createDatabase } = require('./database');
const { createTaskSystem } = require('./crew-tasks');
const { createRobloxService } = require('./roblox-service');
const { createRoleSyncService } = require('./role-sync');
const { createAuthenticationService, formatAuthenticatedNickname, validateRpName } = require('./authentication-service');
const { authenticationPanelPayloads, loadAuthenticationPanelImages } = require('./authentication-panel');
const { successEmbed, validateExecutiveAccess, validateRoleUpdate } = require('./role-update');
const { addLinkButtonToMessage, parseHexColor, reactionInput, reactionKey } = require('./message-tools');
const {
  TIMEOUT_DURATIONS,
  canUseFounderCommands,
  canUseLeadershipCommands,
  targetHierarchyError,
} = require('./moderation');
const { version: botVersion } = require('../package.json');
const { newsletterContent, sendAuthenticatedWelcome, MAIN_DELTA_GUILD_ID } = require('./member-messages');
const {
  containsDiscordInvite,
  createMessageSnapshotCache,
  decorateLogEmbed,
  DELTA_COLORS,
  isTicketChannel,
  memberAtOrAboveRole,
  messageDescription,
  nextWeeklyReportDelay,
  resolveDeltaEmoji,
  summarizeLogMessages,
  UPDATE_FOOTER,
  withoutNonDeltaEmojis,
} = require('./server-logging');

const token = process.env.DISCORD_TOKEN?.trim();

if (!token) {
  console.error('DISCORD_TOKEN is required. Add it to your environment before starting the bot.');
  process.exit(1);
}

const gatewayIntents = [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMembers,
  GatewayIntentBits.GuildModeration,
  GatewayIntentBits.GuildInvites,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.GuildMessageReactions,
  GatewayIntentBits.MessageContent,
];

const client = new Client({
  intents: gatewayIntents,
  partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User],
});
const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const crewTasks = createTaskSystem(client, config.databaseUrl);
async function effectiveGuildConfig(guildId) {
  if (!database.configured) return config;
  return mergeGuildConfig(config, await database.getGuildConfig(guildId));
}
const roblox = createRobloxService({ groupId: config.robloxGroupId });
const roleSync = createRoleSyncService({ config, roblox });
const authentication = createAuthenticationService({ config, database, roblox, roleSync, client, getGuildConfig: effectiveGuildConfig });
const websiteSyncHandler = createWebsiteSyncHandler();
const health = startHealthServer({
  requestHandler: async (req, res) => (await authentication.handleRequest(req, res)) || (await websiteSyncHandler(req, res)),
});

const setupCommand = new SlashCommandBuilder()
  .setName('setup')
  .setDescription('Preview or apply Delta Airlines roles, channels, or both')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addStringOption((option) =>
    option
      .setName('mode')
      .setDescription('Preview the complete setup first, or apply it to this server')
      .setRequired(true)
      .addChoices(
        { name: 'Preview only', value: 'preview' },
        { name: 'Apply layout', value: 'apply' },
      ),
  )
  .addStringOption((option) =>
    option
      .setName('section')
      .setDescription('Choose which part of the server setup to process')
      .setRequired(true)
      .addChoices(
        { name: 'Categories and channels only', value: 'channels' },
        { name: 'Roles only', value: 'roles' },
        { name: 'Roles and categories/channels', value: 'both' },
      ),
  );

const skyMilesLedgerCommand = new SlashCommandBuilder()
  .setName('skymiles-ledger')
  .setDescription('Delta Leadership: review and adjust virtual SkyMiles')
  .addSubcommand((sub) => sub.setName('balance').setDescription('View a member’s virtual SkyMiles')
    .addUserOption((o) => o.setName('member').setDescription('Member to check')))
  .addSubcommand((sub) => sub.setName('leaderboard').setDescription('Show top SkyMiles members'))
  .addSubcommand((sub) => sub.setName('history').setDescription('Review a member’s latest mile changes')
    .addUserOption((o) => o.setName('member').setDescription('Member to check').setRequired(true)))
  .addSubcommand((sub) => sub.setName('add').setDescription('Admin: Add virtual SkyMiles')
    .addUserOption((o) => o.setName('member').setDescription('Member to award').setRequired(true))
    .addIntegerOption((o) => o.setName('amount').setDescription('Miles to add').setMinValue(1).setMaxValue(1000000).setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Required audit reason').setMaxLength(220).setRequired(true)))
  .addSubcommand((sub) => sub.setName('deduct').setDescription('Admin: Deduct virtual SkyMiles')
    .addUserOption((o) => o.setName('member').setDescription('Member to deduct from').setRequired(true))
    .addIntegerOption((o) => o.setName('amount').setDescription('Miles to deduct').setMinValue(1).setMaxValue(1000000).setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Required audit reason').setMaxLength(220).setRequired(true)))
  .addSubcommand((sub) => sub.setName('set').setDescription('Admin: Correct a SkyMiles balance')
    .addUserOption((o) => o.setName('member').setDescription('Member to correct').setRequired(true))
    .addIntegerOption((o) => o.setName('balance').setDescription('New absolute balance').setMinValue(0).setMaxValue(100000000).setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Why the balance was corrected').setMaxLength(220).setRequired(true)))
  .addSubcommand((sub) => sub.setName('award-flight').setDescription('Admin: Award SkyMiles for a completed flight')
    .addUserOption((o) => o.setName('member').setDescription('Member who completed the flight').setRequired(true))
    .addIntegerOption((o) => o.setName('amount').setDescription('Approved earned miles').setMinValue(1).setMaxValue(1000000).setRequired(true))
    .addStringOption((o) => o.setName('flight-id').setDescription('Flight or event ID').setMaxLength(70).setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason for the award').setMaxLength(220).setRequired(true)))
  // Preserve existing integrations using /skymiles-ledger award.
  .addSubcommand((sub) => sub.setName('award').setDescription('Admin: Legacy signed mile adjustment')
    .addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true))
    .addIntegerOption((o) => o.setName('miles').setDescription('Positive award or negative correction').setRequired(true))
    .addStringOption((o) => o.setName('flight-id').setDescription('Flight reference').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Required reason').setRequired(true)));

const amexCommand = new SlashCommandBuilder()
  .setName('amex')
  .setDescription('Delta Leadership: manage virtual AMEX registration and benefits')
  .addSubcommand(s=>s.setName('register').setDescription('Register an approved virtual card')
    .addUserOption(o=>o.setName('member').setDescription('Linked SkyMiles member').setRequired(true))
    .addStringOption(o=>o.setName('tier').setDescription('Approved card tier').setRequired(true).addChoices({name:'Blue',value:'blue'},{name:'Gold',value:'gold'},{name:'Platinum',value:'platinum'},{name:'Reserve',value:'reserve'}))
    .addStringOption(o=>o.setName('reason').setDescription('Registration verification reference or reason').setRequired(true).setMaxLength(220))
    .addIntegerOption(o=>o.setName('welcome-miles').setDescription('Required for Gold: approved promotion amount, 0–80,000').setMinValue(0).setMaxValue(80000)))
  .addSubcommand(s=>s.setName('status').setDescription('Review a member’s registered card and benefits')
    .addUserOption(o=>o.setName('member').setDescription('Linked SkyMiles member').setRequired(true)))
  .addSubcommand(s=>s.setName('purchase').setDescription('Record a verified eligible virtual purchase')
    .addUserOption(o=>o.setName('member').setDescription('Linked SkyMiles member').setRequired(true))
    .addIntegerOption(o=>o.setName('robux').setDescription('Verified Robux amount').setMinValue(1).setMaxValue(100000).setRequired(true))
    .addStringOption(o=>o.setName('category').setDescription('Verified eligible purchase category').setRequired(true).addChoices({name:'Delta',value:'delta'},{name:'Eligible Delta partner',value:'partner'},{name:'Other eligible purchase',value:'other'}))
    .addStringOption(o=>o.setName('reference').setDescription('Unique verified purchase reference').setRequired(true).setMaxLength(100))
    .addStringOption(o=>o.setName('reason').setDescription('Audit reason').setRequired(true).setMaxLength(220)))
  .addSubcommand(s=>s.setName('use').setDescription('Record verified fulfillment of one virtual benefit')
    .addUserOption(o=>o.setName('member').setDescription('Linked SkyMiles member').setRequired(true))
    .addStringOption(o=>o.setName('benefit').setDescription('Benefit to mark used').setRequired(true).addChoices({name:'First flight Comfort Plus',value:'comfort_first'},{name:'Second flight First Class',value:'first_second'},{name:'Welcome Comfort Plus',value:'welcome_comfort'},{name:'Sky Club guest pass',value:'guest_pass'},{name:'Virtual security credit',value:'security_credit'}))
    .addStringOption(o=>o.setName('reference').setDescription('Eligible flight or fulfillment reference').setRequired(true).setMaxLength(100))
    .addStringOption(o=>o.setName('reason').setDescription('Audit reason').setRequired(true).setMaxLength(220)))
  .addSubcommand(s=>s.setName('renew').setDescription('Award Reserve annual headstart and refresh annual guest pass')
    .addUserOption(o=>o.setName('member').setDescription('Linked SkyMiles member').setRequired(true))
    .addStringOption(o=>o.setName('reason').setDescription('Verified renewal reason').setRequired(true).setMaxLength(220)))
  .addSubcommand(s=>s.setName('revoke').setDescription('Deactivate card privileges; does not deduct earned miles')
    .addUserOption(o=>o.setName('member').setDescription('Linked SkyMiles member').setRequired(true))
    .addStringOption(o=>o.setName('reason').setDescription('Audit reason').setRequired(true).setMaxLength(220)));

async function handleAmex(interaction) {
  if (!(await skyMilesAdminAllowed(interaction))) {
    await interaction.reply({content:'Only Delta Leadership or Founders may manage virtual cards.',ephemeral:true});return;
  }
  if (!websiteConfigured()) {await interaction.reply({content:'Website ledger connection is not configured.',ephemeral:true});return;}
  const action=interaction.options.getSubcommand();
  const member=interaction.options.getUser('member',true);
  const payload={user_id:member.id,awarded_by_id:interaction.user.id,interaction_id:interaction.id};
  if(action!=='status')payload.reason=interaction.options.getString('reason',true);
  if(action==='register'){payload.tier=interaction.options.getString('tier',true);payload.welcome_miles=interaction.options.getInteger('welcome-miles');}
  if(action==='purchase'){payload.robux=interaction.options.getInteger('robux',true);payload.category=interaction.options.getString('category',true);}
  if(action==='use')payload.benefit=interaction.options.getString('benefit',true);
  if(['purchase','use'].includes(action))payload.reference=interaction.options.getString('reference',true);
  await interaction.deferReply({ephemeral:true});
  try {
    const r=await skyMiles('amex-'+action,payload), card=r.card;
    const lines=[r.duplicate?'Already recorded; no additional award.':'Website ledger synchronized.',
      card?'SkyMiles '+card.name+' — Registered':'No active virtual card',
      'SkyMiles: '+Number(r.balance).toLocaleString()+' | MQP: '+Number(r.mqp).toLocaleString()];
    if(r.miles_awarded)lines.push('Miles awarded: '+Number(r.miles_awarded).toLocaleString());
    if(r.mqp_awarded)lines.push('MQP awarded: '+Number(r.mqp_awarded).toLocaleString());
    if(card)for(const credit of card.credits_display||[])lines.push(credit.label+': '+credit.remaining+' remaining');
    await interaction.editReply({content:lines.join('\n'),allowedMentions:{parse:[]}});
  }catch(error){await interaction.editReply({content:'AMEX not updated: '+String(error.message||error).slice(0,220),allowedMentions:{parse:[]}});}
}

const versionCommand = new SlashCommandBuilder()
  .setName('bot-version')
  .setDescription('Show the deployed Delta Virtual Assistant version');

const infoCommand = new SlashCommandBuilder()
  .setName('info')
  .setDescription('Post the complete Delta welcome and information sequence')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

const logsUpdateCommand = new SlashCommandBuilder()
  .setName('logs-update')
  .setDescription('Replace the current update notice in the operations log')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addStringOption((option) => option.setName('message').setDescription('The new update details').setRequired(true).setMaxLength(4000))
  .addStringOption((option) => option.setName('title').setDescription('Optional update heading').setMaxLength(200));

for (const message of INFO_MESSAGES) {
  infoCommand.addAttachmentOption((option) => option
    .setName(message.banner)
    .setDescription(`Upload the ${message.banner.replaceAll('-', ' ')} banner shown with this section`));
}

const updateCommand = new SlashCommandBuilder()
  .setName('update')
  .setDescription('Add or remove a member role (Executives and higher)')
  .addUserOption((option) => option.setName('user').setDescription('Discord member to update').setRequired(true))
  .addStringOption((option) => option.setName('action').setDescription('Add a role or view and remove one of the member’s roles').addChoices(
    { name: 'Add role', value: 'add' },
    { name: 'Remove role', value: 'remove' },
  ))
  .addRoleOption((option) => option.setName('role').setDescription('Role to add/remove; omit when removing to see the member’s roles'));

const getRoleCommand = new SlashCommandBuilder()
  .setName('getrole')
  .setDescription('Synchronize roles for your authenticated Roblox account');

const authenticateCommand = new SlashCommandBuilder()
  .setName('authenticate')
  .setDescription('Securely authenticate ownership of your Roblox account')
  .addStringOption((option) => option.setName('roblox-username').setDescription('Your exact Roblox username').setRequired(true));

const unlinkCommand = new SlashCommandBuilder()
  .setName('unlink')
  .setDescription('Unlink a member’s Roblox authentication (Delta Leadership)')
  .addUserOption((option) => option.setName('user').setDescription('Authenticated Discord member to unlink').setRequired(true))
  .addStringOption((option) => option.setName('roblox-username').setDescription('Optional Roblox username for repairing an orphaned link'));

const authenticationConfigCommand = new SlashCommandBuilder()
  .setName('authentication-config')
  .setDescription('Configure Delta Air Lines authentication for this server')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((subcommand) => subcommand.setName('status').setDescription('Check database and OAuth configuration'))
  .addSubcommand((subcommand) => subcommand.setName('view').setDescription('View authentication configuration'))
  .addSubcommand((subcommand) => subcommand.setName('set').setDescription('Set core authentication configuration')
    .addRoleOption((option) => option.setName('authenticated-role').setDescription('Role granted after authentication').setRequired(true))
    .addRoleOption((option) => option.setName('unauthenticated-role').setDescription('Role removed after authentication').setRequired(true))
    .addStringOption((option) => option.setName('roblox-group-id').setDescription('Numeric Delta Roblox group ID').setRequired(true))
    .addChannelOption((option) => option.setName('log-channel').setDescription('Staff authentication and role audit channel')))
  .addSubcommand((subcommand) => subcommand.setName('mapping-add').setDescription('Map a Roblox group role to a Discord role')
    .addStringOption((option) => option.setName('roblox-role-id').setDescription('Numeric Roblox group-role ID').setRequired(true))
    .addRoleOption((option) => option.setName('discord-role').setDescription('Discord role to synchronize').setRequired(true)))
  .addSubcommand((subcommand) => subcommand.setName('mapping-remove').setDescription('Remove a Roblox role mapping')
    .addStringOption((option) => option.setName('roblox-role-id').setDescription('Numeric Roblox group-role ID').setRequired(true))
    .addRoleOption((option) => option.setName('discord-role').setDescription('Specific mapped role; omit to remove all mappings')));

const authenticationPanelCommand = new SlashCommandBuilder()
  .setName('authentication-panel')
  .setDescription('Post the Delta Air Lines authentication panel')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addAttachmentOption((option) => option.setName('welcome-banner').setDescription('Optional replacement welcome PNG'))
  .addAttachmentOption((option) => option.setName('middle-banner').setDescription('Optional replacement middle PNG'))
  .addAttachmentOption((option) => option.setName('bottom-banner').setDescription('Optional replacement bottom PNG'));

const createButtonCommand = new SlashCommandBuilder()
  .setName('create-button')
  .setDescription('Add a link button to an existing bot message (Delta Leadership)')
  .addStringOption((option) => option.setName('message-id').setDescription('ID of an existing message from this bot in the current channel').setRequired(true))
  .addStringOption((option) => option.setName('label').setDescription('Button label').setRequired(true).setMaxLength(80))
  .addStringOption((option) => option.setName('link').setDescription('HTTPS destination URL').setRequired(true))
  .addStringOption((option) => option.setName('hex').setDescription('Message accent color, such as #071D49').setRequired(true))
  .addStringOption((option) => option.setName('emoji').setDescription('Unicode emoji or a server custom emoji'));

const reactionRoleCommand = new SlashCommandBuilder()
  .setName('reaction-role')
  .setDescription('Create and manage persistent reaction roles')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((subcommand) => subcommand.setName('create').setDescription('Create a reaction-role message')
    .addRoleOption((option) => option.setName('role').setDescription('Role members receive').setRequired(true))
    .addStringOption((option) => option.setName('emoji').setDescription('Unicode emoji or server custom emoji').setRequired(true))
    .addStringOption((option) => option.setName('message').setDescription('Reaction-role instructions').setRequired(true))
    .addStringOption((option) => option.setName('hex').setDescription('Embed color, such as #071D49')))
  .addSubcommand((subcommand) => subcommand.setName('remove').setDescription('Delete a saved reaction-role mapping')
    .addStringOption((option) => option.setName('message-id').setDescription('Reaction-role message ID').setRequired(true))
    .addStringOption((option) => option.setName('emoji').setDescription('Mapped emoji').setRequired(true)))
  .addSubcommand((subcommand) => subcommand.setName('list').setDescription('List all saved reaction-role mappings'));

const timeoutCommand = new SlashCommandBuilder()
  .setName('timeout')
  .setDescription('Timeout a member (Delta Leadership)')
  .addUserOption((option) => option.setName('user').setDescription('Member to timeout').setRequired(true))
  .addStringOption((option) => option.setName('duration').setDescription('Timeout duration').setRequired(true).addChoices(
    { name: '5 minutes', value: '5m' }, { name: '10 minutes', value: '10m' },
    { name: '30 minutes', value: '30m' }, { name: '1 hour', value: '1h' },
    { name: '1 day', value: '1d' }, { name: '1 week', value: '1w' },
  ))
  .addStringOption((option) => option.setName('reason').setDescription('Reason for the timeout').setMaxLength(500));

const kickCommand = new SlashCommandBuilder()
  .setName('kick')
  .setDescription('Kick a member (Delta Leadership)')
  .addUserOption((option) => option.setName('user').setDescription('Member to kick').setRequired(true))
  .addStringOption((option) => option.setName('reason').setDescription('Reason for the kick').setMaxLength(500));

const banCommand = new SlashCommandBuilder()
  .setName('ban')
  .setDescription('Ban a member (Delta Founders only)')
  .addUserOption((option) => option.setName('user').setDescription('Member to ban').setRequired(true))
  .addStringOption((option) => option.setName('reason').setDescription('Reason for the ban').setMaxLength(500));

const deleteCommand = new SlashCommandBuilder()
  .setName('delete')
  .setDescription('Founder-only message deletion tools')
  .addSubcommand((subcommand) => subcommand.setName('messages').setDescription('Delete recent messages from one member')
    .addUserOption((option) => option.setName('user').setDescription('Member whose messages will be deleted').setRequired(true))
    .addIntegerOption((option) => option.setName('amount').setDescription('Maximum messages to delete').setMinValue(1).setMaxValue(100).setRequired(true)));

const newsletterCommand = new SlashCommandBuilder()
  .setName('newsletter')
  .setDescription('DM a newsletter to every non-bot server member (Delta Founders only)')
  .addStringOption((option) => option.setName('message').setDescription('Newsletter content sent to every member').setRequired(true).setMaxLength(2000));

function normalizedName(name) {
  return name.toLowerCase().replaceAll(' ', '-');
}

function splitMessage(content, limit = 1900) {
  const chunks = [];
  let chunk = '';
  for (const line of content.split('\n')) {
    if (chunk && chunk.length + line.length + 1 > limit) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk += `${chunk ? '\n' : ''}${line}`;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

function mappingFields(lines) {
  if (!lines.length) return [{ name: 'Role Mappings', value: 'None configured' }];
  const chunks = [];
  let current = '';
  for (const line of lines) {
    if (current && `${current}\n${line}`.length > 1024) {
      chunks.push(current);
      current = line;
    } else current = current ? `${current}\n${line}` : line;
  }
  if (current) chunks.push(current);
  return chunks.map((value, index) => ({
    name: chunks.length === 1 ? 'Role Mappings' : `Role Mappings (${index + 1}/${chunks.length})`,
    value,
  }));
}

function categoryOverwrites(guild, categoryDefinition, rolesByName) {
  const unauthenticated = configuredRole(rolesByName, 'Unauthenticated');
  if (!categoryDefinition.accessRoles) {
    if (categoryDefinition.hideFromUnauthenticated && unauthenticated) {
      return [{ id: unauthenticated.id, deny: [PermissionFlagsBits.ViewChannel] }];
    }
    if (categoryDefinition.visibleToUnauthenticated && unauthenticated) {
      return [{ id: unauthenticated.id, allow: [PermissionFlagsBits.ViewChannel] }];
    }
    return [];
  }

  return [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    ...categoryDefinition.accessRoles.flatMap((name) => {
      const role = rolesByName.get(name.toLowerCase())
        ?? rolesByName.get(`${name} | delta air lines`.toLowerCase())
        ?? rolesByName.get(`${name} | delta airlines`.toLowerCase())
        ?? rolesByName.get(`${name} | delta ptfs`.toLowerCase());
      return role ? [{
      id: role.id,
      allow: [PermissionFlagsBits.ViewChannel],
      }] : [];
    }),
  ];
}

function configuredRole(rolesByName, name) {
  return rolesByName.get(`${name} | delta air lines`.toLowerCase())
    ?? rolesByName.get(`${name} | delta airlines`.toLowerCase())
    ?? rolesByName.get(`${name} | delta ptfs`.toLowerCase())
    ?? rolesByName.get(name.toLowerCase());
}

function channelOverwrites(guild, channelDefinition, rolesByName) {
  const unauthenticated = configuredRole(rolesByName, 'Unauthenticated');
  if (!unauthenticated) return undefined;
  return [{
    id: unauthenticated.id,
    ...(channelDefinition.visibleToUnauthenticated
      ? { allow: [PermissionFlagsBits.ViewChannel] }
      : { deny: [PermissionFlagsBits.ViewChannel] }),
  }];
}

async function findOrCreateCategory(guild, categoryDefinition, rolesByName) {
  let existing = guild.channels.cache.find(
    (channel) => channel.type === ChannelType.GuildCategory
      && channel.name.toLowerCase() === categoryDefinition.name.toLowerCase(),
  );
  if (!existing && categoryDefinition.legacyNames) {
    existing = guild.channels.cache.find((channel) => channel.type === ChannelType.GuildCategory
      && categoryDefinition.legacyNames.some((name) => channel.name.toLowerCase() === name.toLowerCase()));
    if (existing) await existing.setName(categoryDefinition.name, 'Rename Delta Airlines category');
  }
  const permissionOverwrites = categoryOverwrites(guild, categoryDefinition, rolesByName);
  if (existing) {
    if (categoryDefinition.accessRoles || categoryDefinition.hideFromUnauthenticated
      || categoryDefinition.visibleToUnauthenticated) {
      await existing.permissionOverwrites.set(
        permissionOverwrites,
        'Synchronize Delta Airlines category access',
      );
    }
    return { category: existing, created: false };
  }

  const category = await guild.channels.create({
    name: categoryDefinition.name,
    type: ChannelType.GuildCategory,
    permissionOverwrites,
    reason: 'Delta Airlines server setup',
  });
  return { category, created: true };
}

async function applyRoles(guild) {
  await guild.roles.fetch();
  await guild.members.fetchMe();
  const definitions = roleDefinitions();
  let created = 0;
  let skipped = 0;
  const warnings = [];

  // New roles start near the bottom and push earlier roles upward, so creating
  // the hierarchy from highest to lowest preserves its intended order.
  for (const definition of definitions) {
    let existing = guild.roles.cache.find(
      (role) => role.name.toLowerCase() === definition.name.toLowerCase(),
    );
    const legacyNames = definition.baseName
      ? [
        definition.baseName,
        `${definition.baseName} | Delta Airlines`,
        `${definition.baseName} | Delta PTFS`,
        ...(definition.baseName === 'Authenticated' ? ['Verified', 'Verified | Delta Air Lines'] : []),
        ...(definition.baseName === 'Unauthenticated' ? ['Unverified', 'Unverified | Delta Air Lines'] : []),
      ]
      : [];
    const legacyRole = guild.roles.cache.find((role) =>
      legacyNames.some((name) => role.name.toLowerCase() === name.toLowerCase()));
    if (!existing && legacyRole?.editable) {
      existing = await legacyRole.edit({
        name: definition.name,
        reason: 'Apply Delta Air Lines role naming format',
      });
    }
    if (existing) {
      skipped += 1;
      continue;
    }

    try {
      await guild.roles.create({
        name: definition.name,
        color: definition.color,
        hoist: definition.hoist ?? false,
        permissions: (definition.permissions ?? []).map((name) => PermissionFlagsBits[name]),
        reason: 'Delta Airlines server setup',
      });
    } catch (error) {
      error.setupStep = `creating role ${definition.name}`;
      throw error;
    }
    created += 1;
  }

  // Creation order alone is not a reliable role hierarchy once a server has
  // pre-existing roles. Explicitly position every member role above the
  // separator that belongs to it. Discord positions count upward from
  // @everyone, so the first definition receives the highest position.
  await guild.roles.fetch();
  const configuredRoles = definitions.map((definition) => guild.roles.cache.find(
    (role) => role.name.toLowerCase() === definition.name.toLowerCase(),
  ));
  const manageableRoles = configuredRoles.filter((role) => role.editable);
  const unmanageableRoles = configuredRoles.filter((role) => !role.editable);
  try {
    await guild.roles.setPositions(
      manageableRoles.map((role, index) => ({
        role: role.id,
        position: manageableRoles.length - index,
      })),
      'Order Delta Air Lines roles and category separators',
    );
  } catch (error) {
    if (error.code !== 50013) throw error;
    warnings.push(
      'Discord denied role reordering (50013), so channel setup continued without moving roles. '
      + 'Move the bot role higher to reorder them later.',
    );
  }

  const appDefinition = definitions.find((definition) => definition.app);
  const appRole = guild.roles.cache.find(
    (role) => role.name.toLowerCase() === appDefinition.name.toLowerCase(),
  );
  const botMember = guild.members.me ?? await guild.members.fetchMe();
  if (!botMember.roles.cache.has(appRole.id) && appRole.editable) {
    try {
      await botMember.roles.add(appRole);
    } catch (error) {
      if (error.code !== 50013) throw error;
      warnings.push('Discord denied assigning the Delta Virtual Assistant role (50013); setup continued.');
    }
  }

  if (unmanageableRoles.length) {
    warnings.push(`Could not reorder roles above the bot: ${unmanageableRoles.map(({ name }) => name).join(', ')}.`);
  }

  return {
    created,
    skipped,
    warnings,
  };
}

async function runSetupStep(step, operation) {
  try {
    return await operation();
  } catch (error) {
    error.setupStep ??= step;
    throw error;
  }
}

async function applyChannels(guild) {
  await guild.channels.fetch();
  await guild.roles.fetch();
  const rolesByName = new Map(
    guild.roles.cache.map((role) => [role.name.toLowerCase(), role]),
  );

  let categoriesCreated = 0;
  let channelsCreated = 0;
  let channelsSkipped = 0;
  const warnings = [];
  const requiredRoleNames = new Set([
    ...SERVER_LAYOUT.flatMap(({ accessRoles = [] }) => accessRoles),
    'Unauthenticated',
  ]);
  const missingRoles = [...requiredRoleNames].filter((name) =>
    !rolesByName.has(name.toLowerCase())
    && !rolesByName.has(`${name} | delta air lines`.toLowerCase())
    && !rolesByName.has(`${name} | delta airlines`.toLowerCase()));
  if (missingRoles.length) {
    warnings.push(
      `These access roles do not exist, so their channel overrides were skipped: ${missingRoles.join(', ')}. `
      + 'Run /setup with Roles only, then run Categories and channels only again.',
    );
  }

  for (const categoryDefinition of SERVER_LAYOUT) {
    const result = await runSetupStep(
      `creating category ${categoryDefinition.name}`,
      () => findOrCreateCategory(guild, categoryDefinition, rolesByName),
    );
    const category = result.category;
    if (result.created) categoriesCreated += 1;

    for (const channelDefinition of categoryDefinition.channels) {
      const type = channelDefinition.type === 'voice'
        ? ChannelType.GuildVoice
        : ChannelType.GuildText;
      const expectedName = normalizedName(channelDefinition.name);
      let existing = guild.channels.cache.find(
        (channel) => channel.parentId === category.id
          && channel.type === type
          && normalizedName(channel.name) === expectedName,
      );
      if (!existing && channelDefinition.legacyNames) {
        existing = guild.channels.cache.find((channel) => channel.type === type
          && channelDefinition.legacyNames.some((name) => normalizedName(channel.name) === normalizedName(name)));
        if (existing) {
          await existing.edit({
            name: channelDefinition.name,
            parent: category.id,
            topic: type === ChannelType.GuildText ? channelDefinition.topic : undefined,
            reason: 'Migrate Delta Airlines information channel',
          });
        }
      }
      if (!existing && channelDefinition.legacyCategory) {
        existing = guild.channels.cache.find((channel) => channel.type === type
          && normalizedName(channel.name) === expectedName);
        if (existing) await existing.setParent(category.id, { lockPermissions: false });
      }
      if (existing) {
        const permissionOverwrites = channelOverwrites(guild, channelDefinition, rolesByName);
        if (permissionOverwrites) {
          await runSetupStep(
            `updating permissions for ${existing.name}`,
            () => existing.permissionOverwrites.set(
              permissionOverwrites,
              'Synchronize Delta Airlines authentication visibility',
            ),
          );
        }
        channelsSkipped += 1;
        continue;
      }

      await runSetupStep(`creating channel ${channelDefinition.name}`, () => guild.channels.create({
          name: channelDefinition.name,
          type,
          parent: category.id,
          topic: type === ChannelType.GuildText ? channelDefinition.topic : undefined,
          permissionOverwrites: channelOverwrites(guild, channelDefinition, rolesByName),
          reason: 'Delta Airlines server setup',
        }));
      channelsCreated += 1;
    }
  }

  // Remove the retired frequency network and ATC category from older layouts.
  const legacyFrequencyCategories = guild.channels.cache.filter((channel) =>
    channel.type === ChannelType.GuildCategory
    && (channel.name.toLowerCase() === 'air traffic control'
      || channel.name.toLowerCase().includes('frequenc')));
  for (const legacyCategory of legacyFrequencyCategories.values()) {
    const legacyChildren = guild.channels.cache.filter(
      (channel) => channel.parentId === legacyCategory.id,
    );
    for (const legacyChannel of legacyChildren.values()) {
      await legacyChannel.delete('Remove retired Delta Airlines frequency channel');
    }
    await legacyCategory.delete('Remove retired Delta Airlines frequency category');
  }

  for (const retiredName of ['roles', 'faq', 'atc tower']) {
    const retiredChannels = guild.channels.cache.filter((channel) =>
      normalizedName(channel.name) === normalizedName(retiredName));
    for (const channel of retiredChannels.values()) {
      await channel.delete('Remove retired Delta Airlines channel');
    }
  }

  for (const [name, position] of [['INFORMATION CENTER', 0], ['AUTHENTICATION', 1]]) {
    const category = guild.channels.cache.find((channel) =>
      channel.type === ChannelType.GuildCategory && channel.name.toUpperCase() === name);
    if (category) await category.setPosition(position, { reason: 'Order Delta Airlines onboarding categories' });
  }

  return {
    categoriesCreated,
    channelsCreated,
    channelsSkipped,
    warnings,
  };
}

client.on(Events.GuildMemberAdd, async (member) => {
  if (member.user.bot) return;
  const guildConfig = await effectiveGuildConfig(member.guild.id).catch(() => config);
  const unauthenticated = (guildConfig.unauthenticatedRoleId
    && await member.guild.roles.fetch(guildConfig.unauthenticatedRoleId).catch(() => null))
    || member.guild.roles.cache.find((role) =>
      ['unauthenticated | delta air lines', 'unauthenticated | delta airlines', 'unauthenticated']
        .includes(role.name.toLowerCase()));
  if (unauthenticated?.editable) try {
    await member.roles.add(unauthenticated, 'New Delta Airlines member awaiting authentication');
  } catch (error) {
    console.error('Could not assign the Unauthenticated role:', error);
  }
  const created = Math.floor(member.user.createdTimestamp / 1000);
  await sendServerLog(member.guild, {
    color: DELTA_COLORS.blue,
    title: 'Member Joined',
    description: `${member.user} has arrived in the Delta community.`,
    fields: [
      { name: 'Member', value: `${member.user} (${member.user.tag})` },
      { name: 'Account Created', value: `<t:${created}:F> • <t:${created}:R>`, inline: true },
      { name: 'Member Count', value: member.guild.memberCount.toLocaleString(), inline: true },
      { name: 'Authentication', value: unauthenticated?.editable ? 'Unauthenticated role assigned' : 'Role unavailable or above the bot' },
      { name: 'User ID', value: `\`${member.id}\`` },
    ],
  });
});

client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
  if (newMember.user.bot) return;
  const addedRoles = [...newMember.roles.cache.values()].filter((role) => !oldMember.roles.cache.has(role.id));
  const removedRoles = [...oldMember.roles.cache.values()].filter((role) => !newMember.roles.cache.has(role.id));
  // This bot sends onboarding DMs only after the configured Authenticated role is granted.
  // The old/new role comparison prevents duplicates on routine member updates.
  if (newMember.guild.id === MAIN_DELTA_GUILD_ID &&
      addedRoles.some((role) => role.id === '1539005066512572568')) {
    void sendAuthenticatedWelcome(newMember);
  }
  if (addedRoles.length || removedRoles.length) {
    const actor = await recentAuditActor(newMember.guild, AuditLogEvent.MemberRoleUpdate, newMember.id);
    await sendServerLog(newMember.guild, {
      color: 0x236192,
      title: 'Member Roles Updated',
      fields: [
        { name: 'Member', value: `${newMember} (${newMember.user.tag})` },
        { name: 'Added', value: addedRoles.length ? addedRoles.map(String).join(', ').slice(0, 1024) : 'None' },
        { name: 'Removed', value: removedRoles.length ? removedRoles.map(String).join(', ').slice(0, 1024) : 'None' },
        { name: 'Executed By', value: executedBy(actor) },
      ],
      timestamp: new Date().toISOString(),
    });
  }
  if (oldMember.communicationDisabledUntilTimestamp !== newMember.communicationDisabledUntilTimestamp) {
    const actor = await recentAuditActor(newMember.guild, AuditLogEvent.MemberUpdate, newMember.id);
    await sendServerLog(newMember.guild, {
      color: 0xC8102E,
      title: newMember.communicationDisabledUntilTimestamp ? 'Member Timed Out' : 'Member Timeout Removed',
      fields: [
        { name: 'Member', value: `${newMember} (${newMember.user.tag})` },
        { name: 'Until', value: newMember.communicationDisabledUntilTimestamp
          ? `<t:${Math.floor(newMember.communicationDisabledUntilTimestamp / 1000)}:F>` : 'No longer timed out' },
        { name: 'Executed By', value: executedBy(actor) },
      ],
      timestamp: new Date().toISOString(),
    });
  }
  if (oldMember.nickname === newMember.nickname || !database.configured) return;
  try {
    const record = await database.getByDiscordId(newMember.id);
    const expectedNickname = record?.rp_name && record?.roblox_username
      ? formatAuthenticatedNickname(record.rp_name, record.roblox_username)
      : null;
    if (expectedNickname && newMember.nickname !== expectedNickname && newMember.manageable) {
      await newMember.setNickname(expectedNickname, 'Authenticated RP names can only be changed through support');
    }
  } catch (error) {
    console.error('Could not enforce authenticated RP name:', error);
  }
});

client.once(Events.ClientReady, async (readyClient) => {
  health.markReady();
  startWebsiteReleaseMonitor(readyClient);
  if (database.configured) {
    try { await database.init(); } catch (error) { console.error('PostgreSQL initialization failed:', error); }
  } else {
    console.warn('DATABASE_URL is not configured; authentication commands are disabled.');
  }
  try {
    await readyClient.application.commands.set([
      setupCommand.toJSON(), skyMilesSignupCommand.toJSON(), skyMilesLedgerCommand.toJSON(), amexCommand.toJSON(), versionCommand.toJSON(), infoCommand.toJSON(),
      logsUpdateCommand.toJSON(),
      updateCommand.toJSON(), getRoleCommand.toJSON(), authenticateCommand.toJSON(), unlinkCommand.toJSON(),
      authenticationConfigCommand.toJSON(), authenticationPanelCommand.toJSON(), createButtonCommand.toJSON(),
      reactionRoleCommand.toJSON(), timeoutCommand.toJSON(), kickCommand.toJSON(), banCommand.toJSON(),
      deleteCommand.toJSON(), newsletterCommand.toJSON(), webNewsCommand.toJSON(), flightHostCommand.toJSON(), rosterCommand.toJSON(), flightFormatCommand.toJSON(),
    ]);
    console.log(`Ready as ${readyClient.user.tag} (version ${botVersion}). Commands are registered.`);
  } catch (error) {
    console.error('Discord command registration failed:', error);
  }
  for (const guild of readyClient.guilds.cache.values()) {
    await postReplaceableUpdate(guild, { createOnly: true })
      .catch((error) => console.error(`Could not post update for ${guild.id}:`, error));
  }
  crewTasks.start().catch(error => console.error('Crew tasks initialization failed:', error));
  scheduleWeeklyReports();
  const syncedGuilds = [config.guildId, process.env.DELTA_CREW_GUILD_ID].filter(Boolean);
  if (isSheetsConfigured() && syncedGuilds.length) {
    syncAllGuilds(readyClient, syncedGuilds).catch(console.error);
    setInterval(() => syncAllGuilds(readyClient, syncedGuilds).catch(console.error), 6 * 60 * 60 * 1000).unref();
  }
});

client.on(Events.Error, (error) => {
  health.markError(error);
  console.error('Discord client error:', error);
});

client.on(Events.ShardError, (error) => {
  health.markError(error);
  console.error('Discord gateway error:', error);
});

client.on(Events.Invalidated, () => {
  health.markError(new Error('Discord invalidated the gateway session. Check the configured gateway intents.'));
});

// Confirm a current Discord guild role before every protected action.
// The website also validates that same member's Owner/Admin roles live.
async function skyMilesAdminAllowed(interaction) {
  if (!interaction.inGuild() || interaction.guildId !== (config.guildId || MAIN_DELTA_GUILD_ID)) return false;
  try {
    const member = await interaction.guild.members.fetch({user:interaction.user.id,force:true});
    return Boolean(member && hasSkyMilesAdminRole(
      member.roles.cache.map((role) => role.id), process.env.SKYMILES_LEADERSHIP_ROLE_IDS || '1539005297417519205,1539005030189891684'
    ));
  } catch (error) {
    console.warn('Live Discord SkyMiles role check failed:', String(error.message || error));
    return false;
  }
}

async function handleSkyMiles(interaction) {
  const approvedGuilds = [config.guildId, process.env.DELTA_CREW_GUILD_ID].filter(Boolean);
  if (!interaction.inGuild() || !approvedGuilds.includes(interaction.guildId)) {
    await interaction.reply({ content: 'SkyMiles is available in Delta Air Lines community servers only.', ephemeral: true });
    return;
  }
  if (!websiteConfigured()) {
    await interaction.reply({ content: 'SkyMiles is not yet connected. The website is the authoritative ledger; contact Ownership to configure the website connection.', ephemeral: true });
    return;
  }
  const action = interaction.options.getSubcommand();
  const mutation = ['add','deduct','set','award-flight','award'].includes(action);
  // Guard before defer/API call so unauthorized users never change balances.
  if (!(await skyMilesAdminAllowed(interaction))) {
    await interaction.reply({ content: 'Only Delta Leadership or Founders can use SkyMiles commands.', ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    if (action === 'balance') {
      const member = interaction.options.getUser('member') ?? interaction.user;
      const result = await skyMiles('balance', {user_id:member.id,awarded_by_id:interaction.user.id});
      await interaction.editReply('**' + member.displayName + '** has **' + Number(result.balance).toLocaleString() + '** virtual SkyMiles.');
      return;
    }
    if (action === 'leaderboard') {
      const result = await skyMiles('leaderboard', {awarded_by_id:interaction.user.id});
      const lines = (result.leaders || []).map((entry, i) =>
        (i + 1) + '. **' + (entry.displayName || entry.userId) + '** — ' + Number(entry.balance).toLocaleString());
      await interaction.editReply(lines.length ? '**Virtual SkyMiles Leaderboard**\n' + lines.join('\n') : 'No registered SkyMiles members yet.');
      return;
    }
    const member = interaction.options.getUser('member', true);
    if (action === 'history') {
      // History is private to the member or an Admin: never publicize another
      // member's ledger to the server.
      if (member.id !== interaction.user.id && !(await skyMilesAdminAllowed(interaction))) {
        await interaction.editReply('Only the member or a website Staff Admin can view this history.');
        return;
      }
      const result = await skyMiles('history', {user_id:member.id,awarded_by_id:interaction.user.id});
      const lines = (result.transactions || []).map((t) =>
        (Number(t.change) >= 0 ? '+' : '') + Number(t.change).toLocaleString()
        + ' — ' + String(t.reason || 'Adjustment').slice(0,90)
        + ' (' + String(t.when || '').slice(0,10) + ')');
      await interaction.editReply('**SkyMiles history for ' + member.displayName + '**\n'
        + (lines.length ? lines.join('\n') : 'No activity yet.'));
      return;
    }
    const reason = interaction.options.getString('reason', true).trim();
    const reference = ['award-flight','award'].includes(action) ? interaction.options.getString('flight-id',true) : '';
    let signed = action === 'award' ? interaction.options.getInteger('miles',true)
      : interaction.options.getInteger('amount',false);
    if (action === 'deduct') signed = -signed;
    let result;
    const base = {
      user_id:member.id, awarded_by_id:interaction.user.id,
      reason, reference, interaction_id:interaction.id
    };
    if (action === 'set') {
      result = await skyMiles('set',{...base,balance:interaction.options.getInteger('balance',true)});
    } else {
      result = await skyMiles('award',{...base,miles:signed});
    }
    await interaction.editReply(
      (result.duplicate ? 'This command was already recorded. ' : 'Recorded. ')
      + '**' + Number(result.actual_change).toLocaleString() + '** SkyMiles for **'
      + member.displayName + '**. New balance: **' + Number(result.balance).toLocaleString()
      + '**. The website ledger remains authoritative.'
    );
  } catch (error) {
    console.error('SkyMiles request failed:', error);
    await interaction.editReply('SkyMiles was not updated: ' + String(error.message || error).slice(0,220));
  }
}


async function handleInfo(interaction) {
  if (!interaction.inGuild() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ content: 'You need **Manage Server** to post the information sequence.', ephemeral: true });
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  for (const message of INFO_MESSAGES) {
    const uploadedBanner = interaction.options.getAttachment(message.banner);
    await interaction.channel.send(infoMessagePayload(
      message,
      process.env,
      uploadedBanner?.url,
      interaction.guild,
    ));
  }

  const uploadedBannerNames = new Set(
    INFO_MESSAGES
      .filter((message) => interaction.options.getAttachment(message.banner))
      .map((message) => message.bannerEnv),
  );
  const missingBanners = missingBannerEnvironmentKeys()
    .filter((key) => !uploadedBannerNames.has(key));
  const bannerNote = missingBanners.length
    ? ` Missing banner URL variables: ${missingBanners.join(', ')}.`
    : '';
  await interaction.editReply(`Posted ${INFO_MESSAGES.length} standalone information messages.${bannerNote}`);
}

function correctGuild(interaction) {
  if (!interaction.inGuild()) return false;
  if (client.guilds.cache.size === 1) return true;
  return !config.guildId || String(interaction.guildId) === String(config.guildId);
}

async function recordAudit(interaction, entry, embed) {
  console.info('Role audit:', JSON.stringify({ ...entry, timestamp: new Date().toISOString() }));
  const guildConfig = await effectiveGuildConfig(interaction.guildId).catch(() => config);
  if (database.configured) {
    try { await database.logRoleAction(entry); } catch (error) { console.error('Could not persist role audit:', error); }
  }
  const logChannelId = guildConfig.logChannelId || config.logChannelId;
  if (logChannelId) {
    try {
      const channel = await interaction.guild.channels.fetch(logChannelId);
      const pingLeadership = ['KICK', 'BAN'].includes(entry.action);
      if (channel?.isTextBased()) await channel.send({
        content: pingLeadership ? `<@&${config.moderationLeadershipRoleId}>` : undefined,
        embeds: [decorateLogEmbed(embed, interaction.guild)],
        allowedMentions: { roles: pingLeadership ? [config.moderationLeadershipRoleId] : [] },
      });
    } catch (error) { console.error('Could not send staff log embed:', error); }
  }
}

async function sendServerLog(guild, embed, pingLeadership = false) {
  try {
    const guildConfig = await effectiveGuildConfig(guild.id).catch(() => config);
    const channel = await guild.channels.fetch(guildConfig.logChannelId || config.logChannelId);
    if (!channel?.isTextBased()) return;
    await channel.send({
      content: pingLeadership ? `<@&${config.moderationLeadershipRoleId}>` : undefined,
      embeds: [decorateLogEmbed(embed, guild)],
      allowedMentions: { roles: pingLeadership ? [config.moderationLeadershipRoleId] : [] },
    });
  } catch (error) {
    console.error('Could not send server log:', error);
  }
}

async function configuredLogChannel(guild) {
  const guildConfig = await effectiveGuildConfig(guild.id).catch(() => config);
  const channelId = guildConfig.logChannelId || config.logChannelId;
  return channelId ? guild.channels.fetch(channelId).catch(() => null) : null;
}

async function postReplaceableUpdate(guild, options = {}) {
  const channel = await configuredLogChannel(guild);
  if (!channel?.isTextBased()) return { changed: false, reason: 'missing-channel' };
  const previous = [];
  let before;
  while (true) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    previous.push(...batch.filter((message) => message.author.id === client.user.id
      && message.embeds.some((embed) => withoutNonDeltaEmojis(embed.footer?.text) === UPDATE_FOOTER)).values());
    if (batch.size < 100) break;
    before = batch.last().id;
  }
  if (options.createOnly && previous.length) {
    await Promise.all(previous.slice(1).map((message) => message.delete().catch(() => null)));
    return { changed: false, reason: 'existing-update', message: previous[0] };
  }
  const title = withoutNonDeltaEmojis(options.title || 'Delta Virtual Assistant Updated');
  const description = withoutNonDeltaEmojis(options.description
    || `The moderation and operations systems are online and running **version ${botVersion}**.`)
    || 'Delta operations update.';
  const matching = previous.find((message) => message.embeds.some((embed) =>
    embed.description === description && withoutNonDeltaEmojis(embed.title).endsWith(title)));
  if (matching) {
    await Promise.all(previous.filter(({ id }) => id !== matching.id)
      .map((message) => message.delete().catch(() => null)));
    return { changed: false, reason: 'same-update', message: matching };
  }
  await Promise.all(previous.map((message) => message.delete().catch(() => null)));
  const deltaLogo = resolveDeltaEmoji(guild);
  const message = await channel.send({ embeds: [{
    color: DELTA_COLORS.blue,
    title: `${deltaLogo ? `${deltaLogo} ` : ''}${title}`,
    description,
    fields: options.fields || [
      { name: 'Enhanced Coverage', value: 'Member arrivals/departures, edits, deletions, and Discord AutoMod actions' },
      { name: 'Weekly Report', value: 'Every Sunday at **12:00 AM America/New_York** (EST/EDT aware)' },
    ],
    footer: { text: UPDATE_FOOTER },
    timestamp: new Date().toISOString(),
  }] });
  return { changed: true, reason: 'updated', message };
}

async function handleLogsUpdate(interaction) {
  if (!interaction.inGuild() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ content: 'You need Manage Server to replace the logs update.', ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    const result = await postReplaceableUpdate(interaction.guild, {
      title: interaction.options.getString('title') || 'Delta Operations Update',
      description: interaction.options.getString('message', true),
      fields: [{ name: 'Published By', value: `${interaction.user} (${interaction.user.tag})` }],
    });
    await interaction.editReply(result.reason === 'same-update'
      ? 'That update is already the current logs-channel notice, so it was not posted twice.'
      : result.changed ? 'The previous logs-channel update was removed and the new update was posted.'
        : 'The configured logs channel could not be found.');
  } catch (error) {
    console.error('Could not replace logs update:', error);
    await interaction.editReply(`Could not replace the logs update: ${String(error.message || error).slice(0, 500)}`);
  }
}

async function fetchWeeklyLogs(channel, since) {
  const found = [];
  let before;
  while (true) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    if (!batch.size) break;
    for (const message of batch.values()) {
      if (message.createdTimestamp >= since && message.author.id === client.user.id
        && !message.embeds.some((embed) => withoutNonDeltaEmojis(embed.footer?.text) === UPDATE_FOOTER)) found.push(message);
    }
    const oldest = batch.last();
    if (!oldest || oldest.createdTimestamp < since || batch.size < 100) break;
    before = oldest.id;
  }
  return found;
}

async function postWeeklyReport(guild, now = new Date()) {
  const channel = await configuredLogChannel(guild);
  if (!channel?.isTextBased()) return;
  const since = now.getTime() - (7 * 24 * 60 * 60 * 1000);
  const { records, totals } = summarizeLogMessages(await fetchWeeklyLogs(channel, since));
  const breakdown = [...totals].sort((a, b) => b[1] - a[1])
    .map(([title, count]) => `**${count}×** ${title}`).join('\n') || 'No moderation events were recorded.';
  const transcript = records.map(({ timestamp, title, url }) =>
    `${timestamp.toISOString()} | ${title} | ${url}`).join('\n') || 'No moderation events were recorded this week.';
  await channel.send({
    embeds: [decorateLogEmbed({
      color: DELTA_COLORS.blue,
      title: 'Delta Weekly Moderation Report',
      description: `A complete review of the **${records.length}** log entries recorded during the last seven days.`,
      fields: [{ name: 'Event Breakdown', value: breakdown.slice(0, 1024) },
        { name: 'Reporting Window', value: `<t:${Math.floor(since / 1000)}:F> — <t:${Math.floor(now.getTime() / 1000)}:F>` }],
    }, guild)],
    files: [{ attachment: Buffer.from(transcript), name: `delta-weekly-logs-${now.toISOString().slice(0, 10)}.txt` }],
  });
}

function scheduleWeeklyReports() {
  const scheduleNext = () => {
    const timer = setTimeout(async () => {
      for (const guild of client.guilds.cache.values()) await postWeeklyReport(guild).catch((error) =>
        console.error(`Could not post weekly report for ${guild.id}:`, error));
      scheduleNext();
    }, nextWeeklyReportDelay());
    timer.unref?.();
  };
  scheduleNext();
}

async function recentAuditActor(guild, type, targetId) {
  try {
    const logs = await guild.fetchAuditLogs({ type, limit: 6 });
    const entry = logs.entries.find((candidate) =>
      String(candidate.target?.id) === String(targetId)
      && Date.now() - candidate.createdTimestamp < 15_000);
    return entry?.executor || null;
  } catch (error) {
    console.warn(`Could not resolve audit executor for ${type}:`, error.message);
    return null;
  }
}

function executedBy(user, fallback = 'Unknown (audit entry unavailable)') {
  return user ? `${user} (${user.tag})` : fallback;
}

async function handleAuthenticate(interaction) {
  if (!correctGuild(interaction)) {
    await interaction.reply({ content: 'Use this command in the configured Delta Air Lines server.', ephemeral: true });
    return;
  }
  const username = interaction.options.getString('roblox-username', true);
  await showAuthenticationModal(interaction, username);
}

async function showAuthenticationModal(interaction, username = null) {
  const components = [];
  if (!username) {
    components.push({ type: 1, components: [{ type: 4, custom_id: 'roblox-username', label: 'Roblox username', style: 1, placeholder: 'Your exact Roblox username', min_length: 3, max_length: 20, required: true }] });
  }
  components.push(
    { type: 1, components: [{ type: 4, custom_id: 'rp-first-name', label: 'What would you like your RP name to be?', style: 1, placeholder: 'First name only, such as Jordan', min_length: 2, max_length: 20, required: true }] },
    { type: 1, components: [{ type: 4, custom_id: 'rp-last-initial', label: 'Last initial — period required', style: 1, placeholder: 'Include the period, such as S.', min_length: 2, max_length: 2, required: true }] },
    { type: 1, components: [{ type: 4, custom_id: 'rp-confirmation', label: 'Confirm this is NOT your real name', style: 1, placeholder: 'Type CONFIRMED', min_length: 9, max_length: 9, required: true }] },
  );
  await interaction.showModal({
    custom_id: username ? `authenticate-rp:${username}` : 'authentication-panel:details',
    title: 'RP Name — Initial Must End in a Period',
    components,
  });
}

async function handleAuthenticateModal(interaction) {
  await interaction.deferReply({ ephemeral: true });
  try {
    const username = interaction.customId === 'authentication-panel:details'
      ? interaction.fields.getTextInputValue('roblox-username').trim()
      : interaction.customId.slice('authenticate-rp:'.length);
    const rpName = validateRpName(
      interaction.fields.getTextInputValue('rp-first-name'),
      interaction.fields.getTextInputValue('rp-last-initial'),
      interaction.fields.getTextInputValue('rp-confirmation'),
    );
    const result = await authentication.begin(interaction.user.id, interaction.guildId, username, rpName);
    await interaction.editReply(result.payload);
  } catch (error) {
    console.error('Could not begin authentication:', error);
    await interaction.editReply({ embeds: [{ color: 0xC8102E, title: '❌ Authentication Unavailable', description: String(error.message || error).slice(0, 500) }] });
  }
}

async function handleUpdate(interaction) {
  if (!correctGuild(interaction)) {
    await interaction.reply({ content: 'Use this command in the configured Delta Air Lines server.', ephemeral: true });
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  try {
    await interaction.guild.roles.fetch();
    const [caller, target, botMember] = await Promise.all([
      interaction.guild.members.fetch(interaction.user.id),
      interaction.guild.members.fetch(interaction.options.getUser('user', true).id),
      interaction.guild.members.fetchMe(),
    ]);
    const action = interaction.options.getString('action') ?? 'add';
    const requestedRole = interaction.options.getRole('role');
    if (action === 'remove' && !requestedRole) {
      const access = validateExecutiveAccess(interaction.guild, caller, config.executiveRoleId, 'update', config.updateAllowedRoleIds);
      if (!access.ok) {
        await interaction.editReply({ embeds: [access.embed] });
        return;
      }
      const removableRoles = [...target.roles.cache.values()]
        .filter((role) => role.id !== interaction.guild.roles.everyone.id && !role.managed
          && role.position < caller.roles.highest.position && role.position < botMember.roles.highest.position)
        .sort((a, b) => b.position - a.position)
        .slice(0, 25);
      if (!removableRoles.length) {
        await interaction.editReply({ embeds: [{ color: 0x236192, title: 'ℹ️ No Removable Roles', description: `${target} has no roles that you and the bot are allowed to remove.` }] });
        return;
      }
      await interaction.editReply({
        content: `Select a role currently held by ${target}. Only roles below both your highest role and my highest role are shown.`,
        components: [{ type: 1, components: [{
          type: 3,
          custom_id: `update-remove:${target.id}`,
          placeholder: 'Choose a role to remove',
          min_values: 1,
          max_values: 1,
          options: removableRoles.map((role) => ({ label: role.name.slice(0, 100), value: role.id })),
        }] }],
      });
      return;
    }
    if (!requestedRole) {
      await interaction.editReply({ embeds: [{ color: 0xC8102E, title: '❌ Role Required', description: 'Choose a role to add, or choose **Remove role** to view the member’s current removable roles.' }] });
      return;
    }
    const validation = validateRoleUpdate({
      guild: interaction.guild,
      caller,
      target,
      requestedRole,
      botMember,
      executiveRoleId: config.executiveRoleId,
      allowedRoleIds: config.updateAllowedRoleIds,
      action,
    });
    if (!validation.ok) {
      await interaction.editReply({ embeds: [validation.embed] });
      return;
    }

    await target.roles[action](requestedRole, `Role ${action} requested by ${interaction.user.tag}`);
    if (database.configured) {
      if (action === 'add') await database.addManualRole(interaction.guildId, target.id, requestedRole.id, caller.id);
      else await database.removeManualRole(interaction.guildId, target.id, requestedRole.id);
    }
    const embed = successEmbed(target, requestedRole, caller, action);
    const sync = await synchronizeAfterManualUpdate(target, interaction.guildId).catch((error) => ({ error }));
    embed.fields.push({
      name: 'Roblox Group Sync',
      value: sync.error
        ? `⚠️ Manual role saved, but Roblox role synchronization failed: ${String(sync.error.message || sync.error).slice(0, 300)}`
        : sync.skipped
          ? 'Member is not authenticated; manual Discord role was updated only.'
          : sync.reset
            ? 'Delta Basic detected. Authentication was reset and the member must authenticate again.'
            : `Synchronized current Roblox rank: **${sync.membership?.role?.name ?? 'Not in group'}**. Manual role is protected.`,
    });
    await recordAudit(interaction, {
      targetId: target.id, targetUsername: target.user.tag,
      executorId: caller.id, executorUsername: caller.user.tag,
      roleId: requestedRole.id, roleName: requestedRole.name, action: action === 'remove' ? 'ROLE_REMOVE' : 'ROLE_ADD',
    }, embed);
    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error('Discord role update failed:', error);
    await interaction.editReply({ embeds: [{
      color: 0xC8102E,
      title: '❌ Unable to Update Role',
      description: `Discord could not update the requested role: ${String(error.message || error).slice(0, 500)}`,
    }] });
  }
}

async function handleUpdateRemoveSelect(interaction) {
  await interaction.deferUpdate();
  try {
    await interaction.guild.roles.fetch();
    const targetId = interaction.customId.slice('update-remove:'.length);
    const requestedRoleId = interaction.values[0];
    const [caller, target, botMember, requestedRole] = await Promise.all([
      interaction.guild.members.fetch(interaction.user.id),
      interaction.guild.members.fetch(targetId),
      interaction.guild.members.fetchMe(),
      interaction.guild.roles.fetch(requestedRoleId),
    ]);
    if (!requestedRole) throw new Error('The selected role no longer exists.');
    const validation = validateRoleUpdate({
      guild: interaction.guild,
      caller,
      target,
      requestedRole,
      botMember,
      executiveRoleId: config.executiveRoleId,
      allowedRoleIds: config.updateAllowedRoleIds,
      action: 'remove',
    });
    if (!validation.ok) {
      await interaction.editReply({ content: null, components: [], embeds: [validation.embed] });
      return;
    }
    await target.roles.remove(requestedRole, `Role removal requested by ${interaction.user.tag}`);
    if (database.configured) await database.removeManualRole(interaction.guildId, target.id, requestedRole.id);
    const embed = successEmbed(target, requestedRole, caller, 'remove');
    const sync = await synchronizeAfterManualUpdate(target, interaction.guildId).catch((error) => ({ error }));
    embed.fields.push({
      name: 'Roblox Group Sync',
      value: sync.error ? `⚠️ Role removed, but Roblox role synchronization failed: ${String(sync.error.message || sync.error).slice(0, 300)}`
        : sync.skipped ? 'Member is not authenticated; Discord role was removed only.'
          : sync.reset ? 'Delta Basic detected. Authentication was reset.'
            : `Synchronized current Roblox rank: **${sync.membership?.role?.name ?? 'Not in group'}**.`,
    });
    await recordAudit(interaction, {
      targetId: target.id, targetUsername: target.user.tag,
      executorId: caller.id, executorUsername: caller.user.tag,
      roleId: requestedRole.id, roleName: requestedRole.name, action: 'ROLE_REMOVE',
    }, embed);
    await interaction.editReply({ content: null, components: [], embeds: [embed] });
  } catch (error) {
    console.error('Discord role removal failed:', error);
    await interaction.editReply({ content: null, components: [], embeds: [{
      color: 0xC8102E,
      title: '❌ Unable to Remove Role',
      description: `Discord could not remove the requested role: ${String(error.message || error).slice(0, 500)}`,
    }] });
  }
}

function isDeltaBasic(membership) {
  return membership?.role?.name?.trim().toLowerCase() === 'delta basic';
}

function wasDemotedToDeltaBasic(record, membership) {
  const previous = record?.last_roblox_role_name?.trim().toLowerCase();
  return isDeltaBasic(membership) && Boolean(previous) && previous !== 'delta basic';
}

async function rememberRobloxRank(record, membership) {
  await database.saveAuthentication({
    discordUserId: record.discord_user_id,
    robloxUserId: record.roblox_user_id,
    robloxUsername: record.roblox_username,
    robloxRoleId: membership?.role?.id,
    robloxRoleName: membership?.role?.name,
  });
}

async function resetDeltaBasicAuthentication(member, guildConfig) {
  const removed = await roleSync.removeManaged(member, guildConfig);
  if (guildConfig.unauthenticatedRoleId && !member.roles.cache.has(guildConfig.unauthenticatedRoleId)) {
    const unauthenticatedRole = await member.guild.roles.fetch(guildConfig.unauthenticatedRoleId);
    if (!unauthenticatedRole?.editable) throw new Error('The configured Unauthenticated role is not manageable by the bot');
    await member.roles.add(unauthenticatedRole, 'Delta Basic requires renewed Roblox authentication');
  }
  await database.unlink(member.id);
  await database.clearManualRoles(member.guild.id, member.id);
  if (member.manageable) await member.setNickname(null, 'Delta Basic requires renewed Roblox authentication');
  return removed;
}

async function synchronizeAfterManualUpdate(member, guildId) {
  if (!database.configured) return { skipped: true };
  const record = await database.getByDiscordId(member.id);
  if (!record) return { skipped: true };
  const guildConfig = await effectiveGuildConfig(guildId);
  const membership = await roblox.getGroupMembership(record.roblox_user_id, guildConfig.robloxGroupId);
  if (wasDemotedToDeltaBasic(record, membership)) {
    await resetDeltaBasicAuthentication(member, guildConfig);
    return { reset: true, membership };
  }
  const protectedRoleIds = await database.getManualRoleIds(guildId, member.id);
  const result = await roleSync.sync(member, record.roblox_user_id, guildConfig, protectedRoleIds);
  await rememberRobloxRank(record, result.membership);
  return result;
}

async function handleGetRole(interaction) {
  if (!correctGuild(interaction)) {
    await interaction.reply({ content: 'Use this command in the configured Delta Air Lines server.', ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    const record = await database.getByDiscordId(interaction.user.id);
    if (!record) {
      await interaction.editReply({ embeds: [{ color: 0xC8102E, title: '❌ Authentication Required', description: 'Run `/authenticate` before using `/getrole`.' }] });
      return;
    }
    const [member, currentUser] = await Promise.all([
      interaction.guild.members.fetch(interaction.user.id),
      roblox.getUsernameFromUserId(record.roblox_user_id),
    ]);
    const guildConfig = await effectiveGuildConfig(interaction.guildId);
    const membership = await roblox.getGroupMembership(record.roblox_user_id, guildConfig.robloxGroupId);
    if (wasDemotedToDeltaBasic(record, membership)) {
      const removed = await resetDeltaBasicAuthentication(member, guildConfig);
      await interaction.editReply({ embeds: [{
        color: 0xC8102E,
        title: '🔐 Authentication Required Again',
        description: 'Your Roblox group rank is **Delta Basic**. Your previous authentication and managed roles were cleared. Run `/authenticate` to complete Roblox authentication again.',
        fields: [{ name: 'Removed Managed Roles', value: removed.length ? removed.join(', ') : 'None' }],
      }] });
      return;
    }
    await database.saveAuthentication({ discordUserId: member.id, robloxUserId: record.roblox_user_id, robloxUsername: currentUser.name });
    if (record.rp_name && member.manageable) {
      await member.setNickname(formatAuthenticatedNickname(record.rp_name, currentUser.name), 'Refresh authenticated Roblox username');
    }
    const authenticatedRole = guildConfig.authenticatedRoleId ? await interaction.guild.roles.fetch(guildConfig.authenticatedRoleId) : null;
    if (authenticatedRole && !member.roles.cache.has(authenticatedRole.id)) await member.roles.add(authenticatedRole, 'Restore authenticated role');
    const protectedRoleIds = await database.getManualRoleIds(interaction.guildId, member.id);
    const result = await roleSync.sync(member, record.roblox_user_id, guildConfig, protectedRoleIds);
    await rememberRobloxRank(record, result.membership);
    await interaction.editReply({ embeds: [{
      color: 0x236192,
      title: '🎭 Role Synchronization Complete',
      fields: [
        { name: 'Roblox', value: currentUser.name, inline: true },
        { name: 'Roblox Rank', value: result.membership?.role?.name ?? 'Not in the Delta group', inline: true },
        { name: 'Added', value: result.added.length ? result.added.join(', ') : 'None' },
        { name: 'Removed', value: result.removed.length ? result.removed.join(', ') : 'None' },
      ],
    }] });
  } catch (error) {
    console.error('Roblox role synchronization failed:', error);
    await interaction.editReply({ embeds: [{ color: 0xC8102E, title: '❌ Role Synchronization Failed', description: String(error.message || error).slice(0, 500) }] });
  }
}

async function handleUnlink(interaction) {
  if (!correctGuild(interaction)) {
    await interaction.reply({ content: 'Use this command in the configured Delta Air Lines server.', ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    await interaction.guild.roles.fetch();
    const [caller, target] = await Promise.all([
      interaction.guild.members.fetch(interaction.user.id),
      interaction.guild.members.fetch(interaction.options.getUser('user', true).id),
    ]);
    if (!moderationAccess(caller)) {
      await interaction.editReply({ embeds: [{ color: 0xC8102E, title: '❌ Access Denied', description: `You must be <@&${config.moderationLeadershipRoleId}> or higher to use \`/unlink\`.` }] });
      return;
    }
    let record = await database.getByDiscordId(target.id);
    const suppliedUsername = interaction.options.getString('roblox-username')?.trim();
    const nicknameUsername = target.displayName?.match(/\(@([A-Za-z0-9_]{3,20})\)$/)?.[1];
    const repairUsername = suppliedUsername || nicknameUsername;
    if (!record && repairUsername) {
      record = await database.getByRobloxUsername(repairUsername);
      if (!record) {
        const robloxUser = await roblox.getUserByUsername(repairUsername);
        record = await database.getByRobloxId(robloxUser.id);
      }
    }
    const guildConfig = await effectiveGuildConfig(interaction.guildId);
    const linkedMember = record && String(record.discord_user_id) !== String(target.id)
      ? await interaction.guild.members.fetch(String(record.discord_user_id)).catch(() => null)
      : target;
    const removed = linkedMember ? await roleSync.removeManaged(linkedMember, guildConfig) : [];
    if (linkedMember && guildConfig.authenticatedRoleId && linkedMember.roles.cache.has(guildConfig.authenticatedRoleId)) {
      const authenticatedRole = await interaction.guild.roles.fetch(guildConfig.authenticatedRoleId);
      if (authenticatedRole?.editable) {
        await linkedMember.roles.remove(authenticatedRole, 'Roblox authentication unlinked');
        removed.push(`${authenticatedRole}`);
      }
    }
    if (guildConfig.unauthenticatedRoleId) {
      const unauthenticatedRole = await interaction.guild.roles.fetch(guildConfig.unauthenticatedRoleId);
      if (!unauthenticatedRole?.editable) throw new Error('The configured Unauthenticated role is not manageable by the bot');
      for (const memberToReset of new Map([[target.id, target], ...(linkedMember ? [[linkedMember.id, linkedMember]] : [])]).values()) {
        if (!memberToReset.roles.cache.has(unauthenticatedRole.id)) {
          await memberToReset.roles.add(unauthenticatedRole, 'Roblox authentication unlinked');
        }
      }
    }
    if (record) await database.unlink(String(record.discord_user_id));
    if (database.configured) await database.clearManualRoles(interaction.guildId, record ? String(record.discord_user_id) : target.id);
    const embed = { color: 0x2E8540, title: '✅ Authentication Reset', fields: [
      { name: 'Member', value: `${target}`, inline: true },
      { name: 'Roblox ID', value: record ? String(record.roblox_user_id) : 'No database link was present', inline: true },
      { name: 'Removed Roles', value: removed.length ? removed.join(', ') : 'None' },
      { name: 'Unlinked By', value: `${caller}`, inline: true },
      ...(!record ? [{ name: 'Result', value: 'Discord authentication roles were reset. Add `roblox-username` if Roblox still reports that account as linked.' }] : []),
    ] };
    await recordAudit(interaction, {
      targetId: target.id, targetUsername: target.user.tag,
      executorId: caller.id, executorUsername: caller.user.tag,
      roleId: null, roleName: null, action: 'AUTHENTICATION_UNLINK',
    }, embed);
    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error('Authentication unlink failed:', error);
    await interaction.editReply({ embeds: [{ color: 0xC8102E, title: '❌ Unable to Unlink', description: String(error.message || error).slice(0, 500) }] });
  }
}

async function handleAuthenticationConfig(interaction) {
  if (!interaction.inGuild() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ content: 'You need **Manage Server** to configure authentication.', ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    const subcommand = interaction.options.getSubcommand();
    let databaseConnected = false;
    if (database.configured) {
      try { databaseConnected = await database.ping(); } catch (error) { console.error('Authentication database check failed:', error); }
    }
    if (subcommand === 'status') {
      const oauthIssues = authentication.configurationIssues().filter((name) => name !== 'DATABASE_URL');
      const oauthReady = oauthIssues.length === 0;
      await interaction.editReply({ embeds: [{
        color: databaseConnected && oauthReady ? 0x2E8540 : 0xC8102E,
        title: '🔎 Authentication System Status',
        fields: [
          { name: 'PostgreSQL', value: databaseConnected ? '✅ Connected' : '❌ Not connected', inline: true },
          { name: 'Roblox OAuth', value: oauthReady ? '✅ Configured' : '❌ Configuration needs attention', inline: true },
          { name: 'Required Roblox Scopes', value: '`openid` and `profile`', inline: false },
        ],
        description: !databaseConnected
          ? 'On Render, create or link a PostgreSQL database, set `DATABASE_URL` to its **Internal Database URL**, and redeploy. Database credentials cannot be entered through Discord.'
          : oauthIssues.length
            ? `Fix these Render environment settings, then redeploy: ${oauthIssues.map((name) => `\`${name}\``).join(', ')}. Your redirect must be the bot’s public website URL ending in \`/auth/roblox/callback\`, never a Discord channel link.`
            : 'The bot environment is ready. In the Roblox OAuth application’s **Permissions** section, enable both `openid` and `profile`, save the application, and publish/activate it if Roblox still shows it as a draft. Then use `/authentication-config set` for this server’s roles and Roblox group.',
      }] });
      return;
    }
    if (!databaseConnected) {
      await interaction.editReply({ embeds: [{
        color: 0xC8102E,
        title: '❌ PostgreSQL Not Connected',
        description: 'Authentication records and settings require persistent storage. On Render, create or link a PostgreSQL database, set `DATABASE_URL` to its **Internal Database URL**, then redeploy. For security, database credentials cannot be configured through a Discord command. Run `/authentication-config status` afterward.',
      }] });
      return;
    }
    if (subcommand === 'set') {
      const authenticatedRole = interaction.options.getRole('authenticated-role', true);
      const unauthenticatedRole = interaction.options.getRole('unauthenticated-role', true);
      const logChannel = interaction.options.getChannel('log-channel');
      const groupId = interaction.options.getString('roblox-group-id', true).trim();
      if (!/^\d+$/.test(groupId)) throw new Error('Roblox group ID must contain numbers only.');
      if (authenticatedRole.managed || unauthenticatedRole.managed) throw new Error('Integration-managed roles cannot be authentication roles.');
      if (!authenticatedRole.editable || !unauthenticatedRole.editable) throw new Error('Move the bot role above Authenticated and Unauthenticated first.');
      if (logChannel && !logChannel.isTextBased()) throw new Error('The log channel must be a text channel.');
      await database.saveGuildConfig({
        guildId: interaction.guildId,
        authenticatedRoleId: authenticatedRole.id,
        unauthenticatedRoleId: unauthenticatedRole.id,
        logChannelId: logChannel?.id ?? null,
        robloxGroupId: groupId,
        updatedBy: interaction.user.id,
      });
    } else if (subcommand === 'mapping-add') {
      if (!await database.getGuildConfig(interaction.guildId)) throw new Error('Run `/authentication-config set` first.');
      const robloxRoleId = interaction.options.getString('roblox-role-id', true).trim();
      const discordRole = interaction.options.getRole('discord-role', true);
      if (!/^\d+$/.test(robloxRoleId)) throw new Error('Roblox role ID must contain numbers only.');
      if (discordRole.id === interaction.guild.roles.everyone.id || discordRole.managed || !discordRole.editable) {
        throw new Error('That Discord role cannot be managed by authentication.');
      }
      await database.addRoleMapping(interaction.guildId, robloxRoleId, discordRole.id);
    } else if (subcommand === 'mapping-remove') {
      const robloxRoleId = interaction.options.getString('roblox-role-id', true).trim();
      if (!/^\d+$/.test(robloxRoleId)) throw new Error('Roblox role ID must contain numbers only.');
      await database.removeRoleMapping(interaction.guildId, robloxRoleId, interaction.options.getRole('discord-role')?.id ?? null);
    }

    const stored = await database.getGuildConfig(interaction.guildId);
    if (!stored) {
      await interaction.editReply({ embeds: [{ color: 0x236192, title: 'ℹ️ Authentication Not Configured', description: 'Run `/authentication-config set` to configure this server.' }] });
      return;
    }
    const mappings = Object.entries(stored.roleMappings).flatMap(([robloxRoleId, discordRoleIds]) =>
      discordRoleIds.map((discordRoleId) => `Roblox \`${robloxRoleId}\` → <@&${discordRoleId}>`));
    const roleMappingFields = mappingFields(mappings);
    const baseFields = [
      { name: 'Authenticated Role', value: `<@&${stored.authenticatedRoleId}>`, inline: true },
      { name: 'Unauthenticated Role', value: `<@&${stored.unauthenticatedRoleId}>`, inline: true },
      { name: 'Roblox Group ID', value: stored.robloxGroupId, inline: true },
      { name: 'Log Channel', value: stored.logChannelId ? `<#${stored.logChannelId}>` : 'Not configured', inline: true },
    ];
    const fieldPages = [roleMappingFields.slice(0, 4)];
    for (let index = 4; index < roleMappingFields.length; index += 5) {
      fieldPages.push(roleMappingFields.slice(index, index + 5));
    }
    const mappingEmbeds = fieldPages.map((page, index) => ({
      color: 0x071D49,
      title: index === 0 ? (subcommand === 'view' ? '⚙️ Authentication Configuration' : '✅ Authentication Configuration Updated') : `⚙️ Role Mappings Continued (${index + 1}/${fieldPages.length})`,
      fields: [...(index === 0 ? baseFields : []), ...page],
    }));
    await interaction.editReply({ embeds: [mappingEmbeds[0]] });
    for (const embed of mappingEmbeds.slice(1)) {
      await interaction.followUp({ embeds: [embed], ephemeral: true });
    }
  } catch (error) {
    console.error('Authentication configuration failed:', error);
    await interaction.editReply({ embeds: [{ color: 0xC8102E, title: '❌ Configuration Failed', description: String(error.message || error).slice(0, 500) }] });
  }
}

async function handleCreateButton(interaction) {
  if (!interaction.inGuild() || !interaction.member.roles.cache.has(config.moderationLeadershipRoleId)) {
    await interaction.reply({ content: `Only <@&${config.moderationLeadershipRoleId}> may add buttons to messages.`, ephemeral: true });
    return;
  }
  if (!interaction.channel?.isTextBased()) {
    await interaction.reply({ content: 'Run this command in a text channel.', ephemeral: true });
    return;
  }
  try {
    const messageId = interaction.options.getString('message-id', true);
    if (!/^\d{17,20}$/.test(messageId)) throw new Error('Message ID must be a valid Discord snowflake.');
    const message = await interaction.channel.messages.fetch(messageId);
    if (message.author.id !== interaction.client.user.id) {
      throw new Error('Discord only allows this bot to edit messages that it originally sent.');
    }
    const payload = addLinkButtonToMessage(message, {
      label: interaction.options.getString('label', true),
      url: interaction.options.getString('link', true),
      hex: interaction.options.getString('hex', true),
      emoji: interaction.options.getString('emoji'),
    }, interaction.guild);
    await message.edit(payload);
    await interaction.reply({ content: 'Button added to the existing message. Discord fixes link buttons to its link-button style; the selected hex was applied to the message accent.', ephemeral: true });
  } catch (error) {
    await interaction.reply({ content: `Could not add button: ${String(error.message || error).slice(0, 500)}`, ephemeral: true });
  }
}

async function handleReactionRole(interaction) {
  if (!interaction.inGuild() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ content: 'You need **Manage Server** to configure reaction roles.', ephemeral: true });
    return;
  }
  if (!interaction.channel?.isTextBased()) {
    await interaction.reply({ content: 'Run this command in a text channel.', ephemeral: true });
    return;
  }
  if (!database.configured) {
    await interaction.reply({ content: 'Reaction roles require `DATABASE_URL` so mappings survive restarts.', ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'create') {
      const role = interaction.options.getRole('role', true);
      if (role.id === interaction.guild.roles.everyone.id || role.managed || !role.editable) {
        throw new Error('That role cannot be managed. Move the bot role above it and do not select @everyone or an integration role.');
      }
      const selected = reactionInput(interaction.options.getString('emoji', true), interaction.guild);
      const panel = await interaction.channel.send({ embeds: [{
        color: parseHexColor(interaction.options.getString('hex')),
        description: interaction.options.getString('message', true).slice(0, 4096),
        fields: [{ name: 'Reaction Role', value: `${selected.reactable} — ${role}` }],
      }] });
      await panel.react(selected.reactable);
      await database.addReactionRole({
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        messageId: panel.id,
        emojiKey: selected.key,
        roleId: role.id,
        createdBy: interaction.user.id,
      });
      await interaction.editReply(`Reaction role created: [open message](${panel.url}).`);
      return;
    }
    if (subcommand === 'remove') {
      const messageId = interaction.options.getString('message-id', true).trim();
      if (!/^\d{17,20}$/.test(messageId)) throw new Error('Enter a valid Discord message ID.');
      const selected = reactionInput(interaction.options.getString('emoji', true), interaction.guild);
      const removed = await database.removeReactionRole(interaction.guildId, messageId, selected.key);
      await interaction.editReply(removed ? 'Reaction-role mapping removed. The original message was left in place.' : 'No matching reaction-role mapping was found.');
      return;
    }
    const mappings = await database.listReactionRoles(interaction.guildId);
    const lines = mappings.map((entry) => `<#${entry.channel_id}> · message \`${entry.message_id}\` · ${entry.emoji_key} → <@&${entry.discord_role_id}>`);
    const pages = splitMessage(lines.join('\n') || 'No reaction roles are configured.');
    await interaction.editReply(pages.shift());
    for (const content of pages) await interaction.followUp({ content, ephemeral: true });
  } catch (error) {
    console.error('Reaction-role configuration failed:', error);
    await interaction.editReply(`Reaction-role configuration failed: ${String(error.message || error).slice(0, 500)}`);
  }
}

async function applyReactionRole(reaction, user, add) {
  if (user.bot || !database.configured) return;
  try {
    if (reaction.partial) await reaction.fetch();
    const mapping = await database.getReactionRole(reaction.message.id, reactionKey(reaction.emoji));
    if (!mapping) return;
    const guild = reaction.message.guild;
    if (!guild || String(guild.id) !== String(mapping.guild_id)) return;
    const [member, role] = await Promise.all([
      guild.members.fetch(user.id),
      guild.roles.fetch(String(mapping.discord_role_id)),
    ]);
    if (!role?.editable) throw new Error(`Reaction role ${mapping.discord_role_id} is not manageable by the bot`);
    if (add && !member.roles.cache.has(role.id)) await member.roles.add(role, 'Reaction role selected');
    if (!add && member.roles.cache.has(role.id)) await member.roles.remove(role, 'Reaction role removed');
  } catch (error) {
    console.error(`Could not ${add ? 'add' : 'remove'} reaction role:`, error);
  }
}

function moderationAccess(member, foundersOnly = false) {
  return foundersOnly
    ? canUseFounderCommands(member, config.moderationFounderRoleId)
    : canUseLeadershipCommands(member, ROLE_GROUPS, config.moderationLeadershipRoleId, config.moderationFounderRoleId);
}

async function moderationMembers(interaction) {
  const user = interaction.options.getUser('user', true);
  const [caller, target] = await Promise.all([
    interaction.guild.members.fetch(interaction.user.id),
    interaction.guild.members.fetch(user.id),
  ]);
  return { caller, target };
}

async function handleMemberModeration(interaction, action) {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'Run this command inside the Delta server.', ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    const foundersOnly = action === 'ban';
    const { caller, target } = await moderationMembers(interaction);
    if (!moderationAccess(caller, foundersOnly)) {
      await interaction.editReply(foundersOnly ? '❌ Only Delta Founders may use this command.' : '❌ You must be Delta Leadership or higher to use this command.');
      return;
    }
    const hierarchyError = targetHierarchyError(caller, target, interaction.guild.ownerId);
    if (hierarchyError) { await interaction.editReply(`❌ ${hierarchyError}`); return; }
    const reason = interaction.options.getString('reason')?.trim() || `No reason provided by ${interaction.user.tag}`;
    let detail;
    if (action === 'timeout') {
      if (!target.moderatable) throw new Error('My bot role must be above this member before I can timeout them.');
      const duration = interaction.options.getString('duration', true);
      await target.timeout(TIMEOUT_DURATIONS[duration], reason);
      detail = `Timed out for **${duration}**`;
    } else if (action === 'kick') {
      if (!target.kickable) throw new Error('My bot role must be above this member before I can kick them.');
      await target.kick(reason);
      detail = 'Kicked from the server';
    } else {
      if (!target.bannable) throw new Error('My bot role must be above this member before I can ban them.');
      await target.ban({ reason });
      detail = 'Banned from the server';
    }
    const embed = { color: 0xC8102E, title: `✅ Member ${action === 'timeout' ? 'Timed Out' : action === 'kick' ? 'Kicked' : 'Banned'}`, fields: [
      { name: 'Member', value: `${target}`, inline: true },
      { name: 'Moderator', value: `${caller}`, inline: true },
      { name: 'Action', value: detail },
      { name: 'Reason', value: reason.slice(0, 1024) },
    ] };
    await recordAudit(interaction, {
      targetId: target.id, targetUsername: target.user.tag,
      executorId: caller.id, executorUsername: caller.user.tag,
      roleId: null, roleName: null, action: action.toUpperCase(),
    }, embed);
    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error(`${action} command failed:`, error);
    await interaction.editReply(`❌ ${String(error.message || error).slice(0, 500)}`);
  }
}

async function handleDeleteMessages(interaction) {
  if (!interaction.inGuild() || !interaction.channel?.isTextBased()) {
    await interaction.reply({ content: 'Run this command in a server text channel.', ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    const { caller, target } = await moderationMembers(interaction);
    if (!moderationAccess(caller, true)) {
      await interaction.editReply('❌ Only Delta Founders may use this command.');
      return;
    }
    const hierarchyError = targetHierarchyError(caller, target, interaction.guild.ownerId);
    if (hierarchyError) { await interaction.editReply(`❌ ${hierarchyError}`); return; }
    const amount = interaction.options.getInteger('amount', true);
    const recent = await interaction.channel.messages.fetch({ limit: 100 });
    const selected = [...recent.values()].filter((message) => message.author.id === target.id).slice(0, amount);
    if (!selected.length) {
      await interaction.editReply(`No recent messages from ${target} were found in this channel.`);
      return;
    }
    const deleted = await interaction.channel.bulkDelete(selected, true);
    const embed = { color: 0xC8102E, title: '✅ Messages Deleted', fields: [
      { name: 'Member', value: `${target}`, inline: true },
      { name: 'Founder', value: `${caller}`, inline: true },
      { name: 'Deleted', value: String(deleted.size), inline: true },
      { name: 'Channel', value: `${interaction.channel}` },
    ] };
    await recordAudit(interaction, {
      targetId: target.id, targetUsername: target.user.tag,
      executorId: caller.id, executorUsername: caller.user.tag,
      roleId: null, roleName: null, action: `MESSAGE_DELETE:${deleted.size}`,
    }, embed);
    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error('Delete messages command failed:', error);
    await interaction.editReply(`❌ Could not delete messages: ${String(error.message || error).slice(0, 500)}`);
  }
}

const activeNewsletters = new Set();

async function handleNewsletter(interaction) {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'Run this command inside the Delta server.', ephemeral: true });
    return;
  }
  const caller = await interaction.guild.members.fetch(interaction.user.id);
  if (!caller.roles.cache.has(config.moderationFounderRoleId)) {
    await interaction.reply({ content: `Only <@&${config.moderationFounderRoleId}> may send server newsletters.`, ephemeral: true });
    return;
  }
  if (activeNewsletters.has(interaction.guildId)) {
    await interaction.reply({ content: 'A newsletter is already being delivered in this server. Please wait for it to finish.', ephemeral: true });
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  activeNewsletters.add(interaction.guildId);
  try {
    const content = newsletterContent(interaction.options.getString('message', true));
    const members = await interaction.guild.members.fetch();
    let delivered = 0;
    let failed = 0;
    for (const member of members.values()) {
      if (member.user.bot) continue;
      try {
        await member.send({ content, allowedMentions: { parse: [] } });
        delivered += 1;
      } catch {
        failed += 1;
      }
    }
    const summary = {
      color: 0x071D49,
      title: 'Newsletter Delivery Complete',
      fields: [
        { name: 'Delivered', value: String(delivered), inline: true },
        { name: 'Failed/DMs Closed', value: String(failed), inline: true },
        { name: 'Executed By', value: `${caller} (${caller.user.tag})` },
      ],
      timestamp: new Date().toISOString(),
    };
    await sendServerLog(interaction.guild, summary);
    await interaction.editReply({ embeds: [summary] });
  } catch (error) {
    console.error('Newsletter delivery failed:', error);
    await interaction.editReply(`❌ Newsletter failed: ${String(error.message || error).slice(0, 500)}`);
  } finally {
    activeNewsletters.delete(interaction.guildId);
  }
}

client.on(Events.MessageReactionAdd, (reaction, user) => applyReactionRole(reaction, user, true));
client.on(Events.MessageReactionRemove, (reaction, user) => applyReactionRole(reaction, user, false));

const intentionallyDeletedMessages = new Set();
const messageSnapshots = createMessageSnapshotCache();

client.on(Events.MessageCreate, async (message) => {
  messageSnapshots.remember(message);
  if (!message.inGuild() || message.author.bot || !containsDiscordInvite(message.content)) return;
  if (isTicketChannel(message.channel)) return;
  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (memberAtOrAboveRole(member, config.unauthenticatedRoleId)) return;
  try {
    intentionallyDeletedMessages.add(message.id);
    await message.delete();
    setTimeout(() => intentionallyDeletedMessages.delete(message.id), 10_000).unref?.();
    await sendServerLog(message.guild, {
      color: 0xC8102E,
      title: 'Unauthorized Invite Removed',
      fields: [
        { name: 'Member', value: `${message.author} (${message.author.tag})` },
        { name: 'Channel', value: `${message.channel}` },
        { name: 'Message', value: messageDescription(message) },
        { name: 'Executed By', value: `${client.user} (automatic invite enforcement)` },
      ],
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    intentionallyDeletedMessages.delete(message.id);
    console.error('Could not remove unauthorized invite:', error);
  }
});

client.on(Events.MessageDelete, async (message) => {
  const snapshot = messageSnapshots.take(message.id);
  if (!message.guild || intentionallyDeletedMessages.delete(message.id)) return;
  const authorId = message.author?.id || snapshot?.authorId;
  const actor = authorId
    ? await recentAuditActor(message.guild, AuditLogEvent.MessageDelete, authorId)
    : null;
  await sendServerLog(message.guild, {
    color: 0xC8102E,
    title: 'Message Deleted',
    fields: [
      { name: 'Author', value: message.author
        ? `${message.author} (${message.author.tag})`
        : snapshot?.authorId ? `<@${snapshot.authorId}> (${snapshot.authorTag || snapshot.authorId})` : 'Unknown or uncached' },
      { name: 'Channel', value: message.channel ? `${message.channel}` : 'Unknown' },
      { name: 'Deleted Message', value: messageDescription({ content: message.content || snapshot?.content }) },
      { name: 'Executed By', value: executedBy(actor, message.author
        ? `${message.author} (${message.author.tag}) — likely self-deleted` : 'Unknown (audit entry unavailable)') },
    ],
    timestamp: new Date().toISOString(),
  });
});

client.on(Events.MessageBulkDelete, async (messages, channel) => {
  const guild = channel.guild;
  if (!guild) return;
  const count = [...messages.keys()].filter((id) => {
    messageSnapshots.take(id);
    return !intentionallyDeletedMessages.delete(id);
  }).length;
  if (!count) return;
  const actor = await recentAuditActor(guild, AuditLogEvent.MessageBulkDelete, channel.id);
  await sendServerLog(guild, {
    color: 0xC8102E,
    title: 'Messages Bulk Deleted',
    fields: [
      { name: 'Channel', value: `${channel}` },
      { name: 'Messages', value: String(count) },
      { name: 'Executed By', value: executedBy(actor) },
    ],
    timestamp: new Date().toISOString(),
  });
});

client.on(Events.MessageUpdate, async (oldMessage, newMessage) => {
  if (newMessage.partial) await newMessage.fetch().catch(() => null);
  const previous = messageSnapshots.get(newMessage.id);
  const before = oldMessage.content || previous?.content || '';
  messageSnapshots.remember(newMessage);
  if (!newMessage.guild || newMessage.author?.bot || before === newMessage.content) return;
  await sendServerLog(newMessage.guild, {
    color: 0x236192,
    title: 'Message Edited',
    fields: [
      { name: 'Author', value: newMessage.author ? `${newMessage.author} (${newMessage.author.tag})` : 'Unknown or uncached' },
      { name: 'Channel', value: `${newMessage.channel}` },
      { name: 'Before', value: messageDescription({ content: before }).slice(0, 1024) },
      { name: 'After', value: messageDescription(newMessage).slice(0, 1024) },
      { name: 'Executed By', value: executedBy(newMessage.author) },
      { name: 'Message', value: `[Jump to message](${newMessage.url})` },
    ],
    timestamp: new Date().toISOString(),
  });
});

client.on(Events.AutoModerationActionExecution, async (execution) => {
  const member = execution.member || await execution.guild.members.fetch(execution.userId).catch(() => null);
  const rule = await execution.guild.autoModerationRules.fetch(execution.ruleId).catch(() => null);
  const actionNames = { 1: 'Message blocked', 2: 'Alert sent', 3: 'Member timed out', 4: 'Interaction blocked' };
  await sendServerLog(execution.guild, {
    color: DELTA_COLORS.red,
    title: 'AutoMod Violation Detected',
    description: 'Discord AutoMod intervened to protect the Delta community.',
    fields: [
      { name: 'Member', value: member ? `${member} (${member.user.tag})` : `<@${execution.userId}>` },
      { name: 'Rule', value: rule?.name || `Rule ${execution.ruleId}`, inline: true },
      { name: 'Action', value: actionNames[execution.action.type] || `Type ${execution.action.type}`, inline: true },
      { name: 'Channel', value: execution.channel ? `${execution.channel}` : `<#${execution.channelId}>` },
      { name: 'Matched Content', value: (execution.matchedContent || execution.content || '*Content was withheld by Discord.*').slice(0, 1024) },
      { name: 'User ID', value: `\`${execution.userId}\`` },
    ],
  }, execution.action.type === 3);
});

client.on(Events.InviteCreate, async (invite) => {
  if (!invite.guild || !invite.inviter || isTicketChannel(invite.channel)) return;
  const member = await invite.guild.members.fetch(invite.inviter.id).catch(() => null);
  if (memberAtOrAboveRole(member, config.unauthenticatedRoleId)) return;
  try { await invite.delete('Invite creation is restricted below the configured access role'); } catch (error) {
    console.error('Could not revoke unauthorized invite:', error);
  }
  await sendServerLog(invite.guild, {
    color: 0xC8102E,
    title: 'Unauthorized Server Invite Revoked',
    fields: [
      { name: 'Created By', value: `${invite.inviter} (${invite.inviter.tag})` },
      { name: 'Channel', value: invite.channel ? `${invite.channel}` : 'Unknown' },
      { name: 'Invite Code', value: `\`${invite.code}\`` },
      { name: 'Executed By', value: executedBy(invite.inviter) },
      { name: 'Revoked By', value: `${client.user} (automatic invite enforcement)` },
    ],
    timestamp: new Date().toISOString(),
  });
});

client.on(Events.GuildBanAdd, async (ban) => {
  const actor = await recentAuditActor(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id);
  await sendServerLog(ban.guild, {
    color: 0xC8102E,
    title: 'Member Banned',
    fields: [
      { name: 'Member', value: `${ban.user} (${ban.user.tag})` },
      { name: 'Reason', value: ban.reason || 'No reason available' },
      { name: 'Executed By', value: executedBy(actor) },
    ],
    timestamp: new Date().toISOString(),
  }, true);
});

client.on(Events.GuildMemberRemove, async (member) => {
  let kick = null;
  try {
    const logs = await member.guild.fetchAuditLogs({ type: AuditLogEvent.MemberKick, limit: 1 });
    const entry = logs.entries.first();
    if (entry?.target?.id === member.id && Date.now() - entry.createdTimestamp < 10_000) kick = entry;
  } catch (error) {
    console.warn('Could not inspect kick audit log:', error.message);
  }
  await sendServerLog(member.guild, {
    color: kick ? 0xC8102E : 0x6B7280,
    title: kick ? 'Member Kicked' : 'Member Left',
    fields: [
      { name: 'Member', value: `${member.user} (${member.user.tag})` },
      { name: 'Joined Server', value: member.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:F> • <t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : 'Unknown' },
      { name: 'Member Count', value: member.guild.memberCount.toLocaleString(), inline: true },
      { name: 'User ID', value: `\`${member.id}\``, inline: true },
      ...(kick ? [
        { name: 'Moderator', value: kick.executor ? `${kick.executor} (${kick.executor.tag})` : 'Unknown' },
        { name: 'Reason', value: kick.reason || 'No reason available' },
      ] : []),
      ...(!kick ? [{ name: 'Executed By', value: 'Member departure (not a moderation action)' }] : []),
    ],
    timestamp: new Date().toISOString(),
  }, Boolean(kick));
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (await crewTasks.handle(interaction)) return;
  if (interaction.isButton() && interaction.customId === 'skymiles:open-website') {
    await handleWebsiteButton(interaction);
    return;
  }
  if (interaction.isButton() && interaction.customId.startsWith('flight-format:')) {
    await flightFormatAction(interaction);
    return;
  }
  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('update-remove:')) {
    await handleUpdateRemoveSelect(interaction);
    return;
  }
  if (interaction.isButton() && interaction.customId === 'authentication-panel:start') {
    if (!correctGuild(interaction)) {
      await interaction.reply({ content: 'Use authentication in the configured Delta Air Lines server.', ephemeral: true });
      return;
    }
    await showAuthenticationModal(interaction);
    return;
  }
  if (interaction.isModalSubmit() && (interaction.customId.startsWith('authenticate-rp:')
    || interaction.customId === 'authentication-panel:details')) {
    await handleAuthenticateModal(interaction);
    return;
  }
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'bot-version') {
    await interaction.reply({
      content: `Delta Virtual Assistant **v${botVersion}** — Delta Airlines layout enabled.`,
      ephemeral: true,
    });
    return;
  }

  if (interaction.commandName === 'sync-roster') {
    await handleRosterSync(interaction, client, [config.guildId, process.env.DELTA_CREW_GUILD_ID].filter(Boolean));
    return;
  }

  if (interaction.commandName === 'format') {
    await previewFlightFormat(interaction);
    return;
  }
  if (interaction.commandName === 'flight-host') {
    await handleFlightHost(interaction);
    return;
  }

  if (interaction.commandName === 'skymiles') {
    if (!(await skyMilesAdminAllowed(interaction))) { await interaction.reply({content:'Only Delta Leadership or Founders may post the SkyMiles guide.',ephemeral:true}); return; }
    await handleSkyMilesSignup(interaction,{leadershipAuthorized:true});
    return;
  }
  if (interaction.commandName === 'amex') { await handleAmex(interaction); return; }
  if (interaction.commandName === 'skymiles-ledger') {
    await handleSkyMiles(interaction);
    return;
  }
  if (interaction.commandName === 'info') {
    await handleInfo(interaction);
    return;
  }
  if (interaction.commandName === 'logs-update') {
    await handleLogsUpdate(interaction);
    return;
  }
  if (interaction.commandName === 'authenticate') {
    await handleAuthenticate(interaction);
    return;
  }
  if (interaction.commandName === 'update') {
    await handleUpdate(interaction);
    return;
  }
  if (interaction.commandName === 'getrole') {
    await handleGetRole(interaction);
    return;
  }
  if (interaction.commandName === 'unlink') {
    await handleUnlink(interaction);
    return;
  }
  if (interaction.commandName === 'authentication-config') {
    await handleAuthenticationConfig(interaction);
    return;
  }
  if (interaction.commandName === 'create-button') {
    await handleCreateButton(interaction);
    return;
  }
  if (interaction.commandName === 'reaction-role') {
    await handleReactionRole(interaction);
    return;
  }
  if (interaction.commandName === 'timeout') {
    await handleMemberModeration(interaction, 'timeout');
    return;
  }
  if (interaction.commandName === 'kick') {
    await handleMemberModeration(interaction, 'kick');
    return;
  }
  if (interaction.commandName === 'ban') {
    await handleMemberModeration(interaction, 'ban');
    return;
  }
  if (interaction.commandName === 'delete') {
    await handleDeleteMessages(interaction);
    return;
  }
  if (interaction.commandName === 'web-news') {
    await handleWebNews(interaction, config.guildId || MAIN_DELTA_GUILD_ID);
    return;
  }
  if (interaction.commandName === 'newsletter') {
    await handleNewsletter(interaction);
    return;
  }
  if (interaction.commandName === 'authentication-panel') {
    if (!interaction.inGuild() || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({ content: 'You need **Manage Server** to post the authentication panel.', ephemeral: true });
      return;
    }
    if (!interaction.channel?.isTextBased()) {
      await interaction.reply({ content: 'Run this command in a text channel.', ephemeral: true });
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    try {
      await interaction.guild.emojis.fetch().catch((error) => {
        console.warn('Could not refresh authentication-panel emojis; using the current cache:', error.message);
      });
      const images = await loadAuthenticationPanelImages({
        welcome: interaction.options.getAttachment('welcome-banner')?.url,
        middle: interaction.options.getAttachment('middle-banner')?.url,
        bottom: interaction.options.getAttachment('bottom-banner')?.url,
      });
      const messages = authenticationPanelPayloads(interaction.guild, images);
      for (const payload of messages) await interaction.channel.send(payload);
      await interaction.editReply(`Authentication panel posted as ${messages.length} messages.`);
    } catch (error) {
      console.error('Could not post authentication panel:', error);
      await interaction.editReply(
        `I could not post the authentication panel: ${String(error.message || error).slice(0, 500)}. `
        + 'Make sure the banner links are current, or upload all three PNGs directly with the command. I also need View Channel, Send Messages, Attach Files, and Use External Emojis in this channel.',
      );
    }
    return;
  }
  if (interaction.commandName !== 'setup') return;

  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'Run this command inside a server.', ephemeral: true });
    return;
  }

  const mode = interaction.options.getString('mode', true);
  const section = interaction.options.getString('section', true);
  if (mode === 'preview') {
    const sections = [];
    if (section !== 'channels') sections.push(`__ROLES__\n${formatRoles()}`);
    if (section !== 'roles') sections.push(`__CHANNELS__\n${formatLayout()}`);
    const preview = splitMessage(
      `Nothing has been changed. Here is the proposed setup:\n\n${sections.join('\n\n')}`,
    );
    await interaction.reply({ content: preview.shift(), ephemeral: true });
    for (const content of preview) await interaction.followUp({ content, ephemeral: true });
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  try {
    const results = [];
    const warnings = [];
    if (section !== 'channels') {
      const roles = await runSetupStep('creating or checking roles', () => applyRoles(interaction.guild));
      results.push(`Roles: created ${roles.created}, skipped ${roles.skipped}.`);
      warnings.push(...roles.warnings);
    }
    if (section !== 'roles') {
      const channels = await applyChannels(interaction.guild);
      results.push(
        `Channels: created ${channels.categoriesCreated} categories and ${channels.channelsCreated} channels; `
        + `skipped ${channels.channelsSkipped} existing channels.`,
      );
      warnings.push(...channels.warnings);
    }
    await interaction.editReply(`Setup complete. ${results.join(' ')}`
      + (warnings.length ? `\n\n⚠️ ${warnings.join('\n⚠️ ')}` : ''));
  } catch (error) {
    console.error('Server setup failed:', error);
    await interaction.editReply(
      `Setup failed during **${error.setupStep || 'an unknown step'}**`
      + `${error.code ? ` (Discord code ${error.code})` : ''}: `
      + `\`${String(error.message || error).slice(0, 500)}\`. `
      + 'If this is a role hierarchy error, move the bot role above the roles it must manage.',
    );
  }
});

let reconnectTimer;
async function connectDiscord() {
  clearTimeout(reconnectTimer);
  try {
    await client.login(token);
  } catch (error) {
    health.markError(error);
    console.error('Discord login failed. The bot will retry in 15 seconds:', error);
    client.destroy();
    reconnectTimer = setTimeout(connectDiscord, 15_000);
  }
}

connectDiscord();


// Mirror Discord roster and role changes from both Delta servers to the same workbook.
async function mirrorDiscordMember(member) {
  if (!isSheetsConfigured() || member.user.bot) return;
  const roles = member.roles.cache.filter(role => role.id !== member.guild.id);
  try {
    await sheetsRequest('upsertDiscordMember', {
      userId: member.id, displayName: member.displayName, discordUsername: member.user.username,
      guildId: member.guild.id, guildName: member.guild.name,
      roleIds: roles.map(role => role.id), roleNames: roles.map(role => role.name),
    });
  } catch (error) {
    console.error('Google Sheets Discord roster sync failed:', error);
  }
}
client.on(Events.GuildMemberAdd, mirrorDiscordMember);
client.on(Events.GuildMemberUpdate, (_oldMember, member) => mirrorDiscordMember(member));
