import test from 'node:test';
import assert from 'node:assert/strict';
import {apiUrl,composeItems,dueAt,runBlizzardCollection,validateFeedDocument} from '../scripts/blizzard/collector.mjs';
import {markets,collectibleMarkets,marketById} from '../lib/blizzard/markets.mjs';
const market=marketById('forever.normal.alliance.eu'),now=Date.parse('2026-11-22T18:30:00Z'),at=now-7*60000;
const reply=(body,status=200,headers={})=>new Response(status===304?null:JSON.stringify(body),{status,headers:{'Content-Type':'application/json',...headers}});
const document=(kind,rows,house=market)=>({_links:{self:{href:apiUrl(house,kind)}},...kind==='auction'?{id:house.houseId,ruleset:{id:2}}:{},auctions:rows});
test('registry retains unsupported scopes and collects each of 36 physical houses once',()=>{
 assert.equal(markets.length,54);assert.equal(collectibleMarkets.length,36);assert.equal(new Set(collectibleMarkets.map(x=>x.physicalKey)).size,36);
 assert.equal(collectibleMarkets.filter(x=>x.faction==='neutral').length,12);
 assert.equal(marketById('forever.normal.alliance.cn').available,false);
 assert.notEqual(marketById('forever.normal.alliance.kr').physicalKey,marketById('forever.normal.alliance.tw').physicalKey);
 assert.equal(marketById('forever.rp.alliance.eu').evidenceStatus,'inferred');
});
test('poll phase follows source time while stale data backs off without implying new scans',()=>{
 assert.equal(dueAt({sourceAt:at,lastCheckedAt:now},now),at+3600000+60000);
 assert.equal(dueAt({sourceAt:now-4*3600000,lastCheckedAt:now},now),now+15*60000);
 assert.equal(dueAt({retryNotBefore:now+60000},now),now+60000);
});
test('feed identity rejects wrong region and house; verified empty documents do not invent item stock',()=>{
 assert.throws(()=>validateFeedDocument({...document('auction',[]),id:114},market,'auction',apiUrl(market,'auction')),/house_identity/);
 assert.throws(()=>validateFeedDocument({...document('auction',[]),name:'Horde Auction House'},market,'auction',apiUrl(market,'auction')),/house_faction/);
 assert.throws(()=>validateFeedDocument({_links:{self:{href:apiUrl(market,'commodity').replace('eu.api','us.api')}}},market,'commodity',apiUrl(market,'commodity')),/identity/);
 const empty=document('auction',[]);delete empty.auctions;assert.deepEqual(validateFeedDocument(empty,market,'auction',apiUrl(market,'auction')),[]);
 const row=composeItems([7],[])[0];assert.equal(row.status,'INDISPONIBLE');assert.equal(row.quantity,null);assert.equal(row.min,null);
});
test('an item present in both source feeds is withheld rather than double counted',()=>{
 const row={id:7,observed:true,min:100,weightedMedian:100,weightedMean:100,totalQuantity:2,totalAuctions:2,pricedQuantity:2,warnings:[]};
 const feeds=['auction','commodity'].map(kind=>({meta:{kind,at},metrics:{basket:[row]}}));
 const item=composeItems([7],feeds)[0];assert.equal(item.quantity,null);assert.deepEqual(item.warnings,['cross_feed_overlap']);
});
function transport({market=marketById('forever.normal.alliance.eu'),status=200,scope=market.namespace,cache=null,collectionBasket,collectionStatus=[],cookingPilot,failCategory=null,collectionArchive=true,commitFailures=0,commitBeforeError=false,archiveFailure=false,auctionRows=[{id:1,item:{id:7},quantity:1,buyout:100}]}={}){
 if(cookingPilot===undefined)cookingPilot={basketVersion:collectionBasket?.version??'test-basket',itemIds:[7,8]};
 if(collectionBasket===undefined)collectionBasket={version:cookingPilot?.basketVersion??'test-basket',itemCount:cookingPilot?.itemIds.length??2,categories:[{id:'materials',itemIds:[...new Set(cookingPilot?.itemIds??[7,8])]}],partBytes:65536};
 let saved=null,external=0,failures=0,accessCalls=0;const requests=[],staged=new Map();
 const fetchFn=async(url,options={})=>{
  requests.push([String(url),options]);const u=new URL(url);
  if(u.origin==='https://mana-mechanica.com'){
   if(u.pathname==='/api/blizzard/config'&&u.searchParams.has('readback'))return reply({market:market.id,provider:'Blizzard',basketVersion:saved?.basketVersion,retrievedAt:now,collection:{uploadId:saved?.uploadId,categories:collectionBasket?.categories?.map(({id,itemIds})=>({id,itemCount:itemIds.length}))},states:saved?.items.map(x=>({id:x.id}))??[]});
   if(u.pathname==='/api/blizzard/config')return reply(u.searchParams.has('market')?{cache,cookingPilot}:{itemIds:[7,8],basketVersion:'test-basket',markets:[market],collectionStatus,collectionBasket,collectionArchive});
   if(u.pathname==='/api/blizzard/archive'){
    const body=JSON.parse(options.body);
    if(body.action==='save'){
     const fault=typeof archiveFailure==='function'?archiveFailure():archiveFailure;
     if(fault==='transport')throw new Error('simulated connection loss');
     if(fault==='invalid_json')return new Response('{invalid-json',{status:200});
     if(fault==='unconfirmed')return reply({archived:false});
     if(fault==='empty')return reply(null);
     if(fault==='unauthorized')return reply({error:'archive_forbidden'},403);
     return fault?reply({error:'archive_unavailable'},503):reply({archived:true});
    }
    return reply({replayed:0,inserted:0,expired:0});
   }
   if(u.pathname==='/api/blizzard/access'){accessCalls++;return reply({accessToken:'ephemeral-test-token'});}
   if(u.pathname==='/api/blizzard/ingest'){const body=JSON.parse(options.body);if(body.error){failures++;return reply({recordedFailure:true});}
    if(body.action==='stage'){
     if(body.category===failCategory){failCategory=null;return reply({error:'storage_transient'},503);}
     staged.set(body.category+':'+body.part,body);
     return reply({staged:true});
    }
    const value=body.action==='commit'?{...body,items:[...staged.values()].flatMap(part=>part.items)}:body;
    if(body.action==='commit'&&commitFailures>0){
     commitFailures--;
     if(commitBeforeError)saved=value;
     return reply({error:'storage_transient',reason:'timeout',step:'write_transaction'},503);
    }
    saved=value;
    return reply({unchanged:false,newScans:2});}
   if(u.pathname==='/api/tensions')return reply({market:market.id,provider:'Blizzard',calculatedAt:now,collection:{lastCheckedAt:now},states:saved.items.map(x=>({id:x.id}))});
   throw Error('Unknown fixture path');
  }
  external++;if(status!==200)return reply(null,status);
  const kind=u.pathname.endsWith('/commodities')?'commodity':'auction';
  return reply(document(kind,kind==='auction'?auctionRows:[{id:2,item:{id:8},quantity:3,unit_price:201}],market),200,{'battlenet-namespace':scope,'battlenet-schema':'auctions','last-modified':new Date(at).toUTCString(),'cache-control':'public, max-age=86400'});
 };
 return {fetchFn,requests,get saved(){return saved;},get external(){return external;},get failures(){return failures;},get accessCalls(){return accessCalls;}};
}
const opts=fixture=>({applicationToken:'1'.repeat(64),fetchFn:fixture.fetchFn,now:()=>now,sleep:async()=>{},only:market.id,force:true});
test('real-shape fixture calculates, ingests and verifies both feeds with independent timestamps',async()=>{
 const f=transport(),r=await runBlizzardCollection(opts(f));assert.equal(r.summary.complete,true);assert.equal(r.summary.pricedItems,2);assert.equal(f.external,2);
 assert.equal(f.saved.items.find(x=>x.id===8).median,201);assert.equal(f.saved.items.find(x=>x.id===8).quantity,3);
 assert.ok(f.requests.filter(([u])=>u.includes('api.blizzard.com')).every(([,o])=>o.headers['Cache-Control']==='no-cache'));
 assert.ok(!JSON.stringify(r).includes('ephemeral-test-token'));
});
test('namespace mismatch records a technical failure and never ingests prices',async()=>{
 const f=transport({scope:'dynamic-forever-us'}),r=await runBlizzardCollection(opts(f));assert.equal(r.summary.complete,false);assert.equal(f.saved,null);assert.equal(f.failures,1);
});
test('not-modified without local original data is never treated as new prices',async()=>{
 const f=transport({status:304}),r=await runBlizzardCollection(opts(f));assert.equal(r.summary.complete,false);assert.equal(f.saved,null);assert.equal(r.results[0].code,'not_modified_without_cached_snapshot');
});
test('304 reuses the original item values and original source time',async()=>{
 const cache={basketVersion:'test-basket',feeds:['auction','commodity'].map(kind=>({kind,at,sha256:'a'.repeat(64),url:apiUrl(market,kind),status:200,retrievedAt:now-60000})),items:[{id:7,feed:'auction',at,min:100,median:100,mean:100,quantity:1,auctions:1,pricedQuantity:1,status:'OK',warnings:[]},{id:8,feed:'commodity',at,min:201,median:201,mean:201,quantity:3,auctions:1,pricedQuantity:3,status:'OK',warnings:[]}]};
 const f=transport({status:304,cache}),r=await runBlizzardCollection(opts(f));assert.equal(r.summary.complete,true);assert.equal(f.saved.items[0].at,at);assert.equal(f.saved.items[0].median,100);assert.ok(f.saved.feeds.every(x=>x.status===304));
});
test('a scheduler check before the source phase performs no OAuth or provider call',async()=>{
 const f=transport({collectionStatus:[{market:market.id,sourceAt:at,lastCheckedAt:now}]}),r=await runBlizzardCollection({...opts(f),force:false});assert.equal(r.summary.dueMarkets,0);assert.equal(f.accessCalls,0);assert.equal(f.external,0);
});
test('a withheld cross-feed conflict cannot be reconstructed from a composed 304 cache',async()=>{
 const cache={basketVersion:'test-basket',feeds:['auction','commodity'].map(kind=>({kind,at,sha256:'a'.repeat(64),url:apiUrl(market,kind)})),items:[{id:7,feed:null,at:null,min:null,median:null,mean:null,quantity:null,auctions:null,status:'INDISPONIBLE',warnings:['cross_feed_overlap']}]};
 const f=transport({status:304,cache}),r=await runBlizzardCollection(opts(f));
 assert.equal(r.summary.complete,false);assert.equal(f.saved,null);
 const sent=f.requests.find(([url])=>url.includes('api.blizzard.com'))[1].headers;
 assert.equal(sent['If-Modified-Since'],undefined);assert.equal(sent['If-None-Match'],undefined);
});
test('a changed basket invalidates conditional cache validators and recomputes all items',async()=>{
 const cache={basketVersion:'old-basket',feeds:['auction','commodity'].map(kind=>({kind,at,sha256:'a'.repeat(64),url:apiUrl(market,kind)})),items:[]};
 const f=transport({cache}),r=await runBlizzardCollection(opts(f));assert.equal(r.summary.complete,true);assert.equal(f.saved.items.length,2);
 for(const [,options] of f.requests.filter(([url])=>url.includes('api.blizzard.com'))){assert.equal(options.headers['If-Modified-Since'],undefined);assert.equal(options.headers['If-None-Match'],undefined);}
});

