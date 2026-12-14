const {
  SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  PermissionFlagsBits,
} = require('discord.js');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');

const MAIN_GUILD_ID = '1538738611988467782';
const CREW_GUILD_ID = '1539439175949095046';
const FOUNDER_ROLE_ID = '1539005297417519205';
const FOUNDERS = new Set(['1263248306264608871', '874702650845843466']);
const POSITIONS = Object.freeze({
  founders: { label: 'Founders', mainRole: FOUNDER_ROLE_ID, members: [...FOUNDERS] },
  ceo: { label: 'Chief Executive Officer', mainRole: '1539005018240319581', members: ['1219781825862565941'] },
  coo: { label: 'Chief of Operations', mainRole: '1539005018894508044', members: ['1449007681942720557'] },
  inflight: { label: 'SVP, Inflight Services', mainRole: '1539005027748945971', members: [] },
  flight: { label: 'SVP, Flight Operations & System Chief Pilot', mainRole: '1539005026637193247', members: ['1228796148777488485'] },
  people: { label: 'Chief People Officer', mainRole: '1539005022648402062', members: ['1140366311000641536'] },
  ground: { label: 'SVP, Ground Operations', mainRole: '1539005029057437738', members: ['1502331286285717655'] },
  tech: { label: 'Chairman Delta Tech-Ops', mainRole: '1539011451954401290', members: ['1008694060799766560'] },
});
const ASSIGNED_TASK_CHANNELS = Object.freeze({
  people: '1556149106320343130',
  leadership: '1556150212022632658',
});
// Resolve emoji IDs from Delta Crew itself, never from the main guild.
const EMOJI_NAMES={delta:'DeltaLogo',sky:'SkyTeamLogo',blank:'Blank',down:'DownwardShift',blue:'Barrow',red:'RArrow',name:'Nametag',wing:'WingPinLogo',complete:'CheckMark',loa:'Timer',failed:'XMark',tracking:'Tracking',warning:'Warning',checklist:'Checklist'};
const E={};
let crewEmojiCache;
async function loadCrewEmojis(client){
  const guild=await client.guilds.fetch(CREW_GUILD_ID);
  const emojis=await guild.emojis.fetch();
  const missing=[];
  for(const [key,name] of Object.entries(EMOJI_NAMES)){
    const emoji=emojis.find(e=>e.name===name && e.available!==false);
    if(!emoji){delete E[key];if(!['failed','tracking','warning','checklist'].includes(key))missing.push(name);continue;}
    E[key]=emoji.toString();
  }
  if(missing.length)throw new Error('Missing Delta Crew emojis: '+missing.join(', '));
  crewEmojiCache=emojis;
}
const DIVIDER = join(__dirname,'../assets/crew-divider.png');
const FORMATS = Object.freeze({
  ground: {heading:'Ground Operations | Assigned Tasks', greeting:'Delta Ground Operations', instruction:'Coordinate ground crew readiness, airport procedures and departmental documentation.', label:'Ground Operations Assignment', report:'Report operational concerns and progress to the Chief of Operations.'},
  inflight: {heading:'Inflight Services | Assigned Tasks', greeting:'Delta Inflight Services', instruction:'Review cabin crew readiness, service standards and training documentation.', label:'Inflight Services Assignment', report:'Report cabin service progress to the Chief of Operations.'},
  flight: {heading:'Flight Operations | Assigned Tasks', greeting:'Delta Flight Operations', instruction:'Coordinate pilot readiness, flight scheduling and flight operations documentation.', label:'Flight Operations Assignment', report:'Report flight readiness and pilot training progress to the Chief of Operations.'},
  people: {heading:'Assigned Tasks', greeting:'Delta Human Resources', instruction:'Please view all relevant information relating to your assigned task. If you have any questions, please ping the appropriate Leadership member.', label:'Human Resources Assignment', report:'Provide updates on community engagement and personnel matters to Leadership.'},
  ceo: {heading:'Executive Leadership | Assigned Tasks', greeting:'Chief Executive Officer', instruction:'Oversee company-wide progress and supervise the Chief of Operations.', label:'Executive Directive', report:'Submit company-wide updates and major decisions to Ownership.'},
  coo: {heading:'Operational Leadership | Assigned Tasks', greeting:'Chief of Operations', instruction:'Coordinate department heads, monitor assigned work and resolve operational concerns.', label:'Operations Directive', report:'Report departmental progress to the Chief Executive Officer.'},
  founders: {heading:'Board of Directors | Assigned Tasks', greeting:'Delta Founders', instruction:'Review executive progress, company expansion and strategic decisions.', label:'Ownership Assignment', report:'Coordinate decisions with fellow Ownership members.'},
  tech: {heading:'Technical Operations | Project', greeting:'Technical Operations', instruction:'Review project requirements, coordinate developers and monitor development milestones.', label:'Development Project', report:'Provide project progress and identify development blockers to Leadership.'},
});
function deadline(value) {
  if (!value) return 'Not specified';
  if (/^<t:\d{1,12}:[tTdDfFR]>$/.test(value)) return value;
  if (/^\d{10}$/.test(value)) return '<t:'+value+':F>';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) throw new Error('Use a Discord timestamp or ISO date with timezone.');
  const n=Date.parse(value);
  if (!Number.isFinite(n)) throw new Error('Invalid deadline.');
  return '<t:'+Math.floor(n/1000)+':F>';
}
function header(title){return '## '+E.delta+' '+title+' | '+E.sky+'\n-# '+E.blank+E.down+' 1021 N Outer Loop Rd, East Point, GA, 30344.\n\n';}
const footer=()=> '\n\n-# '+E.wing+' **Keep Climbing, Delta Air Lines.**';
function assignedTaskMessage(group,tasks){
  const hr=group==='people';
  const greeting='Delta '+(hr?'Human Resources':'Leadership');
  const authority=hr?'Delta Leadership':'Delta Board of Directors';
  const who=t=>t.recipients.map(r=>'<@'+r.id+'>').join(' ');
  const shared=tasks.every(t=>t.dueText===tasks[0]?.dueText);
  const rows=tasks.map(t=>'> '+E.name+' **'+who(t)+' — '+t.title+' -** ['+t.details+']'+
    (shared?'':'\n> '+E.blank+' '+E.down+' **Complete** by ['+t.dueText+']'));
  const body=rows.join('\n\n')+(shared?'\n\n> '+E.blank+' '+E.down+' **Complete all assignments by** ['+tasks[0].dueText+']':'');
  const full=header('Assigned Tasks')+
    '> '+E.blue+' **Hello '+greeting+'!** Delta Air Lines Leadership has **assigned tasks** below for **completion.**\n\n'+
    '> '+E.red+' **Please view** all **relevant information** relating to your **assigned task.** If you have **any questions,** please ping the **appropriate** Leadership member. Failure to complete any **assigned tasks** can and **will** result in action **determined** by **'+authority+'.**\n\n'+body+footer();
  if(full.length<=2000)return full;
  // Preserve all assignment text, titles, recipients and deadlines; compact only the boilerplate.
  return '## '+E.delta+' Assigned Tasks | '+E.sky+'\n> '+E.blue+' **Hello '+greeting+'!** Complete your assigned tasks by the deadline. Direct questions to Leadership.\n\n'+body+footer();
}
function dmMessage(key,title,details,due,id){
  const f=FORMATS[key];
  return header(f.label)+'> '+E.blue+' **Hello '+f.greeting+'!** You have been assigned a new task.\n\n> '+E.name+' **'+title+' -** '+details+'\n> '+E.blank+' '+E.down+' **Complete** by '+due+'\n\n> '+E.red+' '+f.report+' For questions or assistance, contact <@1263248306264608871> or <@874702650845843466>.\n-# Assignment ID: '+id+footer();
}

