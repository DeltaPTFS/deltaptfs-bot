'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createWebhookGuard}=require('../src/webhook-guard');
const founderA='1263248306264608871', founderB='874702650845843466';
test('high confidence flood classification and ordinary conversation',()=>{
 const guard=createWebhookGuard({client:{},guildId:'crew',auditType:50,logger:{warn(){}}});
 assert(guard.flood(('repeated text '+ '😍'.repeat(12)+'⚠'.repeat(12)).repeat(6)));
 assert(guard.flood('this sentence repeats multiple times to flood the entire message '.repeat(8)));
 assert.equal(guard.flood('Welcome to the server! 😊'),null);
 assert.equal(guard.flood('Please read the following announcement and reach out to our support team with any questions you may have.'),null);
});
test('audit-confirmed webhook creation auto-bans, sends both founder alerts and deduplicates',async()=>{
 const bans=[],dms=[],logs=[];let deleted=0;
 const guild={id:'crew',ownerId:'owner',fetchWebhooks:async()=>new Map([['hook',{channelId:'c',delete:async()=>deleted++}]]),channels:{cache:new Map()},members:{ban:async(id,opts)=>bans.push([id,opts.deleteMessageSeconds])}};
 const client={user:{id:'bot'},users:{fetch:async id=>({send:async payload=>{dms.push({id,payload})}})}};
 const guard=createWebhookGuard({client,guildId:'crew',auditType:50,logEvent:async(g,t,s)=>logs.push(t+' '+s),logger:{warn(){}}});
 const entry={id:'1',action:50,targetId:'hook',executorId:'raider'};
 await guard.onAudit(entry,guild);await guard.onAudit(entry,guild);
 assert.equal(deleted,1);assert.deepEqual(bans,[['raider',604800]]);assert.equal(dms.length,2);
 assert(dms.every(m=>m.payload.content.includes('User officially banned.')&&!m.payload.components&&m.payload.allowedMentions.parse.length===0));
 await guard.onAudit({id:'2',action:50,targetId:'hook',executorId:'owner'},guild);
 assert.equal(bans.length,1);assert(dms.slice(2).every(m=>m.payload.content.includes('Automatic ban unavailable')));
});
test('one founder approves a raid, both DMs lock, and subsequent votes cannot ban twice',async()=>{
 const bans=[],dms=[],logs=[],timeouts=[];
 const member={moderatable:true,user:{id:'raider',tag:'raider',bot:false},timeout:async duration=>timeouts.push(duration)};
 const guild={id:'crew',ownerId:'owner',members:{cache:new Map([['raider',member]]),ban:async(id,opts)=>bans.push([id,opts.deleteMessageSeconds])}};
 const client={user:{id:'bot'},users:{fetch:async id=>({send:async payload=>{const m={id,payload,reactions:[],react:async emoji=>m.reactions.push(emoji),edit:async p=>{m.payload={...m.payload,...p}}};dms.push(m);return m}})}};
 const guard=createWebhookGuard({client,guildId:'crew',auditType:50,logEvent:async(g,t,s)=>logs.push(t+' '+s),logger:{warn(){}}});
 await guard.onMessage({guildId:'crew',guild,member,author:member.user,content:'@everyone I quit *now*',mentions:{everyone:true},delete:async()=>{}});
 assert.equal(bans.length,0);assert.equal(dms.length,2);assert.deepEqual(timeouts,[86400000]);
 assert(dms.every(m=>m.reactions.length===2&&m.payload.content.includes('Server -')&&m.payload.content.includes('SECURITY ALERT')&&m.payload.content.includes('@/everyone I quit')&&m.payload.allowedMentions.parse.length===0));
 const caseId=dms[0].payload.components[0].components[0].custom_id;
 const click=(id)=>({isButton:()=>true,customId:caseId,user:{id,tag:id},inGuild:()=>false,deferUpdate:async()=>{},reply:async()=>{},followUp:async()=>{}});
 const react=(message,id)=>guard.onReaction({message:{id:message.id},emoji:{id:'1558321790827372544'}},{id,tag:id});
 assert.equal(await react(dms[0],founderB),false); // cannot vote on other founder's DM
 await Promise.all([react(dms[0],founderA),guard.onButton(click(founderB))]);
 assert.deepEqual(bans,[['raider',604800]]);
 assert(dms.every(m=>m.payload.components[0].components[0].label==='Approved'&&m.payload.components[0].components.every(button=>button.disabled)));
 assert(dms.every(m=>m.payload.content.includes('User officially banned.')&&m.payload.content.includes('Approved by')));
 assert.equal(logs.filter(l=>l.includes('Raid review decision')).length,1);
 assert(logs.some(l=>l.includes('Approved by: '+founderA)||l.includes('Approved by: '+founderB)));
 await guard.onButton(click(founderA));await react(dms[1],founderB);assert.equal(bans.length,1);
});

test('confirmed webhook spam is batched by channel',async()=>{
 const bulk=[],individual=[];
 const channel={id:'channel',bulkDelete:async ids=>{bulk.push(ids);}};
 const guard=createWebhookGuard({client:{},guildId:'crew',auditType:50,logger:{warn(){}}});
 await Promise.all([1,2,3].map(i=>guard.onMessage({id:String(i),guildId:'crew',webhookId:'bad',author:{id:'hook'},channel,createdTimestamp:Date.now(),delete:async()=>individual.push(i)})));
 assert.deepEqual(bulk,[['1','2','3']]);assert.deepEqual(individual,[]);
});