test('conflicting listing identities identify the failed feed and prevent partial price writes',async()=>{
 const auctionRows=[{id:1,item:{id:7},quantity:1,buyout:100},{id:1,item:{id:7},quantity:1,buyout:200}];
 const fixture=transport({auctionRows});
 const {summary,results}=await runBlizzardCollection(opts(fixture));
 assert.equal(summary.complete,false);
 assert.equal(results[0].code,'conflicting_listing_identity');
 assert.equal(results[0].feed,'auction');
 assert.equal(fixture.saved,null);
 assert.equal(fixture.failures,1);
});

const {nearDeadline}=await import('../scripts/blizzard/collector.mjs');
{
 const now=Date.now(),h=3600000,m=60000,rows=[{id:'early'},{id:'near'},{id:'later'},{id:'blocked'}];
 const status=new Map([['early',{sourceAt:now-2*h}],['near',{sourceAt:now-h+3*m}],['later',{sourceAt:now-h+8*m}],['blocked',{sourceAt:now-h,retryNotBefore:now+30*m}]]);
 assert.equal(nearDeadline(rows,status,now),now+9*m);
 assert.equal(nearDeadline([rows[0],rows[3]],status,now),null);
}

const {collectWithRetries} = await import('../scripts/blizzard/retry-watchlist.mjs');
const usAlliance = 'forever.pvp.alliance.us', usHorde = 'forever.pvp.horde.us';
const euAlliance = 'forever.normal.alliance.eu';
async function simulateRetries(passes, options = {}) {
  const delays = [], scopes = [], events = [];
  let clock = now;
  const outcome = await collectWithRetries({...options, log: event => events.push(event)}, {
    now: () => clock,
    sleep: async ms => { delays.push(ms); clock += ms; },
    collect: async ({retryMarkets, force}) => {
      const pass = passes[scopes.length];
      scopes.push({markets: retryMarkets ? [...retryMarkets].sort() : null, force});
      if (pass instanceof Error) throw pass;
      const {failed = [], passed = [], retryAt, nextCheckAt = null} = pass;
      return {summary: {complete: failed.length === 0}, nextCheckAt, pendingMarkets: failed,
        results: [...passed.map(market => ({market, verifiedReadback: true})),
          ...failed.map(market => ({market, verifiedReadback: false, retryAt}))]};
    }
  });
  return {outcome, scopes, delays, events};
}
test('a recovered house is retried after exactly 15 minutes and successful houses are left alone', async () => {
  const {outcome, delays, scopes} = await simulateRetries([
    {failed: [usAlliance], passed: [euAlliance], nextCheckAt: now + 60_000}, {passed: [usAlliance]}
  ]);
  assert.deepEqual(delays, [900_000]);
  assert.deepEqual(scopes, [{markets: null, force: false}, {markets: [usAlliance], force: true}]);
  assert.deepEqual(outcome, {alert: false, summary: {complete: true}, nextCheckAt: now + 60_000});
});
test('two factions of one server still finish quietly after two targeted retries', async () => {
  const {outcome, delays} = await simulateRetries(Array(3).fill({failed: [usAlliance, usHorde]}));
  assert.deepEqual(delays, [900_000, 900_000]);
  assert.equal(outcome.alert, false);
  assert.equal(outcome.summary.complete, false);
});
test('two distinct servers failing three times escalate only after the last retry', async () => {
  const {outcome, delays, events} = await simulateRetries(Array(3).fill({failed: [usAlliance, euAlliance]}));
  assert.deepEqual(delays, [900_000, 900_000]);
  assert.equal(outcome.alert, true);
  assert.equal(events.filter(event => event.alert).length, 1);
});
test('if one server recovers on the third pass the incident stays below the alert threshold', async () => {
  const failBoth = {failed: [usAlliance, euAlliance]};
  const {outcome} = await simulateRetries([failBoth, failBoth, {failed: [usAlliance], passed: [euAlliance]}]);
  assert.equal(outcome.alert, false);
});
test('a global preflight failure must persist through three attempts and cover more than one server', async () => {
  const down = Array(3).fill(new Error('global access unavailable'));
  assert.equal((await simulateRetries(down)).outcome.alert, true);
  assert.equal((await simulateRetries(down, {only: usAlliance})).outcome.alert, false);
  assert.equal((await simulateRetries([down[0], {passed: [euAlliance]}])).outcome.alert, false);
});
test('a provider deadline beyond the next retry is respected and the incident remains visible', async () => {
  const {outcome, delays} = await simulateRetries([{failed: [usAlliance], retryAt: now + 3600_000}]);
  assert.equal(outcome.summary.complete, false);
  assert.equal(outcome.alert, false);
  assert.deepEqual(delays, []);
});
test('healthy collections keep the near-deadline follow-up and do not start a retry timer', async () => {
  const {outcome, delays} = await simulateRetries([{passed: [euAlliance], nextCheckAt: now + 60_000}]);
  assert.equal(outcome.nextCheckAt, now + 60_000);
  assert.deepEqual(delays, []);
});

