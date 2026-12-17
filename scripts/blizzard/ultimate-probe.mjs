// Read-only diagnostic. Accept two fresh, fully retrieved public house documents only.
// Does not request data, change a legacy row, import a private result or write a snapshot.
import {createHash} from 'node:crypto';
import ids from './ultimate-ids.json' with {type:'json'};
import {summarizeWatchlistListings} from '../../lib/blizzard/listing-metrics.mjs';

const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const catalogue='a30108eb1feb103aa643667ea8a2d741feb0929aed259f133c9bce9a441e8412';
const oldIds='d4ffd0ea3e2af6c4698d68fa4a1639a21f48e3e75aef1c3d2700f8c4c5679af6';
const positive=x=>Number.isSafeInteger(x)&&x>0;
const requireValid=x=>{if(!x)throw Error('projection_rejected')};
const market='forever.normal.alliance.eu';
const wanted=new Set(ids);
requireValid(ids.length===2781&&wanted.size===2781&&ids.every(positive)&&sha(ids)===catalogue);

// Independent summaries. The native validator already authenticates the host,
// house and schema and verifies all listing identities. Retain no document here.
export function sample(rows,kind){
  requireValid(rows.length>0&&rows.length<=500000);
  const {basket}=summarizeWatchlistListings(rows,{kind,itemIds:ids});
  requireValid(basket.length===ids.length&&basket.every((x,i)=>x.id===ids[i]));
  return basket;
}

function quote(x,feeds){
  const {id,status,feed,at,min,median,quantity,pricedQuantity:pq,warnings:w}=x;
  requireValid(wanted.has(id)&&Array.isArray(w));
  if(status==='INDISPONIBLE'){
    requireValid(feed===null&&at===null&&min===null&&median===null&&quantity===null&&pq===null);
    if(w.length===1&&w[0]==='not_listed_in_snapshot')return [id,'absent'];
    requireValid(w.length===1&&w[0]==='cross_feed_overlap');
    return [id,'unknown'];
  }
  const side=feeds.findIndex(f=>f[0]===feed&&f[1]===at);
  requireValid(side>=0&&!w.includes('cross_feed_overlap')&&!w.includes('not_listed_in_snapshot'));
  if(status==='SANS_PRIX'){
    requireValid(min===null&&median===null);
    return [id,'unpriced',side];
  }
  requireValid(status==='OK'&&positive(min)&&Number.isSafeInteger(2*median)&&median>=min);
  if(quantity==null||pq==null)return [id,'unknown'];
  requireValid(positive(quantity)&&positive(pq)&&pq<=quantity);
  return [id,'live',side,min,median,quantity,pq];
}

export function qualify(payload,inputs,receipt,composeItems,now){
  requireValid(payload.market===market&&payload.region==='eu'&&payload.houseId===111&&
    payload.namespace==='dynamic-forever-eu'&&receipt.market===market&&receipt.provider==='Blizzard'&&
    payload.basketVersion===receipt.basketVersion&&receipt.retrievedAt===payload.retrievedAt&&
    payload.items.length===1186&&sha(payload.items.map(x=>x.id).sort((a,b)=>a-b))===oldIds);
  requireValid(inputs.length===2&&payload.feeds.length===2);
  const feeds=inputs.map(({meta,probe},i)=>{
    const {kind,at,status,sha256,retrievedAt}=meta;
    requireValid(kind===['auction','commodity'][i]&&status===200&&probe?.length===ids.length&&
      probe.every((x,j)=>x.id===ids[j])&&meta===payload.feeds[i]&&
      positive(at)&&at<=retrievedAt&&retrievedAt<=payload.retrievedAt&&payload.retrievedAt<=now&&
      now-at<21600000&&now-retrievedAt<600000&&/^[0-9a-f]{64}$/.test(sha256));
    return [kind,at,sha256,retrievedAt];
  });
  requireValid(feeds[0][2]!==feeds[1][2]);
  const extra=inputs.map(({meta,probe})=>({meta,metrics:{basket:probe}}));
  const rows=composeItems(ids,extra);
  requireValid(rows.length===ids.length&&rows.every((r,i)=>r.id===ids[i]));
  const original=new Map(payload.items.map(x=>[x.id,x]));
  const items=[],shared=[],counts={live:0,absent:0,unpriced:0,unknown:0};
  const at=Math.min(...feeds.map(f=>f[1]));
  for(const row of rows){
    const t=quote(row,feeds);
    items.push(t);counts[t[1]]++;
    const prior=original.get(row.id);
    if(!prior)continue;
    requireValid(JSON.stringify(t)===JSON.stringify(quote(prior,feeds))&&
      ['feed','status','at','min','median','quantity','pricedQuantity'].every(k=>row[k]===prior[k]));
    const [id,state,side,min,median,quantity]=t;
    if(state!=='unknown')shared.push({id,state,at:state==='absent'?at:feeds[side][1],
      ...(state==='live'?{min,median,quantity}:{})});
  }
  const common=rows.filter(r=>original.has(r.id)).length;
  requireValid(common===1173&&counts.live>0&&shared.some(r=>r.id===4338&&r.state==='live'));
  const record={v:1,market,provider:'Blizzard',houseId:111,catalogue,at,feeds,items};
  const digest=sha(record);
  const report={stage:'ultimate_eu111_qualification',market,ids:items.length,counts,common,
    visible:shared.length,commonHash:sha(shared),catalogue,feedProofs:feeds,digest,
    bytes:Buffer.byteLength(JSON.stringify(record))};
  return {record,report};
}