const choices = Object.entries(POSITIONS).map(([value,p])=>({name:p.label,value}));
const positionOption = o => o.setName('position').setDescription('Leadership position').setRequired(true).addChoices(...choices);
const roleCommand = new SlashCommandBuilder().setName('crew-role').setDescription('Founder: inspect main-server Delta leadership roles')
  .addSubcommand(s=>s.setName('roster').setDescription('Show current verified main-server leadership role holders'));
const taskCommand = new SlashCommandBuilder().setName('crew-task').setDescription('Founder: assign and track private leadership assignments')
  .addSubcommand(s=>{
    s.setName('assign').setDescription('Assign tasks to up to eight leadership positions in one command')
      .addStringOption(positionOption)
      .addStringOption(o=>o.setName('title').setDescription('Assignment title for channel posts and DMs').setMaxLength(150).setRequired(true))
      .addStringOption(o=>o.setName('details').setDescription('Instructions for first position; default for others').setMaxLength(800).setRequired(true))
      .addStringOption(o=>o.setName('totaldue').setDescription('Shared deadline for every position unless individually overridden').setMaxLength(100));
    for(let n=2;n<=8;n++){
      s.addStringOption(o=>o.setName('position'+n).setDescription('Additional leadership position '+n).addChoices(...choices))
       .addStringOption(o=>o.setName('title'+n).setDescription('Individual title for position '+n).setMaxLength(150))
       .addStringOption(o=>o.setName('details'+n).setDescription('Separate instructions for position '+n).setMaxLength(800));
    }
    return s;
  })
  .addSubcommand(s=>s.setName('assign-single').setDescription('Assign one position with its own deadline')
    .addStringOption(positionOption)
    .addStringOption(o=>o.setName('title').setDescription('Individual assignment title').setMaxLength(150).setRequired(true))
    .addStringOption(o=>o.setName('details').setDescription('Assignment instructions').setMaxLength(800).setRequired(true))
    .addStringOption(o=>o.setName('due').setDescription('Individual deadline').setMaxLength(100)))
  .addSubcommand(s=>s.setName('edit').setDescription('Edit an assignment using the original post date and time')
    .addStringOption(o=>o.setName('sent').setDescription('Original post time: ISO date with offset or Discord timestamp').setRequired(true).setMaxLength(100))
    .addStringOption(positionOption)
    .addStringOption(o=>o.setName('details').setDescription('Replacement task instructions').setMaxLength(800))
    .addStringOption(o=>o.setName('due').setDescription('Replacement deadline: Discord timestamp or ISO date').setMaxLength(100))
    .addStringOption(o=>o.setName('title').setDescription('Replacement DM title').setMaxLength(150)))
  .addSubcommand(s=>s.setName('status').setDescription('View assignment progress and delivery status')
    .addStringOption(o=>o.setName('id').setDescription('Assignment ID from the confirmation').setRequired(true)))
  .addSubcommand(s=>s.setName('recent').setDescription('Show the latest ten assignments'));