test('cooking extends the basket in one source read per feed and rejects duplicate or truncated baskets',async()=>{
 const cookingPilot={basketVersion:'test-cooking',itemIds:[7,8,21099]};
 const f=transport({cookingPilot}), result=await runBlizzardCollection(opts(f));
 assert.equal(result.summary.complete,true);
 assert.equal(f.external,2);
 assert.equal(f.saved.basketVersion,'test-cooking');
 assert.deepEqual(f.saved.items.map(i=>i.id),[7,8,21099]);
 assert.equal(f.saved.items.at(-1).status,'INDISPONIBLE');
 assert.equal(result.results[0].expectedItems,3);
 for(const itemIds of [[7,7,8],[7,21099]]){
  const bad=transport({cookingPilot:{...cookingPilot,itemIds}});
  const failed=await runBlizzardCollection(opts(bad));
  assert.equal(failed.summary.complete,false);
  assert.equal(bad.external,0);
 }
});

test('each available house uses the advertised basket before accepting a readback',async()=>{
 const cookingPilot={basketVersion:'test-cooking',itemIds:[7,8,21099]};
 const collectionBasket={version:cookingPilot.basketVersion,itemCount:3,categories:[{id:'materials',itemIds:cookingPilot.itemIds}],partBytes:65536};
 for(const market of collectibleMarkets){
  const fixture=transport({market,cookingPilot,collectionBasket});
  const result=await runBlizzardCollection({...opts(fixture),only:market.id});
  assert.equal(result.summary.complete,true,market.id);
  assert.equal(result.summary.expectedItems,3);
  assert.equal(result.results[0].market,market.id);
  assert.equal(result.results[0].notListed,1);
  assert.deepEqual(fixture.saved.items.map(item=>item.id),cookingPilot.itemIds);
  assert.equal(fixture.external,2);
 }
 for(const scoped of [null,{...cookingPilot,basketVersion:'old'},{...cookingPilot,itemIds:[7,8]}]){
  const fixture=transport({cookingPilot:scoped,collectionBasket});
  const result=await runBlizzardCollection(opts(fixture));
  assert.equal(result.results[0].code,'invalid_published_basket');
  assert.equal(fixture.external,0);
 }
});

