const {
  SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  PermissionFlagsBits,
} = require('discord.js');
const { randomUUID } = require('node:crypto');

const MAIN_GUILD_ID = '1538738611988467782';
const CREW_GUILD_ID = '1539439175949095046';
const FOUNDER_ROLE_ID = '1539005297417519205';
const FOUNDERS = new Set(['1263248306264608871', '874702650845843466']);
const POSITIONS = Object.freeze({
  founders: { label: 'Founders', mainRole: FOUNDER_ROLE_ID, members: [...FOUNDERS] },
  ceo: { label: 'Chief Executive Officer', mainRole: '1539005018240319581', members: ['1219781825862565941'] },
  coo: { label: 'Chief of Operations', mainRole: '1539005018894508044', members: ['1449007681942720557'] },
  inflight: { label: 'SVP, Inflight Services', mainRole: '1539005027748945971', members: ['1545923046571769942'] },
  flight: { label: 'SVP, Flight Operations & System Chief Pilot', mainRole: '1539005026637193247', members: ['1228796148777488485'] },
  people: { label: 'Chief People Officer', mainRole: '1539005022648402062', members: ['1140366311000641536'] },
  ground: { label: 'SVP, Ground Operations', mainRole: '1539005029057437738', members: ['1502331286285717655'] },
  tech: { label: 'Chairman Delta Tech-Ops', mainRole: '1539011451954401290', members: ['1008694060799766560'] },
});
const choices = Object.entries(POSITIONS).map(([value,p])=>({name:p.label,value}));
const positionOption = o => o.setName('position').setDescription('Leadership position').setRequired(true).addChoices(...choices);
const roleCommand = new SlashCommandBuilder().setName('crew-role').setDescription('Founder: inspect main-server Delta leadership roles')
  .addSubcommand(s=>s.setName('roster').setDescription('Show current verified main-server leadership role holders'));
const taskCommand = new SlashCommandBuilder().setName('crew-task').setDescription('Founder: assign and track private leadership assignments')
  .addSubcommand(s=>s.setName('assign').setDescription('Send an assignment to the verified holders of a position')
    .addStringOption(positionOption)
    .addStringOption(o=>o.setName('title').setDescription('Assignment title').setMaxLength(150).setRequired(true))
    .addStringOption(o=>o.setName('details').setDescription('Assignment instructions').setMaxLength(1500).setRequired(true))
    .addStringOption(o=>o.setName('due').setDescription('Deadline, including timezone if applicable').setMaxLength(100)))
  .addSubcommand(s=>s.setName('status').setDescription('View assignment progress and delivery status')
    .addStringOption(o=>o.setName('id').setDescription('Assignment ID from the confirmation').setRequired(true)))
  .addSubcommand(s=>s.setName('recent').setDescription('Show the latest ten assignments'));

