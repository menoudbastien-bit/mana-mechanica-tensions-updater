import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {collectibleMarkets,markets} from '../lib/blizzard/markets.mjs';
import {hourlyBatches,currentSlot,runHourlyBatches} from '../scripts/blizzard/hourly-batches.mjs';
import {coverage,expectedBasket,runGuardedHour,readSchedule} from '../scripts/blizzard/hourly-guard.mjs';
import {trigger} from '../scripts/blizzard/check-trigger.mjs';

const minute=60000,hour=60*minute,slot=Date.UTC(2026,11,15,12),late=slot+52*minute;
const pilot='forever.normal.alliance.eu';
const regions={version:'winter',itemCount:900};
function config(){
  const value={provider:'Blizzard',markets,collectionBasketsByRegion:{eu:regions,us:regions},
    collectionBasket:{version:'base',itemCount:896},
    snapshotOnly:{market:pilot,version:'winter+writs',itemCount:1186}};
  value.collectionStatus=collectibleMarkets.map(m=>({market:m.id,sourceAt:slot+3*minute,lastCheckedAt:late,
      basketVersion:expectedBasket(value,m).version,itemCount:expectedBasket(value,m).itemCount,lastError:null}));
  return value;
}
function noCall(){throw Error('Unexpected collection');}

test('all verified receipts suppress a delayed second launch',async()=>{
  const result=await runGuardedHour({}, {now:()=>late,read:async()=>config(),run:noCall});
  assert.equal(result.ran,false);
  assert.equal(result.report.verified,36);
  assert.equal(result.report.wrongBasket.length,0);
});
test('basket expansion and a lost receipt are recovered in isolation',async()=>{
  const data=config(),first=data.collectionStatus.find(r=>r.market===pilot);
  first.itemCount=900;first.basketVersion='winter';
  const missing=data.collectionStatus.pop();
  let included;
  const result=await runGuardedHour({force:true},{now:()=>late,read:async()=>data,run:async options=>{
    assert.equal(options.force,false);
    included=[...options.include];
    data.collectionStatus=config().collectionStatus;
    return {alert:false};
  }});
  assert.deepEqual(included,[pilot,missing.market]);
  assert.equal(result.report.verified,36);
  assert(result.summary.complete);
});
test('a successful 304 counts once but a stale source remains visible',async()=>{
  const data=config();
  data.collectionStatus[0].sourceAt=late-120*minute;
  const report=await runGuardedHour({}, {now:()=>late,read:async()=>data,run:noCall});
  assert.equal(report.ran,false);
  assert.deepEqual(report.report.oldSource,[pilot]);
  assert.deepEqual(report.report.overdue,[]);
});
test('a missing cycle cannot be reported as successful when no request was due',async()=>{
  const data=config();
  for(const row of data.collectionStatus)row.lastCheckedAt-=3*hour;
  const result=await runGuardedHour({}, {now:()=>late,read:async()=>data,run:async()=>({summary:{complete:true},alert:false})});
  assert.equal(result.alert,true);
  assert.equal(result.summary.complete,false);
  assert.equal(result.report.overdue.length,36);
});
test('a late backup keeps the six phases and never repeats an earlier house',async()=>{
  const data=config();
  const calls=[];
  for(const row of data.collectionStatus.filter(r=>/\.(tw|kr)$/.test(r.market)))row.lastCheckedAt-=hour;
  const result=await runGuardedHour({}, {now:()=>late,read:async()=>data,run:options=>runHourlyBatches(options,{
    now:()=>late,sleep:noCall,collect:async({scope})=>{
      calls.push([...scope]);
      const results=[...scope].map(market=>{
        data.collectionStatus.find(row=>row.market===market).lastCheckedAt=late;
        return {market,verifiedReadback:true};
      });
      return {results,pendingMarkets:[],summary:{complete:true}};
    }
  })});
  assert.deepEqual(calls,hourlyBatches().slice(4).map(b=>b.ids));
  assert.equal(result.report.verified,36);
});
test('midnight and seasonal timezone changes use UTC slots only',()=>{
  const midnight=Date.UTC(2026,11,16);
  assert.equal(currentSlot(midnight+16*minute),midnight-hour);
  assert.equal(currentSlot(midnight+17*minute),midnight);
  for(const day of [Date.UTC(2026,2,29),Date.UTC(2026,9,25)])
    assert.equal(new Set(Array.from({length:24},(_,i)=>currentSlot(day+i*hour+23*minute))).size,24);
});
test('one incomplete phase, wrong version and last error are not successful receipts',()=>{
  const data=config();
  data.collectionStatus[0].lastCheckedAt=slot+23*minute;
  data.collectionStatus[1].basketVersion='same-count-old-version';
  data.collectionStatus[2].lastError={status:503};
  assert.equal(coverage(data,slot,late).missing.length,3);
  data.collectionStatus.push(data.collectionStatus[0]);
  assert.throws(()=>coverage(data,slot,late),/registry_mismatch/);
  assert.throws(()=>coverage({...config(),markets:markets.slice(1)},slot,late),/registry_mismatch/);
});
test('public probe reads configuration only, retries transient failures and respects holds',async()=>{
  const requests=[],delays=[];
  const res=await readSchedule({fetchFn:async(url,init)=>{
    requests.push(url);
    assert.equal(init.headers,undefined);
    assert.equal(init.body,undefined);
    return requests.length===1?new Response('',{status:503}):Response.json(config());
  },sleep:async d=>delays.push(d)});
  assert.equal(res.collectionStatus.length,36);
  assert.deepEqual(delays,[5000]);
  assert.deepEqual([...new Set(requests)],['https://mana-mechanica.com/api/blizzard/config']);
  for(const status of [403,429,503])await assert.rejects(readSchedule({
    fetchFn:async()=>new Response('',{status,headers:{'Retry-After':'120'}}),sleep:noCall
  }),/schedule_http/);
});
test('only the current UTC signal, main schedule or main dispatch can open the writer',()=>{
  const input={event:'push',ref:'refs/heads/mm-hourly-clock',signal:'2026-12-15T12:00:00Z\n'};
  assert.equal(trigger(input,late),'collect');
  assert.equal(trigger(input,late+hour),'expired');
  assert.equal(trigger({...input,created:true},late),'test');
  assert.equal(trigger({...input,signal:'probe\n'},late),'probe');
  assert.equal(trigger({...input,signal:input.signal+'anything'},late),'expired');
  for(const ref of ['refs/heads/main','refs/heads/other'])assert.equal(trigger({...input,ref},late),'test');
  for(const event of ['schedule','workflow_dispatch']){
    assert.equal(trigger({event,ref:'refs/heads/main'},late),'collect');
    assert.equal(trigger({...input,event},late),'test');
  }
  const wf=readFileSync('.github/workflows/tensions.yml','utf8');
  assert.match(wf,/branches: \[main, mm-hourly-clock\]/);
  assert.match(wf,/if: steps.trigger.outputs.collect == 'true'/);
  assert.match(wf,/cancel-in-progress: false/);
  assert(!wf.includes('--force'));
  assert.equal(wf.match(/needs.update.outputs.ran == 'true'/g)?.length,2);
});