test('partnership guard independent, no reaction bans on unprotected guild',async()=>{
 const bans=[],dms=[];
 const user={id:'raider',tag:'raider',bot:false};
 const member={user,moderatable:true,timeout:async()=>{}};
 const guild={id:'partners',name:'Delta Partnerships',ownerId:'owner',members:{cache:new Map([['raider',member]]),ban:async(id)=>bans.push(id)}};
 const client={user:{id:'bot'},users:{fetch:async id=>({send:async payload=>{const message={id,payload,react:async()=>{},edit:async p=>{message.payload=p}};dms.push(message);return message}})}};
 const crew=createWebhookGuard({client,guildId:'crew',auditType:50,logger:{warn(){}}});
 const partner=createWebhookGuard({client,guildId:'partners',auditType:50,logger:{warn(){}}});
 const message={guildId:'partners',guild,member,author:user,content:'@everyone **spam**',mentions:{everyone:true},delete:async()=>{}};
 assert.equal(await crew.onMessage(message),false);await partner.onMessage(message);
 assert.equal(dms.length,2);assert(dms.every(m=>m.payload.content.includes('Delta Partnerships')&&!m.payload.content.includes('function createWebhookGuard')));
 const reaction={message:{id:dms[0].id},emoji:{id:'1558321808589987890'}};
 assert.equal(await crew.onReaction(reaction,{id:founderA}),false);
 assert.equal(await partner.onReaction(reaction,{id:founderA}),true);
 assert.equal(bans.length,0);assert(dms.every(m=>m.payload.content.includes('Request ignored.')));
});

test('founder raid receives actionable ban review, and other founder can approve',async()=>{
 const dms=[];let timeouts=0,bans=[];
 const member={user:{id:founderA,tag:'Cookie',bot:false},moderatable:true,timeout:async()=>timeouts++};
 const guild={id:'crew',name:'Delta Crew',ownerId:'owner',members:{cache:new Map([[founderA,member]]),ban:async(id)=>bans.push(id)}};
 const client={user:{id:'bot'},users:{fetch:async id=>({send:async payload=>{const m={id,payload,react:async()=>{},edit:async p=>{m.payload={...m.payload,...p}}};dms.push(m);return m;}})}};
 const guard=createWebhookGuard({client,guildId:'crew',auditType:50,logger:{warn(){}}});
 await guard.onMessage({guildId:'crew',guild,member,author:member.user,content:'@everyone testing *spam*',mentions:{everyone:true},delete:async()=>{}});
 assert.equal(timeouts,0);assert.equal(bans.length,0);assert.equal(dms.length,2);
 assert(dms.every(m=>m.payload.content.includes('SECURITY ALERT')&&m.payload.content.includes('@/everyone testing')&&m.payload.files[0].endsWith('crew-divider.png')&&m.payload.components));
 await guard.onReaction({message:{id:dms.find(m=>m.id===founderB).id},emoji:{id:'1558321790827372544'}},{id:founderB});
 assert.deepEqual(bans,[founderA]);assert(dms.every(m=>m.payload.components[0].components[0].label==='Approved'&&m.payload.components[0].components[0].disabled));
});
test('owner gets review UI but cannot be banned by Discord',async()=>{
 const dms=[],replies=[];let bans=0;
 const member={user:{id:'owner',tag:'Owner',bot:false},moderatable:true,timeout:async()=>{throw Error('unexpected timeout')}};
 const guild={id:'crew',ownerId:'owner',members:{cache:new Map([['owner',member]]),ban:async()=>bans++}};
 const client={user:{id:'bot'},users:{fetch:async id=>({send:async payload=>{const m={id,payload,react:async()=>{},edit:async p=>{m.payload={...m.payload,...p}}};dms.push(m);return m;}})}};
 const guard=createWebhookGuard({client,guildId:'crew',auditType:50,logger:{warn(){}}});
 await guard.onMessage({guildId:'crew',guild,member,author:member.user,content:'@everyone testing',mentions:{everyone:true},delete:async()=>{}});
 assert.equal(dms.length,2);assert(dms.every(m=>m.payload.content.includes('Discord cannot ban the server owner')&&m.payload.components));
 await guard.onButton({isButton:()=>true,customId:dms[0].payload.components[0].components[0].custom_id,user:{id:founderA},inGuild:()=>false,deferUpdate:async()=>{},reply:async()=>{},followUp:async p=>replies.push(p.content)});
 assert.equal(bans,0);assert(replies.some(s=>s.includes('does not allow bots to ban the server owner')));
});

test('failed ban remains retryable and never falsely shows Approved',async()=>{
 const dms=[];let attempts=0;
 const user={id:'raider',tag:'raider',bot:false},member={user,moderatable:true,timeout:async()=>{}};
 const guild={id:'crew',ownerId:'owner',members:{cache:new Map([['raider',member]]),ban:async()=>{if(++attempts===1)throw Error('missing permission');}}};
 const client={user:{id:'bot'},users:{fetch:async id=>({send:async payload=>{const m={id,payload,react:async()=>{},edit:async p=>{m.payload={...m.payload,...p}}};dms.push(m);return m;}})}};
 const guard=createWebhookGuard({client,guildId:'crew',auditType:50,logger:{warn(){}}});
 await guard.onMessage({guildId:'crew',guild,member,author:user,content:'@everyone I quit',mentions:{everyone:true},delete:async()=>{}});
 const click=id=>({isButton:()=>true,customId:dms[0].payload.components[0].components[0].custom_id,user:{id},inGuild:()=>false,deferUpdate:async()=>{},reply:async()=>{},followUp:async()=>{}});
 await guard.onButton(click(founderA));
 assert(dms.every(m=>m.payload.components[0].components[0].label==='Retry Ban'&&!m.payload.components[0].components[0].disabled));
 await guard.onButton(click(founderB));
 assert.equal(attempts,2);assert(dms.every(m=>m.payload.components[0].components[0].label==='Approved'&&m.payload.components[0].components[0].disabled));
});
