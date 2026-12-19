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
test('webhook creation removes webhook, but both founders must vote for ban',async()=>{
 const bans=[],dms=[],logs=[],timeouts=[];let deleted=0;
 const guild={id:'crew',ownerId:'owner',fetchWebhooks:async()=>new Map([['hook',{channelId:'c',delete:async()=>deleted++}]]),channels:{cache:new Map()},members:{fetch:async()=>({moderatable:true,user:{bot:false},timeout:async duration=>timeouts.push(duration)}),ban:async(id,opts)=>bans.push([id,opts.deleteMessageSeconds])}};
 const client={user:{id:'bot'},users:{fetch:async id=>({send:async payload=>{const m={id,payload,edit:async p=>{m.payload=p}};dms.push(m);return m}})}};
 const guard=createWebhookGuard({client,guildId:'crew',auditType:50,logEvent:async(g,t,s)=>logs.push(t+' '+s),logger:{warn(){}}});
 await guard.onAudit({id:'1',action:50,targetId:'hook',executorId:'raider'},guild);
 assert.equal(deleted,1);assert.equal(bans.length,0);assert.equal(dms.length,2);assert.deepEqual(timeouts,[86400000]);
 const click=(id)=>({isButton:()=>true,customId:'raid-webhook:1:yes',user:{id,tag:id},inGuild:()=>false,deferUpdate:async()=>{},reply:async()=>{},followUp:async()=>{}});
 await guard.onButton(click(founderA));await guard.onButton(click(founderA));assert.equal(bans.length,0);
 assert(dms.every(m=>m.payload.components[0].components[0].label==='Approved (1/2)'));
 await guard.onButton(click(founderB));assert.deepEqual(bans,[['raider',604800]]);assert(logs.some(l=>l.includes('Approved by '+founderA)));assert(logs.some(l=>l.includes('Approved by '+founderB)));
});

test('confirmed webhook spam is batched by channel',async()=>{
 const bulk=[],individual=[];
 const channel={id:'channel',bulkDelete:async ids=>{bulk.push(ids);}};
 const guard=createWebhookGuard({client:{},guildId:'crew',auditType:50,logger:{warn(){}}});
 await Promise.all([1,2,3].map(i=>guard.onMessage({id:String(i),guildId:'crew',webhookId:'bad',author:{id:'hook'},channel,createdTimestamp:Date.now(),delete:async()=>individual.push(i)})));
 assert.deepEqual(bulk,[['1','2','3']]);assert.deepEqual(individual,[]);
});