let pool, initPromise;
const databaseUrl=()=>process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRESQL_URL;
const fs=require('node:fs/promises');
const { dirname, resolve }=require('node:path');
const localFile=resolve(process.env.CREW_STORAGE_PATH || join(__dirname,'../data/crew-tasks.json'));
let localQueue=Promise.resolve();
function localOperation(fn,write=false){
  const work=localQueue.then(async()=>{
    let data;
    try{data=JSON.parse(await fs.readFile(localFile,'utf8'));}
    catch(e){if(e.code!=='ENOENT')throw e;data={tasks:[],recipients:[]};}
    if(!Array.isArray(data.tasks)||!Array.isArray(data.recipients))throw new Error('Invalid Crew storage file');
    const result=fn(data);
    if(write){await fs.mkdir(dirname(localFile),{recursive:true});const temp=localFile+'.'+randomUUID()+'.tmp';try{await fs.writeFile(temp,JSON.stringify(data),{mode:0o600});await fs.rename(temp,localFile);}finally{await fs.unlink(temp).catch(()=>{});}}
    return result;
  });
  localQueue=work.catch(()=>{});return work;
}
function storage() {
  const url=process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRESQL_URL;
  if (!url) throw new Error('Crew storage is unavailable: configure the existing PostgreSQL connection.');
  if (!pool) pool=new (require('pg').Pool)({connectionString:url,ssl:process.env.NODE_ENV==='production'?{rejectUnauthorized:false}:undefined,max:2});
  return pool;
}
async function init() {
  if(!databaseUrl()){await localOperation(()=>null,true);return;}
  if (!initPromise) initPromise=storage().query(`
    CREATE TABLE IF NOT EXISTS delta_crew_tasks (
      id UUID PRIMARY KEY, position TEXT NOT NULL, title TEXT NOT NULL, details TEXT NOT NULL,
      due TEXT, assigned_by TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE delta_crew_tasks ADD COLUMN IF NOT EXISTS post_id TEXT;
    ALTER TABLE delta_crew_tasks ADD COLUMN IF NOT EXISTS post_channel_id TEXT;
    ALTER TABLE delta_crew_tasks ADD COLUMN IF NOT EXISTS posted_at TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS delta_crew_task_recipients (
      task_id UUID NOT NULL REFERENCES delta_crew_tasks(id), user_id TEXT NOT NULL,
      delivery TEXT NOT NULL DEFAULT 'pending', status TEXT NOT NULL DEFAULT 'pending',
      updated_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY(task_id,user_id)
    );
    ALTER TABLE delta_crew_task_recipients ADD COLUMN IF NOT EXISTS dm_id TEXT;
    ALTER TABLE delta_crew_task_recipients ADD COLUMN IF NOT EXISTS dm_channel_id TEXT;
  `).catch(e=>{initPromise=null;throw e;});
  await initPromise;
}

