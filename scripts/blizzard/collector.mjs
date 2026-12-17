import {buildCategoryLots} from './category-lots.mjs';
import {createHash} from 'node:crypto';
import {markets, marketById, REGION_CONFIG} from '../../lib/blizzard/markets.mjs';
import {ListingMetricsError,summarizeWatchlistListings} from '../../lib/blizzard/listing-metrics.mjs';

export const PROJECT_ID='appgprj_6adf82cdbe1081919f3e44ce1525cd98';
export const SITE_URL='https://mana-mechanica.com';
const HOUR=3600000;
export class CollectionError extends Error {
 constructor(code,status=null,feed=null,retryAt=null){super(code);this.code=code;this.status=status;this.feed=feed;this.retryAt=retryAt;}
}
const validIds=ids=>Array.isArray(ids)&&ids.length>0&&ids.every(id=>Number.isSafeInteger(id)&&id>0)&&new Set(ids).size===ids.length;
const sourceDate=value=>{const t=Date.parse(value);return Number.isFinite(t)?t:null;};
export function dueAt(row,now=Date.now()) {
 if(!row||!Number.isFinite(row.sourceAt))return Number.isFinite(row?.retryNotBefore)?row.retryNotBefore:0;
 const retry=row.retryNotBefore||0;
 // Follow the observed source minute; stale providers back off. Scheduler
 // checks do not create observations or imply five-minute source snapshots.
 const retryGap=now-row.sourceAt>2*HOUR?15*60000:5*60000;
 return Math.max(row.sourceAt+HOUR+60000,(row.lastCheckedAt||0)+retryGap,retry);
}
// GitHub can deliver the next scheduled job after the provider has replaced a snapshot.
export function nearDeadline(rows,status,now){
 const deadlines=rows.map(row=>dueAt(status.get(row.id),now))
  .filter(at=>at>now&&at<=now+12*60000);
 return deadlines.length?Math.max(...deadlines):null;
}
export function apiUrl(market,kind){
 const r=REGION_CONFIG[market.region];
 if(!market.available||!r?.host||!Number.isSafeInteger(market.houseId))throw new CollectionError('unsupported_market');
 return `https://${r.host}/data/wow/ruleset/${market.queryRulesetId}/auctions/${market.houseId}${kind==='commodity'?'/commodities':''}?namespace=${market.namespace}&locale=${r.locale}`;
}
export function validateFeedDocument(body,market,kind,url){
 if(!body||typeof body!=='object'||Array.isArray(body))throw new CollectionError('invalid_feed_document',null,kind);
 const self=body._links?.self?.href;
 let u;try{u=new URL(self);}catch{throw new CollectionError('missing_feed_identity',null,kind);}
 const expected=new URL(url);
 if(u.origin!==expected.origin||u.pathname.replace(/\/$/,'')!==expected.pathname||u.searchParams.get('namespace')!==market.namespace)throw new CollectionError('feed_identity_mismatch',null,kind);
 if(kind==='auction'&&body.id!==market.houseId)throw new CollectionError('house_identity_mismatch',null,kind);
 const englishFaction=({'Alliance Auction House':'alliance','Horde Auction House':'horde','Blackwater Auction House':'neutral'})[body.name];
 if(englishFaction&&englishFaction!==market.faction)throw new CollectionError('house_faction_mismatch',null,kind);
 if(body.faction?.type&&String(body.faction.type).toLowerCase()!==market.faction)throw new CollectionError('house_faction_mismatch',null,kind);
 if(body.ruleset?.id!==undefined&&body.ruleset.id!==market.queryRulesetId)throw new CollectionError('query_ruleset_mismatch',null,kind);
 // Empty Forever houses can omit auctions. This is accepted only after the
 // document identity was validated, and never turns absent item stock into 0.
 if(body.auctions!==undefined&&!Array.isArray(body.auctions))throw new CollectionError('invalid_listings_array',null,kind);
 return body.auctions??[];
}
export function composeItems(ids,feeds){
 return ids.map(id=>{
  const found=feeds.flatMap(feed=>{const row=feed.metrics?.basket.find(x=>x.id===id);return row?.observed?[{feed,row}]:[];});
  if(found.length!==1)return {id,feed:null,at:null,min:null,median:null,mean:null,quantity:null,auctions:null,pricedQuantity:null,status:'INDISPONIBLE',warnings:[found.length?'cross_feed_overlap':'not_listed_in_snapshot']};
  const {feed,row}=found[0];
  const priced=row.min!==null&&row.weightedMedian!==null&&row.weightedMean!==null;
  return {id,feed:feed.meta.kind,at:feed.meta.at,min:priced?row.min:null,median:priced?row.weightedMedian:null,mean:priced?row.weightedMean:null,quantity:row.totalQuantity,auctions:row.totalAuctions,pricedQuantity:row.pricedQuantity,status:priced?'OK':'SANS_PRIX',warnings:row.warnings,meanExact:row.weightedMeanExact,medianExact:row.weightedMedianExact,quantityExact:row.totalQuantityExact,variantCount:row.variantCount,...(priced&&row.priceLevels?{priceLevels:row.priceLevels}:{})};
 });
}
function cachedFeed(cache,kind,ids){
 // The composed cache intentionally withholds cross-feed conflicts. It
 // cannot reconstruct their original per-feed membership: request fresh
 // 200 documents instead of silently removing the conflicting evidence.
 if(cache?.items?.some(row=>row.warnings?.includes('cross_feed_overlap')))return null;
 const meta=cache?.feeds?.find(x=>x.kind===kind);
 if(!meta||!Array.isArray(cache?.items))return null;
 const rows=cache.items.filter(x=>x.feed===kind).map(x=>({id:x.id,observed:true,min:x.min,weightedMedian:x.median,weightedMean:x.mean,totalQuantity:x.quantity,totalAuctions:x.auctions,pricedQuantity:x.pricedQuantity??null,warnings:x.warnings??[],weightedMeanExact:x.meanExact??null,weightedMedianExact:x.medianExact??null,totalQuantityExact:x.quantityExact??null,variantCount:x.variantCount??null,priceLevels:x.priceLevels}));
 if(rows.some(x=>!ids.includes(x.id)))throw new CollectionError('cached_basket_mismatch');
 return {meta,metrics:{basket:rows}};
}
async function siteJson(path,{fetchFn,headers,method='GET',body}){
 let r;try{r=await fetchFn(SITE_URL+path,{method,redirect:'error',headers:{...headers,...body?{'Content-Type':'application/json'}:{}},...body?{body:JSON.stringify(body)}:{},signal:AbortSignal.timeout(120000)});}catch{throw new CollectionError('site_transport');}
 if(!r.ok){
  let response;
  try{response=await r.json();}catch{}
  const safe=value=>typeof value==='string'&&/^[a-z0-9_]{1,80}$/.test(value)?value:null;
  const error=new CollectionError(safe(response?.error)??'site_http',r.status);
  error.storageReason=safe(response?.reason);
  error.storageStep=safe(response?.step);
  const retryAfter=r.headers.get('retry-after');
  if(retryAfter)error.retryAfter=Number.isFinite(Number(retryAfter))?Number(retryAfter)*1000:Date.parse(retryAfter);
  throw error;
 }
 try{return await r.json();}catch{throw new CollectionError('site_invalid_json');}
}
function technicalDetails(error){
 return {code:error?.code??'unexpected_collection_error',status:error?.status??null,
  storageReason:error?.storageReason??null,storageStep:error?.storageStep??null};
}