let pool, initPromise;
function storage() {
  const url=process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRESQL_URL;
  if (!url) throw new Error('Crew storage is unavailable: configure the existing PostgreSQL connection.');
  if (!pool) pool=new (require('pg').Pool)({connectionString:url,ssl:process.env.NODE_ENV==='production'?{rejectUnauthorized:false}:undefined,max:2});
  return pool;
}
async function init() {
  if (!initPromise) initPromise=storage().query(`
    CREATE TABLE IF NOT EXISTS delta_crew_tasks (
      id UUID PRIMARY KEY, position TEXT NOT NULL, title TEXT NOT NULL, details TEXT NOT NULL,
      due TEXT, assigned_by TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS delta_crew_task_recipients (
      task_id UUID NOT NULL REFERENCES delta_crew_tasks(id), user_id TEXT NOT NULL,
      delivery TEXT NOT NULL DEFAULT 'pending', status TEXT NOT NULL DEFAULT 'pending',
      updated_at TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY(task_id,user_id)
    );
  `).catch(e=>{initPromise=null;throw e;});
  await initPromise;
}
async function context(interaction) {
  if (!interaction.inGuild() || interaction.guildId!==CREW_GUILD_ID || !FOUNDERS.has(interaction.user.id)) return null;
  const main=await interaction.client.guilds.fetch(MAIN_GUILD_ID);
  const actor=await main.members.fetch({user:interaction.user.id,force:true});
  if (!actor.roles.cache.has(FOUNDER_ROLE_ID)) return null;
  return {main,crew:interaction.guild};
}
async function verifiedMembers(main,position) {
  const p=POSITIONS[position];
  const role=await main.roles.fetch(p.mainRole);
  if (!role) throw new Error('Configured main-server role not found: '+p.label);
  const members=await main.members.fetch();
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
    new ButtonBuilder().setCustomId('crew-task:complete:'+id).setLabel('Task Complete').setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(complete),
    new ButtonBuilder().setCustomId('crew-task:loa:'+id).setLabel('LOA Status').setEmoji('🕒').setStyle(ButtonStyle.Secondary).setDisabled(complete)
  );
}
async function handleTask(interaction) {
  await interaction.deferReply({ephemeral:true});
  try {
    const ctx=await context(interaction);
    if (!ctx) return interaction.editReply('Only the two verified Delta Founders may manage assignments inside Delta Crew.');
    await init();
    const action=interaction.options.getSubcommand();
    if(action==='recent'){
      const q=await storage().query('SELECT id,title,position FROM delta_crew_tasks ORDER BY created_at DESC LIMIT 10');
      return interaction.editReply({content:q.rows.map(t=>'**'+t.title.slice(0,80)+'** · '+t.position+'\n`'+t.id+'`').join('\n')||'No assignments yet.',allowedMentions:{parse:[]}});
    }
    if(action==='status'){
      const id=interaction.options.getString('id',true).trim();
      if(!validId(id))return interaction.editReply('Invalid assignment ID.');
      const q=await storage().query('SELECT t.title,r.user_id,r.delivery,r.status FROM delta_crew_tasks t JOIN delta_crew_task_recipients r ON r.task_id=t.id WHERE t.id=$1',[id]);
      return interaction.editReply({content:q.rows.length?'**'+q.rows[0].title+'**\n'+q.rows.map(r=>'<@'+r.user_id+'> — '+r.delivery+' / '+r.status).join('\n'):'Assignment not found.',allowedMentions:{parse:[]}});
    }
    const key=interaction.options.getString('position',true);
    const recipients=await verifiedMembers(ctx.main,key);
    if (!recipients.length) return interaction.editReply('No current members hold this role in the main Delta server.');
    const id=randomUUID(),title=interaction.options.getString('title',true),details=interaction.options.getString('details',true),due=interaction.options.getString('due');
    const db=storage(), connection=await db.connect();
    try {
      await connection.query('BEGIN');
      await connection.query('INSERT INTO delta_crew_tasks(id,position,title,details,due,assigned_by) VALUES($1,$2,$3,$4,$5,$6)',[id,key,title,details,due,interaction.user.id]);
      for(const r of recipients)await connection.query('INSERT INTO delta_crew_task_recipients(task_id,user_id) VALUES($1,$2)',[id,r.id]);
      await connection.query('COMMIT');
    }catch(e){await connection.query('ROLLBACK');throw e;}finally{connection.release();}
    const lines=[];
    for (const r of recipients) {
      let delivery='delivered';
      const embed=new EmbedBuilder().setColor(0xC8102E).setTitle('Delta Crew | '+title).setDescription(details)
        .addFields({name:'Assigned to',value:POSITIONS[key].label},{name:'Deadline',value:due||'Not specified'},{name:'Questions or unable to complete?',value:'Contact <@1263248306264608871> or <@874702650845843466>.'})
        .setFooter({text:'Delta Crew • Keep Climbing | '+id});
      try {await r.member.send({embeds:[embed],components:[buttons(id)],allowedMentions:{parse:[]}});}
      catch(e){delivery='failed';}
      await db.query('UPDATE delta_crew_task_recipients SET delivery=$3,updated_at=NOW() WHERE task_id=$1 AND user_id=$2',[id,r.id,delivery]);
      lines.push('<@'+r.id+'>: '+delivery);
    }
    return interaction.editReply({content:'Assignment ID: `'+id+'`\n'+lines.join('\n').slice(0,1850),allowedMentions:{parse:[]}});
  }catch(e){console.error('Crew task command failed:',e);return interaction.editReply('Crew assignment operation failed. Check the bot and database configuration.');}
}
async function handleButton(interaction) {
  await interaction.deferReply({ephemeral:interaction.inGuild()});
  try {
    const [,action,id]=interaction.customId.split(':');
    if(!validId(id)||!['complete','loa'].includes(action))return interaction.editReply('Invalid assignment.');
    await init();
    const status=action==='complete'?'complete':'loa_requested';
    const q=await storage().query('UPDATE delta_crew_task_recipients SET status=$3,updated_at=NOW() WHERE task_id=$1 AND user_id=$2 AND status<>\'complete\' AND delivery=\'delivered\' RETURNING user_id',[id,interaction.user.id,status]);
    if(!q.rowCount)return interaction.editReply('This assignment is not yours, has not been delivered, or is already completed.');
    if(action==='complete')await interaction.message.edit({components:[buttons(id,true)]}).catch(()=>{});
    return interaction.editReply(action==='complete'?'Task marked complete.':'LOA request recorded for this task. This is not LOA approval; contact GRAH or Cookie.');
  }catch(e){console.error('Crew task button failed:',e);return interaction.editReply('Unable to update assignment status. Try again or contact Ownership.');}
}
module.exports={CREW_GUILD_ID,POSITIONS,roleCommand,taskCommand,handleRole,handleTask,handleButton};
