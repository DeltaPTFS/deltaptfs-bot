'use strict';

// Crew webhook containment; permanent user sanctions require both verified founders.
const FOUNDERS = ['1263248306264608871', '874702650845843466'];
const PURGE_SECONDS = 604800;
const PREFIX = 'raid-webhook:';
const REVIEW_MS = 86400000;

function createWebhookGuard({client, guildId, auditType, logEvent, logger = console}) {
  const seen = new Map(), cases = new Map();
  const started = Date.now();
  let lastScan = 0;

  async function record(guild, title, text) {
    logger.warn(title+': '+text);
    if (logEvent) {
      try { await logEvent(guild,title,text); }
      catch (error) { logger.warn('Crew security log failed: '+error.message); }
    }
  }
  function components(review) {
    return [{type:1,components:[
      {type:2,style:3,label:review.approvals.size ? 'Approved ('+review.approvals.size+'/2)'+(review.failed?' — Retry Ban':'') : 'Approve (0/2)',custom_id:PREFIX+review.id+':yes',disabled:review.resolved||!review.actorId},
      {type:2,style:4,label:review.declined?'Declined':'No — Do Not Ban',custom_id:PREFIX+review.id+':no',disabled:review.resolved}
    ]}];
  }
  async function sync(review) {
    await Promise.allSettled(review.messages.map(async message=>{
      try { await message.edit({content:review.status,components:components(review),allowedMentions:{parse:[]}}); }
      catch(error){logger.warn('Crew review DM update failed: '+error.message);}
    }));
  }
  function serialize(review, task) {
    const next = review.tail.then(task);
    review.tail=next.catch(error=>logger.warn('Crew raid decision failed: '+error.message));
    return next;
  }

  async function onAudit(entry, guild) {
    if (guild?.id !== guildId || entry.action !== auditType) return;
    const now=Date.now();
    for (const [id, ts] of seen) if (now-ts>600000) seen.delete(id);
    if (seen.has(entry.id)) return;
    seen.set(entry.id,now);
    const targetId=entry.targetId||entry.target?.id;
    const actorId=entry.executorId||entry.executor?.id;
    const actor=entry.executor?.tag||entry.executor?.username||(actorId?('User '+actorId):'Unknown');
    let removed=false, channel=null;
    if(targetId){
      try{
        const hooks=await guild.fetchWebhooks(),hook=hooks.get(targetId);
        if(hook){channel=guild.channels.cache.get(hook.channelId);await hook.delete('Delta Crew: webhooks are prohibited');}
        removed=true;
      }catch(error){logger.warn('Webhook removal failed: '+error.message);}
    }
    if(channel?.messages?.fetch){
      try{
        const messages=await channel.messages.fetch({limit:100});
        for(const message of messages.values()){
          if(message.webhookId===targetId){
            try{await message.delete();}catch(error){if(error.code!==10008)logger.warn('Webhook history cleanup failed: '+error.message);}
          }
        }
      }catch(error){logger.warn('Webhook history fetch failed: '+error.message);}
    }
    const review={id:String(entry.id),guild,actorId,actor,targetId,removed,approvals:new Map(),messages:[],resolved:false,declined:false,failed:false,tail:Promise.resolve(),status:'Awaiting Cookie and GRAH (0/2). No ban has been issued.'};
    cases.set(review.id,review);
    const timer=setTimeout(()=>serialize(review,async()=>{
      if(review.resolved)return;
      review.resolved=true;review.status='Review expired ('+review.approvals.size+'/2). No ban was issued.';
      await sync(review);cases.delete(review.id);
      await record(guild,'Webhook review expired','Case '+review.id+' | Creator '+(actorId||'unknown')+' | '+review.status);
    }).catch(()=>{}),REVIEW_MS);
    timer.unref?.();review.timer=timer;
    const embed={title:'Delta Crew | Webhook violation',color:0xC8102E,description:'Creator: '+actor+' ('+(actorId||'unavailable')+')\nWebhook: '+(targetId||'unknown')+'\nWebhook removed: '+removed+'\nBoth founders must approve before the creator is banned and recent messages purged.'};
    await Promise.allSettled(FOUNDERS.map(async id=>{
      try{
        const user=await client.users.fetch(id);
        const message=await user.send({content:review.status,embeds:[embed],components:components(review),allowedMentions:{parse:[]}});
        await serialize(review,async()=>{review.messages.push(message);await sync(review);});
      }catch(error){logger.warn('Webhook alert DM failed for '+id+': '+error.message);}
    }));
    await record(guild,'Webhook review requested','Case '+review.id+' | Creator '+actor+' ('+(actorId||'unknown')+') | Webhook '+(targetId||'unknown')+' | Removed: '+removed+' | DMs: '+review.messages.length+'/2');
  }

  async function onButton(interaction){
    if(!interaction.isButton()||!interaction.customId.startsWith(PREFIX))return false;
    const [,id,action]=interaction.customId.split(':');
    if(!FOUNDERS.includes(interaction.user.id)||interaction.inGuild()){
      await interaction.reply({content:'Only Cookie and GRAH can decide this private review.',ephemeral:true});return true;
    }
    const review=cases.get(id);
    if(!review||!['yes','no'].includes(action)){
      await interaction.reply({content:'This review has expired or is no longer available.'});return true;
    }
    await interaction.deferUpdate();
    await serialize(review,async()=>{
      if(review.resolved){await interaction.followUp({content:'This review has already been decided.'});return;}
      const voter=interaction.user.tag||interaction.user.username||interaction.user.id;
      const identity=voter+' ('+interaction.user.id+')';
      if(action==='yes'){
        if(!review.actorId||[review.guild.ownerId,client.user?.id,...FOUNDERS].includes(review.actorId)){
          await interaction.followUp({content:'Creator is unknown or protected; manual review required.'});return;
        }
        const first=!review.approvals.has(interaction.user.id);
        review.approvals.set(interaction.user.id,identity);
        const count=review.approvals.size;
        if(first)await record(review.guild,'Webhook approval recorded','Case '+id+' | Creator '+review.actorId+' | Approved by '+identity+' | '+count+'/2');
        if(!FOUNDERS.every(uid=>review.approvals.has(uid))){
          review.status='Approved ('+count+'/2). Waiting for the other founder. No ban has been issued.';
          await sync(review);await interaction.followUp({content:'Your vote is recorded ('+count+'/2).'});return;
        }
        try{
          await review.guild.members.ban(review.actorId,{deleteMessageSeconds:PURGE_SECONDS,reason:'Delta Crew: webhook creation — unanimously approved by both founders'});
        }catch(error){
          review.failed=true;review.status='Approved (2/2), but the ban failed. Check permissions and retry.';
          await sync(review);await record(review.guild,'Webhook ban failed','Case '+id+' | Creator '+review.actorId+' | '+error.message);
          await interaction.followUp({content:review.status});return;
        }
        review.status='Approved (2/2). Creator banned; seven-day message purge requested.';
      }else{
        review.declined=true;review.status='Ban declined by '+identity+'. No ban was issued.';
      }
      review.resolved=true;clearTimeout(review.timer);
      await sync(review);
      await record(review.guild,'Webhook review decision','Case '+id+' | Creator '+(review.actorId||'unknown')+' | Approvals: '+([...review.approvals.values()].join(', ')||'None')+' | Final reviewer: '+identity+' | '+review.status);
      await interaction.followUp({content:review.status});
      cases.delete(id);
    });
    return true;
  }

  async function onUpdate(channel){
    if(channel?.guild?.id!==guildId||Date.now()-lastScan<2000)return;
    lastScan=Date.now();
    try{
      const logs=await channel.guild.fetchAuditLogs({type:auditType,limit:25});
      for(const entry of logs.entries.values()){
        if(entry.createdTimestamp>=started&&Date.now()-entry.createdTimestamp<=120000)await onAudit(entry,channel.guild);
      }
    }catch(error){logger.warn('Webhook audit fallback failed: '+error.message);}
  }
  async function onMessage(message){
    if(message.guildId!==guildId||!message.webhookId||message.interactionMetadata||message.interaction)return false;
    try{await message.delete();}catch(error){if(error.code!==10008)logger.warn('Prohibited webhook message delete failed: '+error.message);}
    return true;
  }
  return {onAudit,onUpdate,onMessage,onButton};
}
module.exports={createWebhookGuard};