async function recentTasks(){
  if(!databaseUrl())return localOperation(d=>d.tasks.slice().reverse().slice(0,10));
  return (await storage().query('SELECT id,title,position,posted_at FROM delta_crew_tasks ORDER BY created_at DESC LIMIT 10')).rows;
}
async function taskStatus(id){
  if(!databaseUrl())return localOperation(d=>{const t=d.tasks.find(t=>t.id===id);return t?d.recipients.filter(r=>r.task_id===id).map(r=>({...r,title:t.title})):[];});
  return (await storage().query('SELECT t.title,r.user_id,r.delivery,r.status FROM delta_crew_tasks t JOIN delta_crew_task_recipients r ON r.task_id=t.id WHERE t.id=$1',[id])).rows;
}
async function saveTask(id,key,title,details,due,actor,recipients){
  if(!databaseUrl())return localOperation(d=>{d.tasks.push({id,position:key,title,details,due,assigned_by:actor,created_at:new Date().toISOString()});for(const r of recipients)d.recipients.push({task_id:id,user_id:r.id,delivery:'pending',status:'pending'});},true);
  const connection=await storage().connect();
  try{
    await connection.query('BEGIN');
    await connection.query('INSERT INTO delta_crew_tasks(id,position,title,details,due,assigned_by) VALUES($1,$2,$3,$4,$5,$6)',[id,key,title,details,due,actor]);
    for(const r of recipients)await connection.query('INSERT INTO delta_crew_task_recipients(task_id,user_id) VALUES($1,$2)',[id,r.id]);
    await connection.query('COMMIT');
  }catch(e){await connection.query('ROLLBACK');throw e;}finally{connection.release();}
}
async function updateDelivery(id,user,delivery){
  if(!databaseUrl())return localOperation(d=>{const r=d.recipients.find(r=>r.task_id===id&&r.user_id===user);if(r){r.delivery=delivery;r.updated_at=new Date().toISOString();}},true);
  await storage().query('UPDATE delta_crew_task_recipients SET delivery=$3,updated_at=NOW() WHERE task_id=$1 AND user_id=$2',[id,user,delivery]);
}
async function updateStatus(id,user,status){
  if(!databaseUrl())return localOperation(d=>{const r=d.recipients.find(r=>r.task_id===id&&r.user_id===user&&r.status!=='complete'&&r.status!==status&&r.delivery==='delivered');if(!r)return false;r.status=status;r.updated_at=new Date().toISOString();return true;},true);
  const q=await storage().query("UPDATE delta_crew_task_recipients SET status=$3,updated_at=NOW() WHERE task_id=$1 AND user_id=$2 AND status<>'complete' AND status<>$3 AND delivery='delivered' RETURNING user_id",[id,user,status]);return Boolean(q.rowCount);
}
async function context(interaction) {
  if (!interaction.inGuild() || interaction.guildId!==CREW_GUILD_ID || !FOUNDERS.has(interaction.user.id)) return null;
  const main=await interaction.client.guilds.fetch(MAIN_GUILD_ID);
  const actor=await main.members.fetch({user:interaction.user.id,force:true});
  if (!actor.roles.cache.has(FOUNDER_ROLE_ID)) return null;
  return {main,crew:interaction.guild};
}
async function verifiedMembers(main,position,allMembers) {
  const p=POSITIONS[position];
  const role=await main.roles.fetch(p.mainRole);
  if (!role) throw new Error('Configured main-server role not found: '+p.label);
  const members=allMembers||await main.members.fetch();
  return [...members.values()].filter(m=>!m.user.bot && m.roles.cache.has(p.mainRole)).map(member=>({id:member.id,member}));
}
async function handleRole(interaction) {
  await interaction.deferReply({ephemeral:true});
  try {
    const ctx=await context(interaction);
    if (!ctx) return interaction.editReply('Only the two verified Delta Founders may view this roster inside Delta Crew.');
    const members=await ctx.main.members.fetch();
    const lines=[];
    for (const p of Object.values(POSITIONS)) {
      const role=await ctx.main.roles.fetch(p.mainRole);
      const holders=role?[...members.values()].filter(m=>!m.user.bot && m.roles.cache.has(role.id)):[];
      lines.push('**'+p.label+'** — '+(role?'Main server role connected':'Main server role missing')+'\n'+(holders.map(m=>'<@'+m.id+'>').join(', ')||'No current holders'));
    }
    const output=lines.join('\n');
    return interaction.editReply({content:output.length<=2000?output:output.slice(0,1960)+'\n[Additional holders omitted]',allowedMentions:{parse:[]}});
  } catch(e){console.error('Crew roster command failed:',e);return interaction.editReply('Unable to read the main-server roster. Check bot membership and Server Members intent.');}
}
const validId=id=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
function buttons(id,complete=false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('crew-task:complete:'+id).setLabel('Task Complete').setEmoji(crewEmojiCache.find(e=>e.name==='CheckMark').id).setStyle(ButtonStyle.Success).setDisabled(complete),
    new ButtonBuilder().setCustomId('crew-task:loa:'+id).setLabel('LOA Status').setEmoji(crewEmojiCache.find(e=>e.name==='Timer').id).setStyle(ButtonStyle.Secondary).setDisabled(complete)
  );
}
const ASSIGNMENT_LOG_CHANNEL_ID='1558607640123408504';
async function logAssignment(client,event,fields){
  try{
    const channel=await client.channels.fetch(ASSIGNMENT_LOG_CHANNEL_ID);
    if(!channel?.isTextBased()||channel.guildId!==CREW_GUILD_ID)throw new Error('Assignment log channel unavailable in Crew guild');
    const content='## '+E.delta+' '+event+' | '+E.sky+'\n'+fields.join('\n')+'\n**Recorded:** <t:'+Math.floor(Date.now()/1000)+':F>'+footer();
    await channel.send({content:content.slice(0,2000),allowedMentions:{parse:[]}});
    return true;
  }catch(e){console.error('Assignment logging failed:',e);return false;}
}

