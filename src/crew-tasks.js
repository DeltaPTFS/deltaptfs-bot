const {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags,
} = require('discord.js');
const { Pool } = require('pg');
const ACTIVE = ['assigned', 'in_progress', 'returned'];
const ALLOWED = { parse: [] };
const ID = /^DAL-([1-9]\d{0,14})$/i;
const taskId = (input) => ID.exec(input.trim())?.[1] ?? null;
const fmt = (t) => 'DAL-' + t.id;
const roleIds = (v) => (v || '').split(',').map(s => s.trim()).filter(s => /^\d{17,20}$/.test(s));
const deadline = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(s)) return null;
  const d = new Date(s);
  return Number.isFinite(d.valueOf()) && d > new Date() ? d : null;
};
const string = (s, name, description, required = true, max = 100) => s.addStringOption(o => o.setName(name).setDescription(description).setRequired(required).setMaxLength(max));
const member = (s) => s.addUserOption(o => o.setName('member').setDescription('Crew member').setRequired(true));
const id = (s) => string(s, 'id', 'Task ID, e.g. DAL-1');
const due = (s, required = true) => string(s, 'deadline', 'ISO date with offset, e.g. 2026-12-06T20:00-05:00', required);
const urgency = (s, required = true) => s.addStringOption(o => o.setName('urgency').setDescription('Task priority').setRequired(required).addChoices(...['low','normal','high','critical'].map(v=>({name:v,value:v}))));
const command = new SlashCommandBuilder().setName('task').setDescription('Delta crew operations assignments')
  .addSubcommand(s => urgency(due(string(string(member(s.setName('assign').setDescription('Assign a new task')), 'title','Assignment title',true,120), 'information','Task instructions',true,1500))))
  .addSubcommand(s => urgency(due(string(string(s.setName('assign-role').setDescription('Assign each member of a crew department').addRoleOption(o=>o.setName('role').setDescription('Crew department role').setRequired(true)), 'title','Assignment title',true,120), 'information','Task instructions',true,1500))))
  .addSubcommand(s => urgency(due(string(string(id(s.setName('edit').setDescription('Edit an active task')), 'title','New title',false,120), 'information','New instructions',false,1500),false),false))
  .addSubcommand(s => due(id(s.setName('extend').setDescription('Extend an active task deadline'))))
  .addSubcommand(s => member(id(s.setName('reassign').setDescription('Transfer an active assignment'))))
  .addSubcommand(s => string(id(s.setName('cancel').setDescription('Cancel an assignment')), 'reason','Cancellation reason',true,500))
  .addSubcommand(s => id(s.setName('complete').setDescription('Submit your completion report')))
  .addSubcommand(s => id(s.setName('remind').setDescription('Send a manual task reminder')))
  .addSubcommand(s => s.setName('list').setDescription('View your outstanding tasks'))
  .addSubcommand(s => s.setName('panel').setDescription('Leadership view of outstanding tasks'))
  .addSubcommand(s => s.setName('history').setDescription('View your recent tasks'))
  .addSubcommand(s => id(s.setName('view').setDescription('View assignment details')))
  .addSubcommand(s => string(id(s.setName('review').setDescription('Review a submitted report')).addStringOption(o=>o.setName('decision').setDescription('Review decision').setRequired(true).addChoices({name:'Approve',value:'approved'},{name:'Return for corrections',value:'returned'})), 'reason','Review feedback',true,500));