const {hourlyBatches, runHourlyBatches} = await import('../scripts/blizzard/hourly-batches.mjs');

test('hourly phases cover each available physical house once with normal Alliance EU first', () => {
  const batches = hourlyBatches();
  assert.deepEqual(batches.map(b => b.start), [24,28,32,36,43,48]);
  assert.deepEqual(batches.map(b => b.ids.length), [6,6,6,6,6,6]);
  assert.equal(batches[0].ids[0], 'forever.normal.alliance.eu');
  assert.deepEqual(batches.flatMap(b => b.ids).sort(), collectibleMarkets.map(m => m.id).sort());
});

async function simulateHour(failing, {start = 17, blocked = false, unchanged = false} = {}) {
  const minute = 60_000;
  const hour = Date.UTC(2026, 10, 28, 12);
  let clock = hour + start * minute;
  const timers = [], calls = [], events = [];
  const outcome = runHourlyBatches({log: row => events.push(row)}, {
    now: () => clock,
    sleep: delay => new Promise(resolve => timers.push({at: clock + delay, resolve})),
    collect: async ({scope, retryMarkets}) => {
      const ids = [...(retryMarkets ?? scope)];
      calls.push({minute: (clock - hour) / minute, ids});
      if (blocked) throw new Error('site unavailable');
      const pendingMarkets = ids.filter(id => failing.includes(id));
      return {results: ids.map(market => ({market, verifiedReadback: !failing.includes(market),
        unchanged, sourceTimes: [{at: hour - 40 * minute}]})),
        pendingMarkets, summary: {complete: !pendingMarkets.length}};
    }
  });
  for (;;) {
    await new Promise(resolve => setImmediate(resolve));
    if (!timers.length) break;
    timers.sort((a,b) => a.at - b.at);
    const timer = timers.shift();
    clock = timer.at;
    timer.resolve();
  }
  return {calls, events, outcome: await outcome};
}