async function configWithFallback(path,context,log){
 try{return await siteJson(path,context);}
 catch(error){
  if(error?.status!==503)throw error;
  const config=await siteJson(path+(path.includes('?')?'&':'?')+'basket=1',context);
  if(!config.collectionArchive)throw error;
  log({stage:'config_without_d1',...technicalDetails(error)});
  return config;
 }
}

async function commitWithShortRetries({commit,readReceipt,uploadId,market,log,now,sleep,jitter,budget}){
 const waits=[5000,20000];
 const start=now();
 for(let attempt=0;;attempt++){
  try{return {saved:await commit()};}
  catch(error){
   if(error?.status!==503||attempt>=waits.length||budget.remaining<=0)throw error;
   const delay=waits[attempt]+Math.floor(jitter()*1000);
   // Let the normal 15-minute retry handle longer service deadlines.
   const retryAfter=error.retryAfter>1e10?error.retryAfter-now():error.retryAfter;
   if(retryAfter>delay)throw error;
   budget.remaining--;
   log({market,stage:'commit_retry',attempt:attempt+1,delayMs:delay,durationMs:now()-start,...technicalDetails(error)});
   await sleep(delay);
   let read;
   try{read=await readReceipt();}
   catch(receiptError){if(receiptError?.status!==503&&receiptError?.code!=='site_transport')throw receiptError;}
   if(read?.collection?.uploadId===uploadId){
    return {saved:{unchanged:true,newScans:0},read,confirmedAfterError:true};
   }
  }
 }
}