function createTaskSystem(client, databaseUrl, env = process.env) {
  const guildId = env.DELTA_CREW_GUILD_ID;
  const leaders = roleIds(env.TASK_LEADERSHIP_ROLE_IDS);
  const logId = env.TASK_LOG_CHANNEL_ID;
  const reviewId = env.TASK_REVIEW_CHANNEL_ID || logId;
  const contacts = roleIds(env.TASK_CONTACT_USER_IDS || '874702650845843466,1263248306264608871');
  const contactText = 'If you cannot complete this assignment or have questions, contact ' + contacts.map(id=>'<@'+id+'>').join(' or ') + '.';
  const reminderHour = Number(env.TASK_REMINDER_HOUR_ET ?? 12);
  const enabled = Boolean(guildId && leaders.length && databaseUrl && Number.isInteger(reminderHour) && reminderHour >= 0 && reminderHour <= 23);
  const pool = enabled ? new Pool({connectionString: databaseUrl, ssl: env.NODE_ENV === 'production' ? {rejectUnauthorized:false} : undefined}) : null;
  let ready = false, ticking = false;
  const query = async (sql, params = []) => (await pool.query(sql, params)).rows;
  const one = async (sql, params) => (await query(sql,params))[0] || null;
  const guild = async () => client.guilds.fetch(guildId);
  const fetchMember = async (userId) => (await guild()).members.fetch({user:userId,force:true}).catch(()=>null);
  const isLeader = (m) => Boolean(m && leaders.some(r=>m.roles.cache.has(r)));
  const privateReply = (i, content) => i.editReply(typeof content === 'string' ? {content,allowedMentions:ALLOWED} : {...content,allowedMentions:ALLOWED});
  const get = (n) => one('SELECT * FROM crew_tasks WHERE guild_id=$1 AND id=$2',[guildId,n]);
  const audit = (actor,action,detail='') => JSON.stringify([{actor,action,detail,at:new Date().toISOString()}]);
  const state = (t) => ACTIVE.includes(t.status) && new Date(t.deadline) < new Date() ? 'overdue' : t.status.replaceAll('_',' ');
  const card = (t, heading = 'TASK ASSIGNMENT') => {
    const embed = new EmbedBuilder().setColor(t.urgency==='critical'||t.urgency==='high'?0xC8102E:0x003366)
      .setTitle(heading).setDescription('Hello <@'+t.assignee_id+'>, please review your Delta Crew Operations assignment.')
      .addFields({name:'Task ID',value:fmt(t),inline:true},{name:'Status',value:state(t),inline:true},
        {name:'Assignment',value:t.title},{name:'Information',value:t.information.slice(0,1024)},
        {name:'Deadline',value:'<t:'+Math.floor(new Date(t.deadline)/1000)+':F>',inline:true},
        {name:'Urgency',value:t.urgency.toUpperCase(),inline:true},{name:'Assigned by',value:'<@'+t.assigner_id+'>',inline:true})
      .setFooter({text:'Delta Crew | Crew Operations • Roblox roleplay'});
    embed.addFields({name:'Questions or availability',value:contactText});
    if(t.department) embed.addFields({name:'Department',value:t.department});
    if(t.loa_requested_at) embed.addFields({name:'LOA status',value:'Requested — awaiting leadership review'});
    if(t.information.length>1024) embed.addFields({name:'Information (continued)',value:t.information.slice(1024)});
    if(t.report) embed.addFields({name:'Latest report',value:String(t.report.summary).slice(0,1000)},{name:'Evidence / issues',value:([t.report.evidence,t.report.issues].filter(Boolean).join('\n')||'None').slice(0,1000)});
    if(t.feedback) embed.addFields({name:'Latest feedback',value:t.feedback.slice(0,500)});
    return embed;
  };
  const buttons = (t) => ACTIVE.includes(t.status) ? [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('crew-task:submit:'+t.id).setLabel('Task Complete').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('crew-task:loa:'+t.id).setLabel('LOA Status').setEmoji('🕒').setStyle(ButtonStyle.Secondary).setDisabled(Boolean(t.loa_requested_at))
  )] : [];
  async function post(id, payload) {
    if(!id) return false;
    try {
      const channel = await client.channels.fetch(id);
      if(channel?.guildId!==guildId || !channel.isTextBased() || !channel.isSendable()) return false;
      // Never expose staff logs to a channel visible to @everyone.
      if(channel.permissionsFor(channel.guild.roles.everyone)?.has('ViewChannel')) return false;
      await channel.send({...payload,allowedMentions:ALLOWED}); return true;
    } catch(e){console.warn('Crew task channel delivery failed:',e.message);return false;}
  }
  async function log(t, action, actor, detail='', target=logId){
    return post(target,{content:('**'+fmt(t)+' | '+action+'**\nMember: <@'+t.assignee_id+'> · Actor: <@'+actor+'>\n'+detail).slice(0,1900)});
  }
  async function dm(t, heading, extra='') {
    try {
      const m=await fetchMember(t.assignee_id);
      if(!m) return false;
      await m.send({content:extra||undefined,embeds:[card(t,heading)],components:buttons(t),allowedMentions:ALLOWED});
      return true;
    } catch(e){console.warn('Crew task DM failed:',e.message);return false;}
  }
  function modal(n, action) {
    const fields = action==='submit' ? [
      ['summary','What did you complete?',1000,true],['evidence','Evidence link or personnel involved',500,false],['issues','Issues / additional notes',500,false]
    ] : [['detail',action==='question'?'Your question':action==='loa'?'Availability / LOA reason':'Requested deadline and reason',500,true]];
    return new ModalBuilder().setCustomId('crew-task:form-'+action+':'+n)
      .setTitle(action==='submit'?'Submit Task Completion':action==='question'?'Ask a Question':action==='loa'?'Request LOA Status':'Request Deadline Extension')
      .addComponents(...fields.map(([key,label,max,required])=>new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(key).setLabel(label).setStyle(TextInputStyle.Paragraph).setMaxLength(max).setRequired(required))));
  }
  async function start() {
    if(!enabled){console.warn('Crew tasks disabled: configure crew guild, leadership roles, database and reminder hour.');return;}
    await query(`CREATE TABLE IF NOT EXISTS crew_tasks (
      id BIGSERIAL PRIMARY KEY, guild_id TEXT NOT NULL, assignee_id TEXT NOT NULL, assigner_id TEXT NOT NULL,
      title VARCHAR(120) NOT NULL, information TEXT NOT NULL, deadline TIMESTAMPTZ NOT NULL,
      urgency TEXT NOT NULL CHECK(urgency IN ('low','normal','high','critical')),
      status TEXT NOT NULL DEFAULT 'assigned' CHECK(status IN ('assigned','in_progress','submitted','approved','returned','cancelled')),
      report JSONB, feedback TEXT, audit JSONB NOT NULL DEFAULT '[]'::jsonb,
      last_reminder_day DATE, overdue_notified BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    ); ALTER TABLE crew_tasks ADD COLUMN IF NOT EXISTS department TEXT;
    ALTER TABLE crew_tasks ADD COLUMN IF NOT EXISTS loa_requested_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS crew_tasks_guild_member ON crew_tasks(guild_id,assignee_id,status);`);
    // Register only this command; do not replace other guild commands.
    const g=await guild(); await g.commands.create(command.toJSON()); ready=true;
    await tick().catch(e=>console.error('Crew reminder cycle:',e));
    setInterval(()=>tick().catch(e=>console.error('Crew reminder cycle:',e)),60000).unref();
  }
  async function tick(){
    if(!ready || ticking) return;
    ticking=true;
    try {
      const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
      const day=parts.year+'-'+parts.month+'-'+parts.day;
      if(Number(parts.hour)>=reminderHour){
        const candidates=await query("SELECT id FROM crew_tasks WHERE guild_id=$1 AND status=ANY($2::text[]) AND (last_reminder_day IS NULL OR last_reminder_day<$3::date) AND created_at < NOW()-interval '12 hours' ORDER BY id LIMIT 50",[guildId,ACTIVE,day]);
        for(const row of candidates){
          const t=await one('UPDATE crew_tasks SET last_reminder_day=$3::date WHERE guild_id=$1 AND id=$2 AND status=ANY($4::text[]) AND (last_reminder_day IS NULL OR last_reminder_day<$3::date) RETURNING *',[guildId,row.id,day,ACTIVE]);
          if(t && !await dm(t,'DAILY TASK REMINDER')) await log(t,'Reminder DM failed',client.user.id,'Member may have DMs disabled.');
        }
      }
      const overdue=await query('SELECT id FROM crew_tasks WHERE guild_id=$1 AND status=ANY($2::text[]) AND deadline<NOW() AND NOT overdue_notified ORDER BY id LIMIT 50',[guildId,ACTIVE]);
      for(const row of overdue){
        const t=await one('UPDATE crew_tasks SET overdue_notified=true WHERE guild_id=$1 AND id=$2 AND status=ANY($3::text[]) AND deadline<NOW() AND NOT overdue_notified RETURNING *',[guildId,row.id,ACTIVE]);
        if(t && !await log(t,'OVERDUE',client.user.id,t.title,env.TASK_OVERDUE_CHANNEL_ID||logId)) console.warn('Crew overdue alert could not be delivered:',fmt(t));
      }
    } finally {ticking=false;}
  }
  async function handle(i) {
    const slash=i.isChatInputCommand() && i.commandName==='task';
    const component=(i.isButton()||i.isModalSubmit())&&i.customId.startsWith('crew-task:');
    if(!slash&&!component)return false;
    try {
      if(!ready || (slash && i.guildId!==guildId) || (component && i.guildId && i.guildId!==guildId)){
        await i.reply({content:'Crew tasks are not available here.',...(i.inGuild()?{flags:MessageFlags.Ephemeral}:{})});return true;
      }
      const action=slash?i.options.getSubcommand():i.customId.split(':')[1];
      const n=slash?taskId(i.options.getString('id')||''):i.customId.split(':')[2];
      if(component && !/^\d{1,15}$/.test(n||'')){await i.reply({content:'Invalid task ID.',...(i.inGuild()?{flags:MessageFlags.Ephemeral}:{})});return true;}
      // A modal must be the initial interaction response. No data is disclosed here;
      // the submitting user is checked against live guild membership and task ownership on submission.
      if((i.isButton()&&['submit','question','extension','loa'].includes(action)) || (slash&&action==='complete'&&n)){
        await i.showModal(modal(n,action==='complete'?'submit':action));return true;
      }
      await i.deferReply(i.inGuild()?{flags:MessageFlags.Ephemeral}:{});
      const m=await fetchMember(i.user.id), leadership=isLeader(m);
      if(!m){await privateReply(i,'You must be a current Crew Server member.');return true;}
      const leaderActions=['assign','assign-role','edit','extend','reassign','cancel','review','remind','panel'];
      if(leaderActions.includes(action)&&!leadership){await privateReply(i,'Only authorized Delta Crew Leadership may do that.');return true;}
      if(['list','history','panel'].includes(action)){
        const all=action==='panel';
        const rows=await query('SELECT * FROM crew_tasks WHERE guild_id=$1 AND ($2::boolean OR assignee_id=$3) AND ($4::boolean OR status=ANY($5::text[])) ORDER BY deadline,id LIMIT 15',[guildId,all,i.user.id,action==='history', [...ACTIVE,'submitted']]);
        await privateReply(i,rows.length?rows.map(t=>fmt(t)+' · '+t.title+' · '+state(t)+(all?' · <@'+t.assignee_id+'>':'')).join('\n').slice(0,1900):'No matching assignments.');return true;
      }
      if(action==='assign-role'){
        const role=i.options.getRole('role',true), d=deadline(i.options.getString('deadline',true));
        if(!d||role.id===guildId||role.managed){await privateReply(i,'Choose a crew department role (not @everyone or a managed role) and a future ISO deadline.');return true;}
        const members=(await (await guild()).members.fetch()).filter(m=>!m.user.bot&&m.roles.cache.has(role.id));
        if(!members.size||members.size>50){await privateReply(i,'Select a department with 1–50 human members.');return true;}
        const rows=await query('INSERT INTO crew_tasks(guild_id,assignee_id,assigner_id,title,information,deadline,urgency,audit,department) SELECT $1,u,$2,$3,$4,$5,$6,$7::jsonb,$8 FROM unnest($9::text[]) AS u RETURNING *',[guildId,i.user.id,i.options.getString('title',true),i.options.getString('information',true),d,i.options.getString('urgency',true),audit(i.user.id,'assigned-role',role.id),role.name,[...members.keys()]]);
        let delivered=0;
        for(const t of rows){if(await dm(t,'NEW TASK ASSIGNMENT')) delivered++;}
        await log(rows[0],'Department assignment',i.user.id,role.name+' | '+rows.length+' individual tasks | '+delivered+' DMs delivered');
        await privateReply(i,rows.length+' individual assignments created for '+role.name+'. '+delivered+' DMs delivered; '+(rows.length-delivered)+' failed. IDs: '+rows.map(fmt).join(', '));return true;
      }
      if(action==='assign'){
        const u=i.options.getUser('member',true), d=deadline(i.options.getString('deadline',true));
        if(!d||u.bot||!await fetchMember(u.id)){await privateReply(i,'Choose a current human crew member and a future ISO deadline with timezone offset.');return true;}
        const t=await one('INSERT INTO crew_tasks(guild_id,assignee_id,assigner_id,title,information,deadline,urgency,audit) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb) RETURNING *',[guildId,u.id,i.user.id,i.options.getString('title',true),i.options.getString('information',true),d,i.options.getString('urgency',true),audit(i.user.id,'assigned')]);
        const delivered=await dm(t,'NEW TASK ASSIGNMENT');await log(t,'Assigned',i.user.id,delivered?'DM delivered.':'DM failed; member can use /task list and /task view.');
        await privateReply(i,fmt(t)+' created. '+(delivered?'DM delivered.':'DM failed; assignment saved.'));return true;
      }
      if(!n){await privateReply(i,'Enter a valid task ID, e.g. DAL-1.');return true;}
      let t=await get(n);
      if(!t || (t.assignee_id!==i.user.id && !leadership)){await privateReply(i,'Task not found or not accessible.');return true;}
      if(action==='view'){await privateReply(i,{embeds:[card(t)],components:t.assignee_id===i.user.id?buttons(t):[]});return true;}
      if(component && t.assignee_id!==i.user.id){await privateReply(i,'Only the assigned crew member may use these controls.');return true;}
      let updated=null, notice='', detail='', target=logId;
      if(action==='ack'){
        updated=await one("UPDATE crew_tasks SET status='in_progress',updated_at=NOW(),audit=audit||$4::jsonb WHERE guild_id=$1 AND id=$2 AND assignee_id=$3 AND status='assigned' RETURNING *",[guildId,n,i.user.id,audit(i.user.id,'acknowledged')]);notice='Task acknowledged';
      } else if(action==='form-submit'){
        const report={summary:i.fields.getTextInputValue('summary'),evidence:i.fields.getTextInputValue('evidence'),issues:i.fields.getTextInputValue('issues')};
        if(!report.summary.trim()){await privateReply(i,'Completion summary cannot be blank.');return true;}
        updated=await one("UPDATE crew_tasks SET status='submitted',report=$4::jsonb,updated_at=NOW(),audit=audit||$5::jsonb WHERE guild_id=$1 AND id=$2 AND assignee_id=$3 AND status=ANY($6::text[]) RETURNING *",[guildId,n,i.user.id,JSON.stringify(report),audit(i.user.id,'submitted',report),ACTIVE]);notice='Submitted for review';target=reviewId;
      } else if(action==='form-loa'){
        detail=i.fields.getTextInputValue('detail').trim();if(!detail){await privateReply(i,'Please provide your LOA reason.');return true;}
        updated=await one('UPDATE crew_tasks SET loa_requested_at=NOW(),audit=audit||$4::jsonb,updated_at=NOW() WHERE guild_id=$1 AND id=$2 AND assignee_id=$3 AND status=ANY($5::text[]) AND loa_requested_at IS NULL RETURNING *',[guildId,n,i.user.id,audit(i.user.id,'loa-requested',detail),ACTIVE]);notice='LOA requested — awaiting leadership review';target=reviewId;
      } else if(['form-question','form-extension'].includes(action)){
        detail=i.fields.getTextInputValue('detail').trim();if(!detail){await privateReply(i,'Please provide details.');return true;}
        updated=await one('UPDATE crew_tasks SET audit=audit||$4::jsonb,updated_at=NOW() WHERE guild_id=$1 AND id=$2 AND assignee_id=$3 AND status=ANY($5::text[]) RETURNING *',[guildId,n,i.user.id,audit(i.user.id,action,detail),ACTIVE]);notice=action==='form-question'?'Question recorded':'Extension request recorded';target=reviewId;
      } else if(action==='review'){
        const decision=i.options.getString('decision',true);detail=i.options.getString('reason',true);
        if(t.assignee_id===i.user.id){await privateReply(i,'You cannot review your own task.');return true;}
        updated=await one("UPDATE crew_tasks SET status=$3,feedback=$4,updated_at=NOW(),audit=audit||$5::jsonb WHERE guild_id=$1 AND id=$2 AND status='submitted' AND assignee_id<>$6 RETURNING *",[guildId,n,decision,detail,audit(i.user.id,decision,detail),i.user.id]);notice=decision==='approved'?'Task approved':'Returned for corrections';
      } else if(action==='cancel'){
        detail=i.options.getString('reason',true);
        updated=await one("UPDATE crew_tasks SET status='cancelled',feedback=$3,updated_at=NOW(),audit=audit||$4::jsonb WHERE guild_id=$1 AND id=$2 AND status=ANY($5::text[]) RETURNING *",[guildId,n,detail,audit(i.user.id,'cancelled',detail),[...ACTIVE,'submitted']]);notice='Task cancelled';
      } else if(action==='edit'||action==='extend'){
        const raw=i.options.getString('deadline'),d=raw?deadline(raw):null;
        const title=action==='edit'?i.options.getString('title'):null, info=action==='edit'?i.options.getString('information'):null, priority=action==='edit'?i.options.getString('urgency'):null;
        if((raw&&!d)||(!d&&!title&&!info&&!priority)){await privateReply(i,'Provide at least one valid change and a future timezone-aware deadline if changing it.');return true;}
        if(action==='extend'&&d<=new Date(t.deadline)){await privateReply(i,'New deadline must be later than the current deadline.');return true;}
        updated=await one('UPDATE crew_tasks SET title=COALESCE($3,title),information=COALESCE($4,information),deadline=COALESCE($5,deadline),urgency=COALESCE($6,urgency),overdue_notified=CASE WHEN $5::timestamptz IS NOT NULL THEN false ELSE overdue_notified END,updated_at=NOW(),audit=audit||$7::jsonb WHERE guild_id=$1 AND id=$2 AND status=ANY($8::text[]) AND ($9::boolean=false OR $5::timestamptz>deadline) RETURNING *',[guildId,n,title,info,d,priority,audit(i.user.id,action,{title,info,deadline:d,priority}),ACTIVE,action==='extend']);notice='Task updated';
      } else if(action==='reassign'){
        const u=i.options.getUser('member',true);
        if(u.bot||u.id===t.assignee_id||!await fetchMember(u.id)){await privateReply(i,'Select a different current human crew member.');return true;}
        updated=await one("UPDATE crew_tasks SET assignee_id=$3,status='assigned',report=NULL,feedback=NULL,loa_requested_at=NULL,last_reminder_day=NULL,overdue_notified=false,updated_at=NOW(),audit=audit||$4::jsonb WHERE guild_id=$1 AND id=$2 AND status=ANY($5::text[]) AND assignee_id=$6 RETURNING *",[guildId,n,u.id,audit(i.user.id,'reassigned',{from:t.assignee_id,to:u.id}),ACTIVE,t.assignee_id]);notice='Task reassigned';
        if(updated) await dm({...t,status:'cancelled',feedback:'This task was transferred to another crew member.'},'ASSIGNMENT TRANSFERRED');
      } else if(action==='remind'){
        if(!ACTIVE.includes(t.status)){await privateReply(i,'Only outstanding tasks can be reminded.');return true;}
        const sent=await dm(t,'TASK REMINDER');await log(t,'Manual reminder',i.user.id,sent?'Delivered':'Delivery failed');await privateReply(i,sent?'Reminder delivered.':'DM delivery failed.');return true;
      }
      if(!updated){await privateReply(i,'This task has changed or is no longer eligible for that action.');return true;}
      const logged=await log(updated,notice,i.user.id,detail,target);
      if(action==='form-submit') await post(reviewId,{embeds:[card(updated,'TASK SUBMISSION — REVIEW REQUIRED')]});
      let dmResult='';
      if(['edit','extend','reassign','review','cancel'].includes(action)) dmResult=(await dm(updated,notice.toUpperCase()))?' DM delivered.':' DM failed; record saved.';
      await privateReply(i,fmt(updated)+' — '+notice+'.'+dmResult+(!logged&&action.startsWith('form-')?' Saved, but staff notification was not delivered. Contact leadership.':''));
    } catch(e){
      console.error('Crew task interaction failed:',e);
      const msg={content:'Unable to process the task right now. If a change may have been saved, use /task view or /task list before retrying.',allowedMentions:ALLOWED};
      if(i.deferred||i.replied) await i.editReply(msg).catch(()=>{}); else await i.reply({...msg,...(i.inGuild()?{flags:MessageFlags.Ephemeral}:{})}).catch(()=>{});
    }
    return true;
  }
  return {start,handle};
}
module.exports={createTaskSystem,command,taskId,deadline};
