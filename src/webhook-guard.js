'use strict';
const {join}=require('node:path');
const DIVIDER=join(__dirname,'../assets/crew-divider.png');

// Audit-confirmed prohibited webhook creation is automatically banned; other bans require both founders.
const FOUNDERS = ['1263248306264608871', '874702650845843466'];
const PURGE_SECONDS = 604800;
const PREFIX = 'raid-webhook:';
const REVIEW_MS = 86400000;
const TIMEOUT_MS = 86400000;
const MASS_PING = /@(?:everyone|here)\b|<@&\d+>/i;
const RISK = (1n<<1n)|(1n<<2n)|(1n<<3n)|(1n<<4n)|(1n<<5n)|(1n<<17n)|(1n<<28n)|(1n<<29n);
function normalize(text=''){return text.normalize('NFKC').toLowerCase().replace(/\p{Cf}/gu,'').replace(/\s+/g,' ').trim();}
function flood(raw=''){
  const text=normalize(raw);if(text.length<80)return null;
  const chars=[...raw].filter(c=>!/\s/u.test(c));
  const symbols=chars.filter(c=>/[\p{So}\p{Sk}]/u.test(c)).length;
  const marks=chars.filter(c=>/[!?⚠‼]/u.test(c)).length;
  if(symbols>=30&&symbols>=chars.length*.35)return 'Excessive emoji/symbol flooding';
  if(marks>=55&&marks>=chars.length*.35)return 'Excessive punctuation flooding';
  const words=text.match(/[\p{L}\p{N}_]+/gu)||[];
  if(words.length>=20){const grams=new Map();for(let i=0;i<words.length-4;i++){const k=words.slice(i,i+5).join(' ');const n=(grams.get(k)||0)+1;grams.set(k,n);if(n>=4&&5*n>=words.length*.4)return 'Repeated phrase flooding';}}
  if(/([!?\w])\1{39,}/u.test(text))return 'Repeated character flooding';
  return null;
}
function bits(value){try{return BigInt(value??0);}catch{return 0n;}}