async function recordPost(id,post){
  const at=new Date(post.createdTimestamp).toISOString();
  if(!databaseUrl())return localOperation(d=>{const t=d.tasks.find(t=>t.id===id);Object.assign(t,{post_id:post.id,post_channel_id:post.channelId,posted_at:at});},true);
  await storage().query('UPDATE delta_crew_tasks SET post_id=$2,post_channel_id=$3,posted_at=$4 WHERE id=$1',[id,post.id,post.channelId,at]);
}
async function recordDM(id,user,dm){
  if(!databaseUrl())return localOperation(d=>{const r=d.recipients.find(r=>r.task_id===id&&r.user_id===user);Object.assign(r,{dm_id:dm.id,dm_channel_id:dm.channelId});},true);
  await storage().query('UPDATE delta_crew_task_recipients SET dm_id=$3,dm_channel_id=$4 WHERE task_id=$1 AND user_id=$2',[id,user,dm.id,dm.channelId]);
}
async function tasksForPost(channel,id){
  if(!databaseUrl())return localOperation(d=>d.tasks.filter(t=>t.post_channel_id===channel&&t.post_id===id).map(t=>({...t,recipients:d.recipients.filter(r=>r.task_id===t.id).map(r=>({...r,id:r.user_id}))})));
  const db=storage(),tasks=(await db.query('SELECT * FROM delta_crew_tasks WHERE post_channel_id=$1 AND post_id=$2 ORDER BY created_at,id',[channel,id])).rows;
  for(const t of tasks)t.recipients=(await db.query('SELECT *, user_id AS id FROM delta_crew_task_recipients WHERE task_id=$1 ORDER BY user_id',[t.id])).rows;
  return tasks;
}
async function findPosts(channel,key,start,end){
  if(!databaseUrl())return localOperation(d=>d.tasks.filter(t=>t.post_channel_id===channel&&t.position===key&&Date.parse(t.posted_at)>=start&&Date.parse(t.posted_at)<end));
  return (await storage().query('SELECT * FROM delta_crew_tasks WHERE post_channel_id=$1 AND position=$2 AND posted_at >= $3 AND posted_at < $4',[channel,key,new Date(start),new Date(end)])).rows;
}
async function saveEdit(t){
  if(!databaseUrl())return localOperation(d=>{const row=d.tasks.find(x=>x.id===t.id);Object.assign(row,{title:t.title,details:t.details,due:t.due});},true);
  await storage().query('UPDATE delta_crew_tasks SET title=$2,details=$3,due=$4 WHERE id=$1',[t.id,t.title,t.details,t.due]);
}
function sentRange(value){
  const stamp=deadline(value),m=/^<t:(\d+):[tTdDfFR]>$/.exec(stamp);
  if(!m)throw new Error('Enter the original message date and time, including timezone.');
  const ms=Number(m[1])*1000;
  if(!Number.isFinite(ms)||Math.abs(ms)>8640000000000000)throw new Error('Invalid message time.');
  const minute=/T\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(value);
  return minute?[Math.floor(ms/60000)*60000,Math.floor(ms/60000)*60000+60000]:[ms,ms+1000];
}
let editQueue=Promise.resolve();
function editTask(interaction,ctx){
  const job=editQueue.then(()=>performEdit(interaction,ctx));editQueue=job.catch(()=>{});return job;
}
async function performEdit(interaction,ctx){
  const key=interaction.options.getString('position',true),group=key==='people'?'people':'leadership';
  const channelId=ASSIGNED_TASK_CHANNELS[group];
  const details=interaction.options.getString('details'),due=interaction.options.getString('due'),title=interaction.options.getString('title');
  if(details===null&&due===null&&title===null)return interaction.editReply('Provide at least one replacement field.');
  let range;
  try{range=sentRange(interaction.options.getString('sent',true));if(due!==null)deadline(due);}catch(e){return interaction.editReply(e.message);}
  const matches=await findPosts(channelId,key,...range);
  if(matches.length!==1)return interaction.editReply(matches.length?'Multiple assignments match. Use the exact original timestamp including seconds.':'No tracked assignment matches this position and time. Posts made before edit tracking was added are not supported.');
  const selected=matches[0],channel=await ctx.crew.channels.fetch(channelId);
  const post=await channel.messages.fetch(selected.post_id);
  if(post.author.id!==interaction.client.user.id)return interaction.editReply('The original post is not owned by Delta Crew.');
  const all=await tasksForPost(channelId,post.id),t=all.find(t=>t.id===selected.id);
  if(!t)return interaction.editReply('Assignment record unavailable.');
  if(t.recipients.some(r=>r.status==='complete'))return interaction.editReply('This assignment has a completed recipient; create a new task instead.');
  Object.assign(t,{details:details??t.details,due:due??t.due,title:title??t.title});
  const content=assignedTaskMessage(group,all.map(x=>({...x,key:x.position,dueText:deadline(x.due)})));
  const dmContent=dmMessage(key,t.title,t.details,deadline(t.due),t.id);
  if(content.length>2000||dmContent.length>2000)return interaction.editReply('Updated instructions exceed Discord message limits.');
  await post.edit({content,allowedMentions:{parse:[]}});
  try{await saveEdit(t);}catch(e){await post.edit({content:post.content,allowedMentions:{parse:[]}}).catch(()=>{});throw e;}
  const failures=[];
  for(const r of t.recipients){
    if(!r.dm_id||!r.dm_channel_id){failures.push(r.user_id);continue;}
    try{const dmChannel=await interaction.client.channels.fetch(r.dm_channel_id);const dm=await dmChannel.messages.fetch(r.dm_id);if(dm.author.id!==interaction.client.user.id)throw Error('Not bot message');await dm.edit({content:dmContent,allowedMentions:{parse:[]}});}catch(e){failures.push(r.user_id);}
  }
  const logged=await logAssignment(interaction.client,'Assignment Edited',['**Task:** '+t.title,'**Position:** '+POSITIONS[key].label,'**Edited by:** <@'+interaction.user.id+'>','**Original post:** '+post.url,'**Originally sent:** <t:'+Math.floor(post.createdTimestamp/1000)+':F>','**Assignment ID:** `'+t.id+'`','**DM updates failed:** '+failures.length]);
  return interaction.editReply({content:'Assignment updated: '+post.url+(failures.length?'\nDM updates unavailable for: '+failures.map(id=>'<@'+id+'>').join(' '):'\nOriginal DMs updated.')+(logged?'':'\nLogging failed.'),allowedMentions:{parse:[]}});
}