test('retries wait fifteen minutes without blocking later phases; final alert combines servers across batches', async () => {
  const ids = ['forever.normal.alliance.eu','forever.pvp.horde.us'];
  const {calls, events, outcome} = await simulateHour(ids);
  assert.deepEqual(calls.filter(c => c.ids.includes(ids[0])).map(c => c.minute), [24,39,54]);
  assert.deepEqual(calls.filter(c => c.ids.includes(ids[1])).map(c => c.minute), [32,47,62]);
  assert.equal(calls.find(c => c.ids[0].endsWith('.tw')).minute, 48);
  assert.equal(outcome.alert, true);
  assert.equal(events.filter(e => e.alert === true).length, 1);
});

test('late starts drain overdue phases; isolated failures stay quiet and global outages alert', async () => {
  const {calls, outcome} = await simulateHour(['forever.normal.alliance.eu','forever.normal.horde.eu'], {start:51});
  assert.deepEqual(calls.slice(0,6).map(c => c.minute), Array(6).fill(51));
  assert.equal(outcome.alert, false);
  assert.equal((await simulateHour([], {blocked:true})).outcome.alert, true);
});

test('an unchanged older source has at most one extra check in its phase', async () => {
  const {calls} = await simulateHour([], {unchanged:true});
  assert.deepEqual(calls.filter(c => c.ids.includes('forever.normal.alliance.eu')).map(c => c.minute), [24,29]);
});

