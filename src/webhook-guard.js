'use strict';

// Dedicated Crew webhook policy. Never infer who created a webhook from its
// name or message author; only Discord's authenticated audit entry can trigger a ban.
const FOUNDERS = ['1263248306264608871', '874702650845843466'];
const PURGE_SECONDS = 7 * 24 * 60 * 60;

function createWebhookGuard({client, guildId, auditType, logger = console}) {
  const seen = new Map();
  const started = Date.now();
  let lastScan = 0;

  async function notify(text) {
    logger.warn(text);
    await Promise.allSettled(FOUNDERS.map(async id => {
      try {
        const user = await client.users.fetch(id);
        await user.send({content: text, allowedMentions: {parse: []}});
      } catch (error) {
        logger.warn('Webhook alert DM failed for '+id+': '+error.message);
      }
    }));
  }

  async function onAudit(entry, guild) {
    if (guild?.id !== guildId || entry.action !== auditType) return;
    const now = Date.now();
    for (const [id, ts] of seen) if (now-ts > 600000) seen.delete(id);
    if (seen.has(entry.id)) return;
    seen.set(entry.id, now);
    const targetId = entry.targetId || entry.target?.id;
    const actorId = entry.executorId || entry.executor?.id;
    let removed = false, banned = false, channel = null;
    if (targetId) {
      try {
        const hooks = await guild.fetchWebhooks();
        const hook = hooks.get(targetId);
        if (hook) {
          channel = guild.channels.cache.get(hook.channelId);
          await hook.delete('Delta Crew: webhooks are prohibited');
        }
        removed = true;
      } catch (error) { logger.warn('Webhook removal failed: '+error.message); }
    }
    if (actorId && actorId !== guild.ownerId && actorId !== client.user?.id) {
      try {
        await guild.members.ban(actorId, {deleteMessageSeconds: PURGE_SECONDS, reason: 'Delta Crew: unauthorized webhook creation (audit confirmed)'});
        banned = true;
      } catch (error) { logger.warn('Webhook creator ban failed: '+error.message); }
    }
    if (channel?.messages?.fetch) {
      try {
        const messages = await channel.messages.fetch({limit: 100});
        for (const message of messages.values()) {
          if (message.webhookId === targetId) {
            try { await message.delete(); }
            catch (error) { if (error.code !== 10008) logger.warn('Webhook history cleanup failed: '+error.message); }
          }
        }
      } catch (error) { logger.warn('Webhook history fetch failed: '+error.message); }
    }
    await notify('**Delta Crew — Webhook violation**\nCreator: '+(actorId||'unknown')+' | Webhook: '+(targetId||'unknown')+
      '\nWebhook removed: '+removed+' | Creator banned: '+banned+
      '\n'+(banned?'Seven-day creator message purge requested.':'Manual security review required; ban not completed.'));
  }

  async function onUpdate(channel) {
    if (channel?.guild?.id !== guildId || Date.now()-lastScan < 2000) return;
    lastScan = Date.now();
    try {
      const logs = await channel.guild.fetchAuditLogs({type: auditType, limit: 25});
      for (const entry of logs.entries.values()) {
        if (entry.createdTimestamp >= started && Date.now()-entry.createdTimestamp <= 120000)
          await onAudit(entry, channel.guild);
      }
    } catch (error) { logger.warn('Webhook audit fallback failed: '+error.message); }
  }

  async function onMessage(message) {
    if (message.guildId !== guildId || !message.webhookId ||
        message.interactionMetadata || message.interaction) return false;
    try { await message.delete(); }
    catch (error) { if (error.code !== 10008) logger.warn('Prohibited webhook message delete failed: '+error.message); }
    return true;
  }
  return {onAudit,onUpdate,onMessage};
}

module.exports = {createWebhookGuard};