function safeAlertText(value,limit=500){
  return String(value||'').replace(/\s+/g,' ').slice(0,limit).replace(/@/g,'@/').replace(/</g,'‹').replace(/>/g,'›').replace(/[\\*_`~|\[\]]/g, ch=>'\\'+ch).slice(0,limit);
}
function securityFormat(actorId,actor,reason,evidence,voting=true,status='',guild=null){
  const identity=actorId?'<@'+actorId+'>, '+safeAlertText(actor,100)+' ('+actorId+')':'Unknown (audit attribution unavailable)';
  const server=guild?'\n> **Server -** '+safeAlertText(guild.name||guild.id,100)+' ('+guild.id+')':'';
  const action=safeAlertText(reason,380)+(evidence?'\n> **Message:** "'+safeAlertText(evidence,500)+'"':'');
  return "## <:Warning:1558321539491823627> SECURITY ALERT\n-# <:Blank:1539450419158323220> <:DownwardShift:1539450554684801044> 1021 N Outer Loop Rd, East Point, GA, 30344.\n\n> <:Tracking:1558321564137558156> **A new security alert needs your attention!** Review **all details below!**\n\n> <:Checklist:1558321861278965860> **Details**\n\n"+"> <:Nametag:1558320897696473209> **User -** "+identity+server+'\n'+"> <:PersonalScreen:1539450039330414703> **Action Done -** "+action+(voting?"\n\n## <:AgentAssist:1558321831868366919> Would you like to ban them?\n\n> <:CheckMark:1558321790827372544> **Yes.**\n> <:XMark:1558321808589987890> **No.**":'')+(status?'\n\n'+status:'')+"\n\n-# <:WingPinLogo:1539450205471252524> **Keep Climbing, Delta Air Lines.**";
}

function createWebhookGuard({client, guildId, auditType, logEvent, logger = console}) {
  const seen = new Map(), cases = new Map(), recent = new Map(), nativeHits = new Map(), audits = new Map(), notices = new Map(), campaigns = new Map(), reviews = new Map(), quarantine = new Map(), containment = new Map(), directMentions = new Map(), nativeMassRules = new Set();
  const joins=[];let raidUntil=0,lastPrune=0;
  const dmCases=new Map();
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
      {type:2,style:3,label:review.approvals.size ? 'Approved ('+review.approvals.size+'/2)'+(review.failed?' — Retry Ban':'') : 'Yes — Approve (0/2)',custom_id:PREFIX+guildId+':'+review.id+':yes',disabled:review.resolved||!review.actorId},
      {type:2,style:4,label:review.declined?'Declined':'No — Do Not Ban',custom_id:PREFIX+guildId+':'+review.id+':no',disabled:review.resolved}
    ]}];
  }
  async function sync(review) {
    await Promise.allSettled(review.messages.map(async message=>{
      try { await message.edit({content:securityFormat(review.actorId,review.actor,review.reason,review.evidence,!review.resolved,review.status,review.guild),components:components(review),allowedMentions:{parse:[]}}); }
      catch(error){logger.warn('Crew review DM update failed: '+error.message);}
    }));
  }
  function serialize(review, task) {
    const next = review.tail.then(task);
    review.tail=next.catch(error=>logger.warn('Crew raid decision failed: '+error.message));
    return next;
  }

  async function onAudit(entry, guild) {
    if (guild?.id !== guildId) return;
    if (entry.action !== auditType) return auditRisk(entry,guild);
    const now=Date.now();
    for (const [id, ts] of seen) if (now-ts>600000) seen.delete(id);
    if (seen.has(entry.id)) return;
    seen.set(entry.id,now);
    const targetId=entry.targetId||entry.target?.id;
    const actorId=entry.executorId||entry.executor?.id;
    const actor=entry.executor?.tag||entry.executor?.username||(actorId?('User '+actorId):'Unknown');
    const banTask=(async()=>{
      if(!actorId)return 'Automatic ban not issued: creator could not be verified.';
      if([guild.ownerId,client.user?.id].includes(actorId))return 'Automatic ban unavailable: Discord owner or bot account; immediate manual intervention required.';
      try{
        await guild.members.ban(actorId,{deleteMessageSeconds:PURGE_SECONDS,reason:'Delta Crew: audit-confirmed prohibited webhook creation'});
        return "<:CheckMark:1558321790827372544> **User officially banned.** Automatic ban; seven-day message purge requested.";
      }catch(error){logger.warn('Automatic webhook ban failed: '+error.message);return 'Automatic ban failed; check Ban Members and role hierarchy. Immediate manual intervention required.';}
    })();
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
        await Promise.allSettled([...messages.values()].filter(message=>message.webhookId===targetId).map(queueDelete));
      }catch(error){logger.warn('Webhook history fetch failed: '+error.message);}
    }
    const status=await banTask;
    const reason='Unauthorized webhook creation | Webhook '+(targetId||'unknown')+' | Removed: '+removed;
    const alert=securityFormat(actorId,actor,reason,null,false,status,guild);
    await record(guild,'Unauthorized webhook',alert);
    await Promise.allSettled(FOUNDERS.map(async uid=>{
      try{const user=await client.users.fetch(uid);await user.send({content:alert,files:[DIVIDER],allowedMentions:{parse:[]}});}catch(error){logger.warn('Webhook alert DM failed: '+error.message);}
    }));
  }

  async function requestReview({id,guild,actorId,actor,reason,evidence}){
    if(cases.has(id))return;
    const review={id,guild,actorId,actor,reason,evidence,approvals:new Map(),messages:[],resolved:false,declined:false,failed:false,tail:Promise.resolve(),status:'Awaiting Cookie and GRAH (0/2). No ban has been issued.'};
    cases.set(id,review);
    const timer=setTimeout(()=>serialize(review,async()=>{
      if(review.resolved)return;
      review.resolved=true;review.status='Review expired ('+review.approvals.size+'/2). No ban was issued.';
      await sync(review);forgetReview(review);
      await record(guild,'Raid review expired','Case '+review.id+' | User '+(actorId||'unknown')+' | '+review.status);
    }).catch(()=>{}),REVIEW_MS);
    timer.unref?.();review.timer=timer;
    await Promise.allSettled(FOUNDERS.map(async uid=>{
      try{
        const user=await client.users.fetch(uid);
        const message=await user.send({content:securityFormat(actorId,actor,reason,evidence,true,review.status,guild),files:[DIVIDER],components:components(review),allowedMentions:{parse:[]}});
        await serialize(review,async()=>{
          review.messages.push(message);
          if(!review.resolved)dmCases.set(message.id,{review,uid});
          await sync(review);
        });
        if(!review.resolved&&typeof message.react==='function'){
          for(const [emoji,fallback] of [['CheckMark:1558321790827372544','✅'],['XMark:1558321808589987890','❌']]){
            try{await message.react(emoji);}catch(error){try{await message.react(fallback);}catch(retry){logger.warn('Raid DM reaction failed: '+retry.message);}}
          }
        }
      }catch(error){logger.warn('Raid alert DM failed for '+uid+': '+error.message);}
    }));
    await record(guild,'Raid review requested','Case '+review.id+' | User '+actor+' ('+(actorId||'unknown')+') | Reason: '+reason+' | DMs: '+review.messages.length+'/2');
  }

  async function notify(guild,key,title,description,{actorId=null,actor='',evidence=null,status=''}={}){
    const now=Date.now();for(const [k,t] of notices)if(now-t>300000)notices.delete(k);
    if(notices.has(key))return;notices.set(key,now);
    await record(guild,title,description);
    await Promise.allSettled(FOUNDERS.map(async id=>{
      try{const user=await client.users.fetch(id);await user.send({content:securityFormat(actorId,actor,title+': '+description,evidence,false,status,guild),files:[DIVIDER],allowedMentions:{parse:[]}});}
      catch(error){logger.warn('Crew security DM failed: '+error.message);}
    }));
  }

  async function applyTimeout(guild,userId,reason,knownMember){
    if(!userId||[guild.ownerId,client.user?.id,...FOUNDERS].includes(userId))return 'Timeout unavailable: protected account.';
    const now=Date.now();quarantine.set(userId,now+60000);
    const prev=containment.get(userId);
    if(prev&&now-prev.time<10000)return prev.status;
    containment.set(userId,{time:now,status:'24-hour timeout requested; confirmation pending.'});
    const member=knownMember||guild.members.cache?.get(userId)||await guild.members.fetch(userId).catch(()=>null);
    let status='Timeout unavailable: member missing, Administrator, bot or insufficient role hierarchy.';
    if(member?.moderatable&&!member.user.bot){
      try{
        if(!member.communicationDisabledUntilTimestamp||member.communicationDisabledUntilTimestamp<now+TIMEOUT_MS-120000)
          await member.timeout(TIMEOUT_MS,'Delta Raid Guard: '+reason);
        status='24-hour timeout active (or a longer existing timeout retained).';
      }catch(error){status='24-hour timeout failed; Ownership must intervene.';logger.warn('Crew timeout failed: '+error.message);}
    }
    containment.set(userId,{time:now,status});
    return status;
  }
  async function contain(guild,userId,reason,knownMember,evidence){
    if(!userId)return;
    if([guild.ownerId,...FOUNDERS].includes(userId)){
      await notify(guild,userId+':protected-raid','Delta Crew — privileged raid activity',reason,{actorId:userId,actor:knownMember?.user?.tag||guild.members.cache?.get(userId)?.user?.tag||userId,evidence,status:'Protected leadership account — Raid Guard did not issue a timeout or ban. Review manually.'});return;
    }
    if(userId===client.user?.id)return;
    const now=Date.now(),prev=containment.get(userId);
    if(prev&&now-prev.time<10000&&prev.status.includes('pending'))return;
    const status=await applyTimeout(guild,userId,reason,knownMember);
    for(const [k,t] of reviews)if(now-t>600000)reviews.delete(k);
    if(reviews.has(userId))return;reviews.set(userId,now);
    const member=knownMember||guild.members.cache?.get(userId);
    const actor=member?.user?.tag||member?.user?.username||userId;
    await requestReview({id:'r'+userId+'-'+now,guild,actorId:userId,actor,reason:reason+'\nContainment: '+status,evidence});
  }

  async function auditRisk(entry,guild){
    const actor=entry.executorId||entry.executor?.id,kind=entry.action;
    if(!actor||actor===client.user?.id)return;
    const target=entry.targetId||entry.target?.id||'unknown';
    const changes=entry.changes||[];
    const elevated=changes.some(ch=>['permissions','allow'].includes(ch.key)&&(bits(ch.new)&~bits(ch.old)&RISK)!==0n)||
      changes.some(ch=>ch.key==='$add'&&Array.isArray(ch.new)&&ch.new.some(r=>(bits(guild.roles.cache.get(r.id)?.permissions?.bitfield)&RISK)!==0n));
    if(elevated&&(!FOUNDERS.includes(actor)||changes.some(ch=>['permissions','allow'].includes(ch.key)&&(bits(ch.new)&~bits(ch.old)&(1n<<3n))!==0n)))await notify(guild,actor+':privilege','Delta Crew — privilege escalation','Actor: '+actor+' | Target: '+target+' | Privileged permission granted. No automatic role changes.',{actorId:actor,actor:entry.executor?.tag||actor});
    if([28,142].includes(kind)||(kind===141&&!FOUNDERS.includes(actor)))await notify(guild,actor+':'+kind,'Delta Crew — security configuration changed','Actor: '+actor+' | Action: '+kind+' | Target: '+target,{actorId:actor,actor:entry.executor?.tag||actor});
    if(kind===1&&changes.some(ch=>['verification_level','explicit_content_filter','mfa_level'].includes(ch.key)&&Number(ch.new)<Number(ch.old)))await notify(guild,actor+':security-level','Delta Crew — security level lowered','Actor: '+actor+' | Check guild security settings.',{actorId:actor,actor:entry.executor?.tag||actor});
    if(![12,32,20,21,22,28,142].includes(kind))return;
    const now=Date.now(),list=audits.get(actor)||[];
    const active=list.filter(x=>now-x.time<60000);active.push({time:now,kind});audits.set(actor,active.slice(-20));
    const destructive=active.filter(x=>[12,32,142].includes(x.kind)).length;
    if(active.length===4||(destructive===2&&[12,32,142].includes(kind))){
      await notify(guild,actor+':destructive','Delta Crew — destructive activity surge','Actor: '+actor+' | '+active.length+' destructive/moderation actions in 60 seconds.',{actorId:actor,actor:entry.executor?.tag||actor});
      // Moderators may legitimately ban several raiders. Only destructive infrastructure changes request review.
      if(destructive>=2&&!FOUNDERS.includes(actor)&&actor!==guild.ownerId){
        await requestReview({id:'a'+entry.id,guild,actorId:actor,actor:entry.executor?.tag||actor,reason:'Repeated destructive administrative actions'});
      }
    }
  }

  async function onJoin(member){
    if(member.guild.id!==guildId||member.user.bot)return;
    const now=Date.now();while(joins.length&&now-joins[0]>=60000)joins.shift();joins.push(now);
    if(joins.length>=5){if(now>=raidUntil)await notify(member.guild,'join-surge','Delta Crew — join surge',joins.length+' joins in 60 seconds. Enhanced monitoring; joins alone do not trigger punishment.');raidUntil=now+600000;}
  }

  async function onNative(execution){
    if(execution.guild?.id!==guildId||execution.action?.type!==1||(![3,5].includes(execution.ruleTriggerType)&&!nativeMassRules.has(execution.ruleId)))return;
    const now=Date.now(),id=execution.userId;
    const samples=(nativeHits.get(id)||[]).filter(t=>now-t<60000);samples.push(now);nativeHits.set(id,samples.slice(-10));
    if(execution.ruleTriggerType===5||nativeMassRules.has(execution.ruleId)||MASS_PING.test(execution.content||'')||flood(execution.content||'')||samples.length>=2)
      await contain(execution.guild,id,'Discord AutoMod blocked high-confidence or repeated raid messages',undefined,execution.content);
  }

  async function nativeDayTimeout(rule){
    const previous=rule.actions.find(action=>action.type===3);
    const block=rule.actions.some(action=>action.type===1);
    if(block&&previous?.metadata?.durationSeconds>=86400)return;
    const actions=rule.actions.filter(action=>action.type!==3).map(action=>{
      if(action.type===2)return {type:2,metadata:{channel:action.metadata.channelId}};
      if(action.type===1)return {type:1,...(action.metadata?.customMessage?{metadata:{customMessage:action.metadata.customMessage}}:{})};
      return {type:action.type};
    });
    if(!block)actions.push({type:1});
    actions.push({type:3,metadata:{durationSeconds:Math.max(86400,previous?.metadata?.durationSeconds||0)}});
    if(actions.length>3){logger.warn('Crew native timeout has no action slot; runtime fallback remains active');return;}
    try{await rule.edit({actions,reason:'Delta Raid Guard: pre-send mention block and 24-hour timeout'});logger.warn('Crew native mention timeout is configured for at least 24 hours');}
    catch(error){logger.warn('Crew native mention timeout configuration failed: '+error.message);}
  }
  async function installNative(guild){
    if(guild?.id!==guildId)return;
    try{
      const rules=await guild.autoModerationRules.fetch();
      for(const [type,name,metadata] of [[3,'Spam',{}],[5,'Mention spam',{mentionTotalLimit:5,mentionRaidProtectionEnabled:true}],[1,'Mass pings',{regexPatterns:['(?i)@(?:everyone|here)\\b','<@&[0-9]+>']}] ]){
        let rule=rules.find(r=>type===1?r.name==='Delta Crew Raid Guard — Mass pings':r.triggerType===type);
        if(!rule){
          try{rule=await guild.autoModerationRules.create({name:'Delta Crew Raid Guard — '+name,eventType:1,triggerType:type,triggerMetadata:metadata,actions:[{type:1}],enabled:true,reason:'Delta Crew raid protection'});}
          catch(error){logger.warn('Crew native AutoMod creation unavailable: '+error.message);continue;}
        }
        if(!rule.enabled){try{rule=await rule.edit({enabled:true,reason:'Enable Delta raid protection'});}catch(error){logger.warn('Unable to enable native rule: '+error.message);continue;}}
        if(type===1)nativeMassRules.add(rule.id);
        if(type===5)await nativeDayTimeout(rule);
      }
    }catch(error){logger.warn('Crew native AutoMod unavailable: '+error.message);}
  }

  function forgetReview(review){
    cases.delete(review.id);
    for(const message of review.messages)dmCases.delete(message.id);
  }
  async function decide(review,user,action,respond=async()=>{}){
    const id=review.id;
    await serialize(review,async()=>{
      if(review.resolved){await respond('This review has already been decided.');return;}
      const voter=user.tag||user.username||user.id;
      const identity=voter+' ('+user.id+')';
      if(action==='yes'){
        if(!review.actorId||[review.guild.ownerId,client.user?.id,...FOUNDERS].includes(review.actorId)){
          await respond('Creator is unknown or protected; manual review required.');return;
        }
        const first=!review.approvals.has(user.id);
        review.approvals.set(user.id,identity);
        const count=review.approvals.size;
        if(first)await record(review.guild,'Raid approval recorded','Case '+id+' | Creator '+review.actorId+' | Reason: '+review.reason+' | Approved by '+identity+' | '+count+'/2');
        if(!FOUNDERS.every(uid=>review.approvals.has(uid))){
          review.status='Approved ('+count+'/2). Waiting for the other founder. No ban has been issued.';
          await sync(review);await respond('Your vote is recorded ('+count+'/2).');return;
        }
        try{
          await review.guild.members.ban(review.actorId,{deleteMessageSeconds:PURGE_SECONDS,reason:'Delta Crew: raid review — unanimously approved by both founders'});
        }catch(error){
          review.failed=true;review.status='Approved (2/2), but the ban failed. Check permissions and retry.';
          await sync(review);await record(review.guild,'Raid ban failed','Case '+id+' | Creator '+review.actorId+' | '+error.message);
          await respond(review.status);return;
        }
        review.status="<:CheckMark:1558321790827372544> **User officially banned.** Approved (2/2); seven-day message purge requested.";
      }else{
        review.declined=true;review.status="<:XMark:1558321808589987890> **Request ignored.** Ban declined; protective timeout remains.";
      }
      review.resolved=true;clearTimeout(review.timer);
      await sync(review);
      await record(review.guild,'Raid review decision','Case '+id+' | Creator '+(review.actorId||'unknown')+' | Reason: '+review.reason+' | Approvals: '+([...review.approvals.values()].join(', ')||'None')+' | Final reviewer: '+identity+' | '+review.status);
      await respond(review.status);
      forgetReview(review);
    });
  }

  async function onButton(interaction){
    if(!interaction.isButton()||!interaction.customId.startsWith(PREFIX))return false;
    const [,serverId,id,action]=interaction.customId.split(':');
    if(serverId!==guildId)return false;
    if(!FOUNDERS.includes(interaction.user.id)||interaction.inGuild()){
      await interaction.reply({content:'Only Cookie and GRAH can decide this private review.'});return true;
    }
    const review=cases.get(id);
    if(!review||!['yes','no'].includes(action)){
      await interaction.reply({content:'This review has expired or is no longer available.'});return true;
    }
    await interaction.deferUpdate();
    await decide(review,interaction.user,action,content=>interaction.followUp({content}));
    return true;
  }
  async function onReaction(reaction,user){
    if(!FOUNDERS.includes(user?.id)||user.bot)return false;
    const target=dmCases.get(reaction.message?.id);
    if(!target||target.uid!==user.id||reaction.message?.guildId||reaction.message?.guild)return false;
    const key=reaction.emoji?.id||reaction.emoji?.name;
    const action=key==='1558321790827372544'||key==='✅'?'yes':key==='1558321808589987890'||key==='❌'?'no':null;
    if(!action)return false;
    await decide(target.review,user,action);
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
  const deleteQueues=new Map();
  async function queueDelete(message){
    const channel=message.channel;
    if(!channel||!message.id){try{await message.delete();}catch(error){if(error.code!==10008)logger.warn('Raid deletion failed: '+error.message);}return;}
    const key=channel.id;
    let queue=deleteQueues.get(key);
    if(!queue){
      queue={pending:new Map([[message.id,message]]),task:null};
      deleteQueues.set(key,queue);
      queue.task=(async()=>{
        try{
          while(queue.pending.size){
            await new Promise(resolve=>setTimeout(resolve,100));
            let batch=[...queue.pending.values()].slice(0,100);
            for(const m of batch)queue.pending.delete(m.id);
            const fresh=batch.filter(m=>m.createdTimestamp>Date.now()-14*86400000);
            if(fresh.length>=2&&typeof channel.bulkDelete==='function'){
              try{
                await channel.bulkDelete(fresh.map(m=>m.id),false);
                const ids=new Set(fresh.map(m=>m.id));batch=batch.filter(m=>!ids.has(m.id));
              }catch(error){
                if(error.status===429){
                  await new Promise(resolve=>setTimeout(resolve,2000));
                  try{await channel.bulkDelete(fresh.map(m=>m.id),false);}catch(retry){logger.warn('Raid bulk delete retry failed: '+retry.message);}
                  const ids=new Set(fresh.map(m=>m.id));batch=batch.filter(m=>!ids.has(m.id));
                }else logger.warn('Raid bulk delete failed; using individual deletes: '+error.message);
              }
            }
            for(const m of batch){try{await m.delete();}catch(error){if(error.code!==10008)logger.warn('Raid message delete failed: '+error.message);}}
          }
        }finally{deleteQueues.delete(key);}
      })();
    }
    queue.pending.set(message.id,message);
    return queue.task;
  }
  async function onMessage(message){
    if(message.guildId!==guildId||message.author?.id===client.user?.id)return false;
    if(message.webhookId&&!message.interactionMetadata&&!message.interaction){
      await queueDelete(message);
      return true;
    }
    if(message.webhookId||!message.author?.id||(message.author.bot&&!flood(message.content||'')))return false;
    const now=Date.now(),id=message.author.id,text=normalize(message.content||'');
    if(now-lastPrune>60000){
      lastPrune=now;
      for(const [k,v] of recent)if(!v.length||now-v[v.length-1].time>=60000)recent.delete(k);
      for(const [k,v] of campaigns)if(!v.length||now-v[v.length-1].time>=20000)campaigns.delete(k);
      for(const [k,v] of nativeHits)if(!v.length||now-v[v.length-1]>=60000)nativeHits.delete(k);
      for(const [k,v] of audits)if(!v.length||now-v[v.length-1].time>=60000)audits.delete(k);
      for(const [k,v] of quarantine)if(v<=now)quarantine.delete(k);
      for(const [k,v] of containment)if(now-v.time>=120000)containment.delete(k);
      for(const [k,v] of directMentions)if(!v.length||now-v[v.length-1].time>=15000)directMentions.delete(k);
    }
    const prior=(recent.get(id)||[]).filter(row=>now-row.time<60000);
    const ping=Boolean(message.mentions?.everyone||message.mentions?.roles?.size||MASS_PING.test(text));
    const fingerprint=text||[...(message.attachments?.values()||[])].map(a=>a.name).join('|');
    const row={time:now,ping,fingerprint};prior.push(row);recent.set(id,prior.slice(-30));
    const count=prior.filter(x=>now-x.time<5000).length, dupes=prior.filter(x=>fingerprint&&x.fingerprint===fingerprint).length;
    const trusted=message.member?.permissions?.has('ManageGuild')||message.member?.permissions?.has('MentionEveryone');
    let reason=flood(message.content||'');
    if((quarantine.get(id)||0)>now)reason=reason||'Continued messaging after raid detection';
    if(message.mentions?.users?.size&&!message.author.bot){const hits=(directMentions.get(id)||[]).filter(row=>now-row.time<15000);hits.push({time:now,ids:[...message.mentions.users.keys()]});directMentions.set(id,hits.slice(-30));if(!trusted&&hits.length>=3&&new Set(hits.flatMap(x=>x.ids)).size>=4)reason=reason||'Rapid rotating user mentions';}
    if(!reason&&text.length>=100&&!message.author.bot){
      const campaign=(campaigns.get(text)||[]).filter(x=>now-x.time<20000);campaign.push({time:now,id});campaigns.set(text,campaign.slice(-20));
      if(new Set(campaign.map(x=>x.id)).size>=3)reason='Coordinated long-message flood';
    }
    if(!reason&&ping&&(!trusted||prior.slice(0,-1).some(x=>x.ping)))reason='Unauthorized/repeated role or mass ping in 60 seconds';
    if(!reason&&((dupes>=3&&fingerprint.length>=20)||count>=8||prior.length>=20))reason='Rapid or repeated message spam';
    if(!reason&&(message.mentions?.users?.size||0)+(message.mentions?.roles?.size||0)>5)reason='Excessive mentions';
    if(!reason&&!trusted&&(text.match(/https?:\/\/|www\./gi)||[]).length>=5)reason='Link flooding';
    if(!reason&&now<raidUntil&&dupes>=2&&fingerprint.length>=40&&message.member?.joinedTimestamp&&now-message.member.joinedTimestamp<900000)reason='Repeated flood during join surge';
    if(!reason)return false;
    await Promise.allSettled([contain(message.guild,id,reason,message.member,message.content),queueDelete(message)]);
    return true;
  }
  return {onAudit,onUpdate,onMessage,onButton,onReaction,onJoin,onNative,installNative,flood};
}

module.exports={createWebhookGuard};