test('scoped catch-up honors source deadlines and never forces a provider hold', async () => {
  const scope = new Set([market.id]), slotStart = Math.floor(now / 3600000) * 3600000;
  const sourceAt = now - 58 * 60000;
  const f = transport({collectionStatus:[{market:market.id,sourceAt}]});
  const result = await runBlizzardCollection({...opts(f), force:false, scope, slotStart});
  assert.deepEqual(result.upcoming, [{id:market.id,at:sourceAt + 61 * 60000}]);
  const held = transport({collectionStatus:[{market:market.id,retryNotBefore:now+3600000}]});
  const retry = await runBlizzardCollection({...opts(held),scope,retryMarkets:scope,slotStart});
  assert.deepEqual(retry.deferredMarkets,[market.id]);
  assert.equal(held.external,0);
});

test('a temporary category failure resumes only missing parts without downloading the house again',async()=>{
 const categories=[{id:'materials',itemIds:[7]},{id:'consumables',itemIds:[8]}];
 const collectionBasket={version:'expanded',itemCount:2,categories,partBytes:65536};
 const cookingPilot={basketVersion:'expanded',itemIds:[7,8]};
 const fixture=transport({collectionBasket,cookingPilot,failCategory:'consumables'});
 const result=await collectWithRetries(opts(fixture),{now:()=>now,sleep:async()=>{}});
 assert.equal(result.summary.complete,true);
 assert.equal(fixture.external,2);
 assert.equal(fixture.failures,1);
 const uploads=fixture.requests.filter(([url])=>url.endsWith('/ingest')).map(([,request])=>JSON.parse(request.body));
 assert.deepEqual(uploads.filter(body=>body.action==='stage').map(body=>body.category),['materials','consumables','consumables']);
 assert.equal(uploads.filter(body=>body.action==='commit').length,1);
 assert.equal(new Set(uploads.filter(body=>body.uploadId).map(body=>body.uploadId)).size,1);
 assert.deepEqual(fixture.saved.items.map(item=>item.id),[7,8]);
});