async function handleTask(interaction) {
  await interaction.deferReply({ephemeral:true});
  try {
    const ctx=await context(interaction);
    if (!ctx) return interaction.editReply('Only the two verified Delta Founders may manage assignments inside Delta Crew.');
    await init();
    const action=interaction.options.getSubcommand();
    if(action==='assign'||action==='assign-single'||action==='edit')await loadCrewEmojis(interaction.client);
    if(action==='edit')return await editTask(interaction,ctx);
    if(action==='recent'){
      const q={rows:await recentTasks()};
      return interaction.editReply({content:q.rows.map(t=>'**'+t.title.slice(0,80)+'** · '+t.position+(t.posted_at?' · <t:'+Math.floor(Date.parse(t.posted_at)/1000)+':F>':' · Not posted')+'\n`'+t.id+'`').join('\n')||'No assignments yet.',allowedMentions:{parse:[]}});
    }
    if(action==='status'){
      const id=interaction.options.getString('id',true).trim();
      if(!validId(id))return interaction.editReply('Invalid assignment ID.');
      const q={rows:await taskStatus(id)};
      return interaction.editReply({content:q.rows.length?'**'+q.rows[0].title+'**\n'+q.rows.map(r=>'<@'+r.user_id+'> — '+r.delivery+' / '+r.status).join('\n'):'Assignment not found.',allowedMentions:{parse:[]}});
    }
    const title=interaction.options.getString('title',true);
    const defaultDetails=interaction.options.getString('details',true),defaultDue=interaction.options.getString(action==='assign-single'?'due':'totaldue');
    const tasks=[],seen=new Set(),drafts=[];
    const allMembers=await ctx.main.members.fetch();
    for(let n=1;n<=(action==='assign-single'?1:8);n++){
      const suffix=n===1?'':String(n);
      const key=interaction.options.getString('position'+suffix);
      const details=interaction.options.getString('details'+suffix);
      const individualTitle=n===1?title:interaction.options.getString('title'+suffix);
      const due=defaultDue;
      if(!key){if(details||individualTitle)return interaction.editReply('Select position '+n+' before entering its details or deadline.');continue;}
      if(seen.has(key))return interaction.editReply('Select each position only once.');
      seen.add(key);
      const recipients=await verifiedMembers(ctx.main,key,allMembers);
      if(!individualTitle||!details)return interaction.editReply('Provide a title and details for '+POSITIONS[key].label+'.');
      const t={id:randomUUID(),key,title:individualTitle,details,due,recipients};
      try{t.dueText=deadline(t.due);}catch(e){return interaction.editReply(POSITIONS[key].label+': '+e.message);}
      if(dmMessage(key,t.title,t.details,t.dueText,t.id).length>2000)return interaction.editReply('DM instructions are too long for '+POSITIONS[key].label+'.');
      if(recipients.length)tasks.push(t);else drafts.push(t);
    }
    const groups=[];
    for(const group of ['leadership','people']){
      const selected=tasks.filter(t=>(t.key==='people'?'people':'leadership')===group);
      if(!selected.length)continue;
      const channel=await ctx.crew.channels.fetch(ASSIGNED_TASK_CHANNELS[group]).catch(()=>null);
      if(!channel?.isTextBased()||channel.guildId!==CREW_GUILD_ID)return interaction.editReply('Assigned-tasks channel unavailable: '+group);
      let chunk=[];
      for(const t of selected){
        if(assignedTaskMessage(group,[t]).length>2000)return interaction.editReply('Assignment for '+POSITIONS[t.key].label+' exceeds a single Discord message; shorten its instructions.');
        if(chunk.length&&assignedTaskMessage(group,[...chunk,t]).length>2000){
          groups.push({group,selected:chunk,channel,content:assignedTaskMessage(group,chunk)});
          chunk=[];
        }
        chunk.push(t);
      }
      if(chunk.length)groups.push({group,selected:chunk,channel,content:assignedTaskMessage(group,chunk)});
    }
    const lines=[];
    for(const t of drafts){
      await saveTask(t.id,t.key,t.title,t.details,t.due,interaction.user.id,[]);
      lines.push(POSITIONS[t.key].label+': vacant — saved as draft `'+t.id+'`; no DM sent.');
      await logAssignment(interaction.client,'Assignment Saved — Vacant Position',['**Task:** '+t.title,'**Position:** '+POSITIONS[t.key].label,'**Assignment ID:** `'+t.id+'`']);
    }
    for(const g of groups){
      for(const t of g.selected)await saveTask(t.id,t.key,t.title,t.details,t.due,interaction.user.id,t.recipients);
      const ids=[...new Set(g.selected.flatMap(t=>t.recipients.map(r=>r.id)))];
      let posted;
      try{posted=await g.channel.send({content:g.content,files:[DIVIDER],allowedMentions:{parse:[],users:ids}});}
      catch(e){console.error('Assigned-task post failed:',e);await logAssignment(interaction.client,'Assignment Post Failed',['**Category:** '+g.group,'**Assigned by:** <@'+interaction.user.id+'>','**Assignment IDs:** '+g.selected.map(t=>t.id).join(', ')]);lines.push(g.group+': posting failed; no DMs sent. IDs: '+g.selected.map(t=>t.id).join(', '));continue;}
      lines.push(g.group+': '+posted.url+' · <t:'+Math.floor(posted.createdTimestamp/1000)+':F>');
      for(const t of g.selected)await recordPost(t.id,posted);
      for(const t of g.selected){
        lines.push(POSITIONS[t.key].label+' — `'+t.id+'`');
        if(!await logAssignment(interaction.client,'Assignment Created',[
          '**Task:** '+t.title,'**Position:** '+POSITIONS[t.key].label,'**Assigned by:** <@'+interaction.user.id+'>',
          '**Recipients:** '+t.recipients.map(r=>'<@'+r.id+'>').join(' '),'**Deadline:** '+t.dueText,
          '**Assignment ID:** `'+t.id+'`','**Originally sent:** <t:'+Math.floor(posted.createdTimestamp/1000)+':F>','**Assigned-task post:** '+posted.url
        ]))lines.push('Warning: assignment creation log could not be delivered.');
        for(const r of t.recipients){
          let delivery='delivered';
          try{const dm=await r.member.send({content:dmMessage(t.key,t.title,t.details,t.dueText,t.id),files:[DIVIDER],components:[buttons(t.id)],allowedMentions:{parse:[]}});await recordDM(t.id,r.id,dm);}
          catch(e){delivery='failed';}
          await updateDelivery(t.id,r.id,delivery);
          lines.push('<@'+r.id+'>: '+delivery);
          if(!await logAssignment(interaction.client,delivery==='delivered'?'Assignment DM Delivered':'Assignment DM Failed',[
            '**Member:** <@'+r.id+'>','**Task:** '+t.title,'**Position:** '+POSITIONS[t.key].label,'**Assignment ID:** `'+t.id+'`'
          ]))lines.push('Warning: delivery log could not be sent.');
        }
      }
    }
    return interaction.editReply({content:lines.join('\n').slice(0,2000),allowedMentions:{parse:[]}});
  }catch(e){console.error('Crew task command failed:',e);return interaction.editReply('Crew assignment failed: '+(String(e.message).startsWith('Missing Delta Crew emojis:')?e.message:'Discord or storage error'+(e.code?' (code '+e.code+')':'')+'. Check the hosting console.')+' Use /crew-task recent before retrying to check for saved tasks.');}
}
async function handleButton(interaction) {
  await interaction.deferReply({ephemeral:interaction.inGuild()});
  try {
    const [,action,id]=interaction.customId.split(':');
    if(!validId(id)||!['complete','loa'].includes(action))return interaction.editReply('Invalid assignment.');
    await loadCrewEmojis(interaction.client);
    await init();
    const status=action==='complete'?'complete':'loa_requested';
    if(!await updateStatus(id,interaction.user.id,status))return interaction.editReply('This assignment is not yours, has not been delivered, or is already completed.');
    if(action==='complete')await interaction.message.edit({components:[buttons(id,true)]}).catch(()=>{});
    const records=await taskStatus(id);
    const logged=await logAssignment(interaction.client,action==='complete'?'Task Completed':'LOA Requested',[
      '**Member:** <@'+interaction.user.id+'>','**Task:** '+(records[0]?.title||'Unknown'),
      '**Assignment ID:** `'+id+'`','**Status:** '+(action==='complete'?'Completed':'LOA requested — awaiting Ownership review')
    ]);
    return interaction.editReply((action==='complete'?'Task marked complete.':'LOA request recorded for this task. This is not LOA approval; contact GRAH or Cookie.')+(logged?'':' The status was saved, but the logging channel could not be reached.'));
  }catch(e){console.error('Crew task button failed:',e);return interaction.editReply('Unable to update assignment status. Try again or contact Ownership.');}
}
module.exports={CREW_GUILD_ID,POSITIONS,FORMATS,ASSIGNED_TASK_CHANNELS,assignedTaskMessage,dmMessage,roleCommand,taskCommand,handleRole,handleTask,handleButton};