// One normal UTC slot, one house, no source requests or persistence for the probe.
const probeSlot=Date.parse('2026-12-17T22:00:00Z');
let probeUsed=false;
async function downloadFeed(market,kind,{fetchFn,token,cache,ids,depthIds,now,sleep,qualifying}){
 const url=apiUrl(market,kind),previous=cachedFeed(cache,kind,ids);
 const headers={Authorization:'Bearer '+token,'Cache-Control':'no-cache',Accept:'application/json'};
 if(previous?.meta.etag)headers['If-None-Match']=previous.meta.etag;
 else if(previous?.meta.at)headers['If-Modified-Since']=new Date(previous.meta.at).toUTCString();
 let response;
 for(let attempt=0;attempt<2;attempt++){
  try{response=await fetchFn(url,{redirect:'error',headers,signal:AbortSignal.timeout(60000)});}catch{if(attempt)throw new CollectionError('provider_transport',null,kind);await sleep(2000);continue;}
  const header=response.headers.get('Retry-After'),delay=header?(Number.isFinite(Number(header))?Number(header)*1000:Date.parse(header)-now()):2000;
  if(response.status>=500&&!attempt&&Number.isFinite(delay)&&delay<=20000){await sleep(Math.max(0,delay));continue;}
  break;
 }
 const receivedAt=now();
 if(response.status===304){
  if(!previous)throw new CollectionError('not_modified_without_cached_snapshot',304,kind);
  return {...previous,meta:{...previous.meta,status:304,retrievedAt:receivedAt}};
 }
 if(!response.ok){const h=response.headers.get('Retry-After');const retryAt=h?(Number.isFinite(Number(h))?receivedAt+Number(h)*1000:Date.parse(h)):null;throw new CollectionError('provider_http',response.status,kind,Number.isFinite(retryAt)?retryAt:null);}
 if(response.headers.get('battlenet-namespace')!==market.namespace||response.headers.get('battlenet-schema')!=='auctions')throw new CollectionError('provider_response_scope',response.status,kind);
 const at=sourceDate(response.headers.get('last-modified'));
 if(at===null||at>receivedAt+300000||at<Date.parse('2026-11-05T00:00:00Z')||previous&&at<previous.meta.at)throw new CollectionError('provider_timestamp_invalid',response.status,kind);
 let text;try{text=await response.text();}catch{throw new CollectionError('provider_body_transport',response.status,kind);}
 let body;try{body=JSON.parse(text);}catch{throw new CollectionError('provider_invalid_json',response.status,kind);}
 const sha256=createHash('sha256').update(text).digest('hex');text=null;
 const rows=validateFeedDocument(body,market,kind,url);
 let metrics;
 try{metrics=summarizeWatchlistListings(rows,{kind,itemIds:ids,depthIds});}
 catch(error){
  const code=error instanceof ListingMetricsError?error.code:'listing_metrics_error';
  throw new CollectionError(code,response.status,kind);
 }
 // Temporary EU 111 qualification, separately computed and never in the upload.
 let probe;
 if(qualifying&&response.status===200&&!response.headers.has('content-range')&&
    market.id==='forever.normal.alliance.eu'&&ids.length===1186&&
    receivedAt>=probeSlot+24*60000&&receivedAt<probeSlot+HOUR){
  try{probe=(await import('./ultimate-probe.mjs')).sample(rows,kind);}catch{}
 }
 body=null;
 return {...(probe?{probe}:{}),meta:{kind,status:200,at,retrievedAt:receivedAt,url,sha256,etag:response.headers.get('etag'),cacheControl:response.headers.get('cache-control'),date:response.headers.get('date'),age:response.headers.get('age'),expires:response.headers.get('expires'),sourceTimeHeader:response.headers.get('last-modified')},metrics};
}
export async function runBlizzardCollection({applicationToken,siteAccessToken,fetchFn=fetch,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),log=()=>{},only,scope,slotStart,retryMarkets,force=false,pendingUploads=new Map(),shortRetries={remaining:4},jitter=Math.random}={}){
 if(typeof applicationToken!=='string'||!/^[a-f0-9]{64}$/.test(applicationToken))throw new CollectionError('invalid_application_access');
 const headers={Authorization:'Bearer '+applicationToken,...siteAccessToken?{'OAI-Sites-Authorization':'Bearer '+siteAccessToken}:{}};
 const context={fetchFn,headers};
 const config=await configWithFallback('/api/blizzard/config',context,log),ids=config.itemIds;
 if(!validIds(ids)||typeof config.basketVersion!=='string')throw new CollectionError('invalid_published_basket');
 const configured=Array.isArray(config.markets)?config.markets:markets;
 let selected=configured.filter(row=>row.available&&marketById(row.id)?.physicalKey===row.physicalKey);
 if(only){selected=selected.filter(x=>x.id===only);if(!selected.length)throw new CollectionError('unknown_or_unavailable_market');}
 if(scope)selected=selected.filter(row=>scope.has(row.id));
 if(retryMarkets)selected=selected.filter(row=>retryMarkets.has(row.id));
 if(new Set(selected.map(x=>x.physicalKey)).size!==selected.length)throw new CollectionError('duplicate_physical_house');
 const status=new Map((config.collectionStatus??[]).map(x=>[x.market,x]));
 const nextCheckAt=nearDeadline(selected,status,now());
 const checkedAt=now(), upcoming=[], deferredMarkets=[];
 // A 429 can apply to the shared application rather than just one house.
 const providerHold=scope ? Math.max(0,...[...status.values()]
  .filter(row=>row.lastError?.status===429).map(row=>row.retryNotBefore||0)) : 0;
 const due=selected.filter(row=>{
  const prior=status.get(row.id);
  const deadline=Math.max(dueAt(prior,checkedAt),providerHold);
  if(scope && Math.max(prior?.retryNotBefore||0,providerHold)>checkedAt){
   if(!retryMarkets && Number.isFinite(slotStart) && deadline<slotStart+HOUR)
    upcoming.push({id:row.id,at:deadline});
   else deferredMarkets.push(row.id);
   return false;
  }
  if(force)return true;
  if(checkedAt>=deadline)return true;
  // A source phase can move past its planned batch minute. Recheck only
  // houses still waiting for this hour, without replaying successful peers.
  if(Number.isFinite(slotStart) && !(prior?.sourceAt>=slotStart) && deadline<slotStart+HOUR)
   upcoming.push({id:row.id,at:deadline});
  return false;
 });
 const results=[];
 if(!due.length){const summary={provider:'Blizzard',complete:true,expectedItems:config.collectionBasket?.itemCount??ids.length,configuredMarkets:configured.length,collectibleMarkets:selected.length,dueMarkets:0,skippedMarkets:selected.length,unsupportedMarkets:configured.filter(x=>!x.available).length,newSnapshots:0};log(summary);return {summary,results,nextCheckAt,upcoming,deferredMarkets,pendingMarkets:[]};}
 let access=await siteJson('/api/blizzard/access',{...context,method:'POST',body:{purpose:'hourly_watchlist'}});
 if(typeof access.accessToken!=='string'||!access.accessToken)throw new CollectionError('missing_provider_access');
 let token=access.accessToken;access=null;
 let stop=false;
 try{
  // Bound memory by releasing full auction JSON before the next feed. One
  // physical house at a time avoids multiplying large arrays in the runner.
  for(const candidate of due){
   if(stop)break;
   const market=marketById(candidate.id);
   let activeVersion=config.basketVersion,stage='market_config',stageStarted=now();
   const step=name=>{stage=name;stageStarted=now();};
   try{
    const prior=await configWithFallback('/api/blizzard/config?market='+encodeURIComponent(market.id),context,log);
    const collectionBasket=prior.collectionBasket??config.collectionBasket;
    const scoped=prior.cookingPilot;
    const marketIds=scoped?.itemIds??ids;
    if(scoped){
     if(typeof scoped.basketVersion!=='string'||!validIds(marketIds)||
        !ids.every(id=>marketIds.includes(id)))throw new CollectionError('invalid_published_basket');
     activeVersion=scoped.basketVersion;
    }
    if(collectionBasket && (!scoped || activeVersion!==collectionBasket.version ||
       marketIds.length!==collectionBasket.itemCount))throw new CollectionError('invalid_published_basket');
    // A new basket must be recomputed from full source documents even when
    // the provider snapshot is unchanged; old per-item summaries are partial.
    let pending=pendingUploads.get(market.id);
    if(pending && (pending.payload.basketVersion!==activeVersion || now()-pending.payload.retrievedAt>=55*60000)){
     pendingUploads.delete(market.id);
     pending=null;
    }
    if(!pending){
     step('download');
     const cache=prior.cache?.basketVersion===activeVersion?prior.cache:null,feeds=[];
     const qualifying=market.id==='forever.normal.alliance.eu'&&market.houseId===111&&
       slotStart===probeSlot&&scope?.has(market.id)&&!force&&!retryMarkets&&!only&&!probeUsed&&
       checkedAt>=probeSlot+24*60000&&checkedAt<probeSlot+HOUR&&
       (status.get(market.id)?.lastCheckedAt??0)<probeSlot+24*60000&&
       process.env.GITHUB_RUN_ATTEMPT==='1'&&
       ((process.env.GITHUB_EVENT_NAME==='schedule'&&process.env.GITHUB_REF==='refs/heads/main')||
        (process.env.GITHUB_EVENT_NAME==='push'&&process.env.GITHUB_REF==='refs/heads/mm-hourly-clock'));
     if(qualifying)probeUsed=true;
     for(const kind of ['auction','commodity'])feeds.push(await downloadFeed(market,kind,{fetchFn,token,cache,ids:marketIds,depthIds:config.cookingIngredientIds??[],now,sleep,qualifying}));
     const items=composeItems(marketIds,feeds),retrievedAt=now();
     const payload={schemaVersion:1,market:market.id,houseId:market.houseId,region:market.region,namespace:market.namespace,basketVersion:activeVersion,retrievedAt,feeds:feeds.map(x=>x.meta),items};
     let upload=null;
     if(collectionBasket?.categories){
      try{upload=buildCategoryLots(collectionBasket,payload);}
      catch(error){throw new CollectionError(error.message);}
     }
     pending={payload,feeds,upload,...(qualifying?{qualifying:true}:{})};
     if(upload)pendingUploads.set(market.id,pending);
    }
    const {payload,feeds,upload}=pending;
    const {items,retrievedAt}=payload;
    const readUrl=scoped?'/api/blizzard/config?readback=1&market=':'/api/tensions?market=';
    const readReceipt=()=>siteJson(readUrl+encodeURIComponent(market.id),context);
    let saved,read,confirmedAfterError=false;
    if(upload){
     const {header,uploadId,lots,staged}=upload;
     if(config.collectionArchive&&!upload.archived){
      step('archive_save');
      try{
       const backup=await siteJson('/api/blizzard/archive',{...context,method:'POST',body:{...payload,action:'save',uploadId}});
       if(backup.archived!==true)throw new CollectionError('archive_not_confirmed');
       upload.archived=true;
      }catch(error){
       if(error?.status!==503&&error?.code!=='site_transport')throw error;
       log({market:market.id,stage,archivePending:true,durationMs:now()-stageStarted,...technicalDetails(error)});
      }
     }
     step('stage');
     const stageHeader={schemaVersion:header.schemaVersion,market:header.market,basketVersion:header.basketVersion};
     for(const [index,lot] of lots.entries()){
      if(staged.has(index))continue;
      await siteJson('/api/blizzard/ingest',{...context,method:'POST',body:{...stageHeader,action:'stage',uploadId,...lot}});
      staged.add(index);
     }
     step('commit');
     const commit=()=>siteJson('/api/blizzard/ingest',{...context,method:'POST',body:{...header,action:'commit',uploadId,archived:upload.archived===true}});
     if(config.collectionArchive){
      ({saved,read,confirmedAfterError}=await commitWithShortRetries({commit,readReceipt,uploadId,market:market.id,log,now,sleep,jitter,budget:shortRetries}));
     }else saved=await commit();
    }else{
     step('ingest');
     saved=await siteJson('/api/blizzard/ingest',{...context,method:'POST',body:payload});
    }
    step('readback');
    if(!read){
     try{read=await readReceipt();}
     catch(error){
      if(!config.collectionArchive||error?.status!==503||shortRetries.remaining<=0)throw error;
      shortRetries.remaining--;
      const delay=5000+Math.floor(jitter()*1000);
      log({market:market.id,stage:'readback_retry',delayMs:delay,durationMs:now()-stageStarted,...technicalDetails(error)});
      await sleep(delay);
      read=await readReceipt();
     }
    }
    if(config.collectionArchive&&upload&&read.collection?.uploadId!==upload.uploadId)throw new CollectionError('persisted_upload_verification_failed');
    if(scoped&&read.basketVersion!==activeVersion)throw new CollectionError('persisted_basket_verification_failed');
    if(read.market!==market.id||String(read.provider).toLowerCase()!=='blizzard'||!Array.isArray(read.states)||read.states.length!==marketIds.length||new Set(read.states.map(x=>x.id)).size!==marketIds.length||marketIds.some(id=>!read.states.some(x=>x.id===id)))throw new CollectionError('persisted_basket_verification_failed');
    if(upload){
     const stored=new Map((read.collection?.categories??[]).map(({id,itemCount})=>[id,itemCount]));
     if(stored.size!==collectionBasket.categories.length||
        collectionBasket.categories.some(group=>stored.get(group.id)!==group.itemIds.length))
      throw new CollectionError('persisted_category_verification_failed');
    }
    const checked=read.collection?.lastCheckedAt??read.calculatedAt??read.retrievedAt;
    if(!Number.isFinite(checked)||checked<retrievedAt-300000)throw new CollectionError('persisted_time_verification_failed');
    pendingUploads.delete(market.id);
    if(config.collectionArchive){
     step('archive_replay');
     try{
      const replay=await siteJson('/api/blizzard/archive',{...context,method:'POST',body:{action:'replay',market:market.id}});
      if(replay.replayed||replay.expired)log({market:market.id,stage,replayed:replay.replayed,inserted:replay.inserted,expired:replay.expired,durationMs:now()-stageStarted});
     }catch(error){
      log({market:market.id,stage,archivePending:true,durationMs:now()-stageStarted,...technicalDetails(error)});
     }
    }
    const r={market:market.id,physicalKey:market.physicalKey,region:market.region,ruleset:market.ruleset,faction:market.faction,provider:'Blizzard',mappingStatus:market.mappingStatus,evidenceStatus:market.evidenceStatus,verifiedReadback:true,...(config.collectionArchive?{archiveSaved:upload?.archived===true}:{}),...(confirmedAfterError?{confirmedAfterError:true}:{}),basketVersion:activeVersion,expectedItems:marketIds.length,...(upload?{categoryLots:upload.lots.length,categoryCount:new Set(upload.lots.map(lot=>lot.category)).size}:{}),pricedItems:items.filter(x=>x.status==='OK').length,unpricedListings:items.filter(x=>x.status==='SANS_PRIX').length,notListed:items.filter(x=>x.warnings.includes('not_listed_in_snapshot')).length,crossFeedConflicts:items.filter(x=>x.warnings.includes('cross_feed_overlap')).length,untrackedConflictFeeds:feeds.filter(f=>f.metrics.ignoredUntrackedConflict).map(f=>f.meta.kind),sourceTimes:feeds.map(x=>({kind:x.meta.kind,at:x.meta.at,status:x.meta.status})),sameSourceTime:feeds[0].meta.at===feeds[1].meta.at,newSnapshot:saved.unchanged!==true,newScans:saved.newScans??null,unchanged:saved.unchanged===true};results.push(r);log(r);
    // Legacy receipt and archive operations have already completed. Diagnostics
    // cannot enter the retry / failure path. Only counts and hashes are logged.
    if(pending.qualifying&&market.id==='forever.normal.alliance.eu'&&slotStart===probeSlot&&now()<probeSlot+HOUR){
     try{
      const {report}=(await import('./ultimate-probe.mjs')).qualify(payload,feeds,read,composeItems,now());
      log(report);
     }catch{try{log({stage:'ultimate_eu111_qualification',market:market.id,skipped:true});}catch{}}
    }
   }catch(error){
    const e=error instanceof CollectionError?error:new CollectionError('unexpected_collection_error');
    const upload=pendingUploads.get(market.id)?.upload;
    if(e.code==='incomplete_collection_upload')upload?.staged.clear();
    else if(e.status>=400&&e.status<500&&e.status!==429)pendingUploads.delete(market.id);
    const r={market:market.id,physicalKey:market.physicalKey,region:market.region,ruleset:market.ruleset,faction:market.faction,verifiedReadback:false,stage,durationMs:now()-stageStarted,...technicalDetails(e),feed:e.feed,retryAt:e.retryAt};results.push(r);log(r);
    if([401,403].includes(e.status))stop=true;
    try{await siteJson('/api/blizzard/ingest',{...context,method:'POST',body:{schemaVersion:1,market:market.id,houseId:market.houseId,region:market.region,namespace:market.namespace,basketVersion:activeVersion,retrievedAt:now(),error:{code:e.code,status:e.status,feed:e.feed,...Number.isSafeInteger(e.retryAt)&&e.retryAt>=now()?{retryAt:e.retryAt}:{}}}});}catch{}
    if(e.status===429)stop=true;
   }
  }
 }finally{token=null;}
 const verified=results.filter(x=>x.verifiedReadback),failed=results.filter(x=>!x.verifiedReadback);
 const summary={provider:'Blizzard',complete:results.length===due.length&&!failed.length,expectedItems:config.collectionBasket?.itemCount??ids.length,configuredMarkets:configured.length,collectibleMarkets:selected.length,dueMarkets:due.length,verifiedMarkets:verified.length,failedMarkets:failed.length,notAttempted:due.length-results.length,skippedMarkets:selected.length-due.length,unsupportedMarkets:configured.filter(x=>!x.available).length,newSnapshots:verified.filter(x=>x.newSnapshot).length,pricedItems:verified.reduce((s,x)=>s+x.pricedItems,0)};
 const verifiedIds=new Set(verified.map(row=>row.market));
 const pendingMarkets=due.filter(row=>!verifiedIds.has(row.id)).map(row=>row.id);
 log(summary);return {summary,results,nextCheckAt,upcoming,deferredMarkets,pendingMarkets};
}