test('category lots use byte bounds and require every item exactly once',async()=>{
 const {buildCategoryLots}=await import('../scripts/blizzard/category-lots.mjs');
 const items=Array.from({length:674},(_,index)=>({id:index+1,description:'é'.repeat(80)}));
 const config={categories:[{id:'materials',itemIds:items.map(row=>row.id)}],partBytes:4096};
 const result=buildCategoryLots(config,{market:market.id,basketVersion:'test',feeds:[],items});
 assert(result.lots.length>1);
 assert(result.lots.every(lot=>Buffer.byteLength(JSON.stringify(lot.items))<=config.partBytes));
 assert.deepEqual(result.lots.flatMap(lot=>lot.items),items);
 assert.throws(()=>buildCategoryLots({...config,categories:[{id:'materials',itemIds:[1,1]}]},{feeds:[],items}),/invalid_collection_categories/);
});

test('category lots reject duplicate payload IDs before one observation can overwrite another',async()=>{
 const {buildCategoryLots}=await import('../scripts/blizzard/category-lots.mjs');
 const config={categories:[{id:'materials',itemIds:[7,8]}],partBytes:4096};
 for(const items of [[{id:7,min:100},{id:8,min:200},{id:7,min:100}],[{id:7,min:100},{id:8,min:200},{id:7,min:999}]]){
  assert.throws(()=>buildCategoryLots(config,{market:market.id,basketVersion:'test',feeds:[],items}),/invalid_collection_items/);
 }
});

for(const commitBeforeError of [false,true]){
 test('archives before staging and handles a commit 503 with'+(commitBeforeError?' a stored receipt':' a targeted retry'),async()=>{
  const categories=[{id:'materials',itemIds:[7]},{id:'consumables',itemIds:[8]}];
  const collectionBasket={version:'expanded',itemCount:2,categories,partBytes:65536};
  const cookingPilot={basketVersion:'expanded',itemIds:[7,8]};
  const f=transport({collectionBasket,cookingPilot,collectionArchive:true,commitFailures:1,commitBeforeError});
  const sleeps=[],events=[];
  const r=await runBlizzardCollection({...opts(f),sleep:async ms=>sleeps.push(ms),jitter:()=>0,log:e=>events.push(e)});
  assert.equal(r.summary.complete,true);
  assert.deepEqual(sleeps,[5000]);
  assert.equal(f.external,2);
  const actions=f.requests.filter(([,request])=>request.body).map(([,request])=>JSON.parse(request.body).action).filter(Boolean);
  assert.deepEqual(actions,commitBeforeError?['save','stage','stage','commit','replay']:['save','stage','stage','commit','commit','replay']);
  assert.equal(Boolean(r.results[0].confirmedAfterError),commitBeforeError);
  assert.equal(r.results[0].archiveSaved,true);
  assert.equal(events.find(x=>x.stage==='commit_retry').storageStep,'write_transaction');
 });
}
const ingestBodies=fixture=>fixture.requests.filter(([url])=>new URL(url).pathname==='/api/blizzard/ingest')
 .map(([,request])=>JSON.parse(request.body));
const archiveBodies=fixture=>fixture.requests.filter(([url])=>new URL(url).pathname==='/api/blizzard/archive')
 .map(([,request])=>JSON.parse(request.body));

for(const [fault,code] of [[true,'archive_unavailable'],['transport','site_transport'],['invalid_json','site_invalid_json'],['unconfirmed','archive_not_confirmed'],['empty','archive_not_confirmed'],['unauthorized','archive_forbidden']]){
 test('unconfirmed R2 backup blocks every price write and retains the capture: '+fault,async()=>{
  const f=transport({archiveFailure:fault}),pendingUploads=new Map();
  const r=await runBlizzardCollection({...opts(f),pendingUploads});
  assert.equal(r.summary.complete,false);
  assert.deepEqual(r.pendingMarkets,[market.id]);
  assert.equal(r.results[0].verifiedReadback,false);
  assert.equal(r.results[0].archivePending,true);
  assert.equal(r.results[0].collectionState,'backup_pending');
  assert.equal(r.results[0].stage,'archive_save');
  assert.equal(r.results[0].code,code);
  assert.equal(f.saved,null);
  assert.equal(ingestBodies(f).filter(body=>!body.error).length,0,'no stage, commit or direct import');
  assert.equal(f.failures,1,'failure telemetry remains separate from observations');
  assert.deepEqual(archiveBodies(f).map(body=>body.action),['save'],'no replay after a failed backup');
  assert.equal(f.requests.some(([url])=>new URL(url).searchParams.has('readback')),false);
  assert.equal(pendingUploads.has(market.id),true);
  assert.notEqual(pendingUploads.get(market.id).upload.archived,true);
  assert.equal(pendingUploads.get(market.id).upload.staged.size,0);
 });
}

