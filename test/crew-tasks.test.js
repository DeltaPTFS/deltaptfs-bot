const test = require('node:test');
const assert = require('node:assert/strict');
const { taskId, deadline, command } = require('../src/crew-tasks');
test('only well-formed DAL task IDs are accepted', () => {
  assert.equal(taskId('DAL-42'),'42');
  assert.equal(taskId('dal-1'),'1');
  for(const input of ['DAL-0','DAL--1','DAL-1 OR 1=1','42','DAL-9999999999999999']) assert.equal(taskId(input),null);
});
test('deadlines require a future instant and explicit offset',()=>{
  assert.equal(deadline('2099-01-01T12:00-05:00').toISOString(),'2099-01-01T17:00:00.000Z');
  assert.equal(deadline('2099-01-01T12:00'),null);
  assert.equal(deadline('2000-01-01T12:00Z'),null);
  assert.equal(deadline('not a date'),null);
});
test('task command registers all expected subcommands',()=>{
  const names=command.toJSON().options.map(x=>x.name);
  assert.deepEqual(names,['assign','assign-role','edit','extend','reassign','cancel','complete','remind','list','panel','history','view','review']);
});

test('role assignments require a department role',()=>{
  const sub=command.toJSON().options.find(x=>x.name==='assign-role');
  assert.equal(sub.options.find(x=>x.name==='role').required,true);
});