test('the targeted retry saves the same pending capture before any price write',async()=>{
 let archiveAttempts=0;
 const f=transport({archiveFailure:()=>archiveAttempts++===0});
 const delays=[],result=await collectWithRetries(opts(f),{now:()=>now,sleep:async ms=>delays.push(ms)});
 assert.equal(result.summary.complete,true);
 assert.equal(f.external,2,'no provider redownload while the pending capture is retained');
 assert.deepEqual(delays,[900000]);
 const saves=archiveBodies(f).filter(body=>body.action==='save');
 assert.equal(saves.length,2);
 assert.deepEqual(saves[0],saves[1]);
 assert.equal(ingestBodies(f).filter(body=>body.action==='commit').length,1);
 const actions=f.requests.filter(([,request])=>request.body).map(([,request])=>JSON.parse(request.body)).filter(body=>!body.error).map(body=>body.action).filter(Boolean);
 assert.deepEqual(actions,['save','save','stage','commit','replay']);
 assert.equal(f.saved.archived,true);
 assert.equal(f.saved.retrievedAt,saves[0].retrievedAt);
 assert.deepEqual(f.saved.feeds,saves[0].feeds);
});

test('a truthy pending archive flag is not accepted as a confirmed R2 backup',async()=>{
 for(const flag of ['true',1]){
  const f=transport({archiveFailure:true}),pendingUploads=new Map();
  await runBlizzardCollection({...opts(f),pendingUploads});
  pendingUploads.get(market.id).upload.archived=flag;
  const result=await runBlizzardCollection({...opts(f),pendingUploads});
  assert.equal(result.summary.complete,false);
  assert.equal(result.results[0].collectionState,'backup_pending');
  assert.equal(archiveBodies(f).filter(body=>body.action==='save').length,2,'a new confirmation was requested');
  assert.equal(ingestBodies(f).filter(body=>!body.error).length,0);
 }
});

for(const archiveConfig of ['disabled','missing']){
 test('a '+archiveConfig+' archive configuration cannot silently enable D1 imports',async()=>{
  const f=transport({collectionArchive:false});
  const fetchFn=async(url,options)=>{
   const response=await f.fetchFn(url,options);
   if(archiveConfig==='missing'&&new URL(url).pathname==='/api/blizzard/config'){
    const body=await response.json();delete body.collectionArchive;return reply(body);
   }
   return response;
  };
  const r=await runBlizzardCollection({...opts(f),fetchFn});
  assert.equal(r.summary.complete,false);
  assert.equal(r.results[0].code,'collection_archive_required');
  assert.equal(f.external,0);
  assert.equal(f.saved,null);
  assert.equal(ingestBodies(f).filter(body=>!body.error).length,0);
 });
}

test('legacy configurations without category lots cannot use the direct ingest bypass',async()=>{
 const f=transport({collectionBasket:null,cookingPilot:null});
 const r=await runBlizzardCollection(opts(f));
 assert.equal(r.summary.complete,false);
 assert.equal(r.results[0].code,'collection_archive_requires_category_lots');
 assert.equal(f.external,0);
 assert.equal(f.saved,null);
 assert.equal(ingestBodies(f).filter(body=>!body.error).length,0);
});

test('a commit receipt for a different upload never validates the capture',async()=>{
 const f=transport();
 const fetchFn=async(url,options)=>{
  const response=await f.fetchFn(url,options);
  if(new URL(url).searchParams.has('readback')){
   const body=await response.json();body.collection.uploadId='wrong-upload';return reply(body);
  }
  return response;
 };
 const r=await runBlizzardCollection({...opts(f),fetchFn});
 assert.equal(r.summary.complete,false);
 assert.equal(r.results[0].code,'persisted_upload_verification_failed');
 assert.equal(archiveBodies(f).some(body=>body.action==='replay'),false);
});
