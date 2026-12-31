import {getHeapStatistics} from 'node:v8';
const heapUsed=()=>getHeapStatistics().used_heap_size;
const wallLimit=75, cpuLimitUs=150000, heapLimit=16777216;
const index=new Uint8Array(285283);
// EU111 qualification only. No environment switch, data sink or network call.
// A fresh, explicitly armed probe is valid for exactly two adjacent UTC slots.
const ids = Object.freeze([864,1608,1639,3197,3199,4087,4570,4575,6336,6540,6542,6543,6556,6560,6567,6570,6572,6576,6580,6601,6604,6605,7353,7356,7421,7429,7430,7434,7436,7437,7440,7455,7463,7465,7484,7491,7522,7527,7539,7556,8214,9286,9291,9748,9785,9789,9796,9814,9816,9833,9838,9841,9874,9878,9886,9895,9908,9913,9924,9932,9936,9941,9948,9956,9957,9964,9972,10059,10062,10072,10074,10092,10106,10110,10112,10122,10145,10156,10160,10175,10178,10193,10205,10219,10243,10248,10249,10250,10255,10383,10386,11981,11992,11996,11998,12008,12013,12019,12045,12046,14124,14163,14199,14219,14220,14231,14295,14303,14318,14320,14322,14335,14898,14902,14908,14916,14931,14938,14951,14959,14962,14965,15012,15137,15140,15144,15148,15154,15156,15167,15180,15183,15187,15192,15195,15216,15223,15233,15242,15256,15278,15279,15283,15303,15338,15348,15370,15382,15437,15439,15508,15522,15527,15557,15576,15579,15593,15601,15625,15631,15638,15654,15675,15677,15678,15912,15932,15973,18295,285282]);
const eligible = new Set(ids);
for(const id of ids) if(id<index.length) index[id]=1;
const hour = 3600000;
const positive = x => Number.isSafeInteger(x) && x > 0;
const cpuUs = start => { const t=process.cpuUsage(start); return t.user+t.system; };
const canon = v => Array.isArray(v) ? v.map(canon)
  : v && typeof v==='object' ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,canon(v[k])])) : v;

export function createAffixProbe({enabled=false, firstSlot}={}) {
  if (enabled!==true) return null;
  if (!positive(firstSlot) || firstSlot%hour || ids.length!==170 || eligible.size!==170 || !ids.every(positive))
    throw new Error('invalid_affix_config');
  const reports=new Map();
  function begin(market,slot) {
    if (market?.id!=='forever.normal.alliance.eu'||market.physicalKey!=='blizzard:eu:111'||
        market.houseId!==111||market.namespace!=='dynamic-forever-eu'||
        ![firstSlot,firstSlot+hour].includes(slot)||reports.has(slot)) return null;
    const feeds=new Map(),groups=new Map(),present=new Set();
    const report={slot,status:'unavailable',cpuUs:0,wallMs:0,heapDelta:0};
    reports.set(slot,report);
    let reason=null,total=0,matched=0,closed=false;
    function meter(phase) {
      const cpu=process.cpuUsage(),start=performance.now(),heap=heapUsed();
      let peak=0;
      return (processed,end=false)=>{
        peak=Math.max(peak,heapUsed()-heap);
        const us=cpuUs(cpu),ms=performance.now()-start;
        if(!reason) {
          if(report.heapDelta+peak>heapLimit) reason='heap_limit';
          else if(report.cpuUs+us>cpuLimitUs) reason='cpu_limit';
          else if(report.wallMs+ms>wallLimit) reason='wall_limit';
        }
        if(end){
          report.cpuUs+=us; report.wallMs+=ms; report.heapDelta+=peak;
          if(['auction','commodity','finish'].includes(phase)){
            report[phase+'Rows']=processed; report[phase+'Us']=us; report[phase+'Ms']=ms;
          }
          if(reason) report.progressHits=matched;
        }
        return !!reason;
      };
    }
    function feed(kind,status,at,received,rows,sourceItems) {
      if (closed||reason) return;
      const check=meter(kind);
      let n=0;
      try {
        if (status===304) return void(reason='not_modified_no_variant_cache');
        if (status!==200||!Array.isArray(rows)||!['auction','commodity'].includes(kind)||feeds.has(kind))
          return void(reason='incomplete');
        if (!positive(at)||!positive(received)||at<slot||at>=slot+hour||at>received||received>=slot+hour)
          return void(reason='outside_slot');
        if ((total+=rows.length)>512000) return void(reason='row_limit');
        feeds.set(kind,at);
        if (kind==='commodity' && sourceItems instanceof Set) {
          // All row identities have been checked by summarizeListings, including duplicates.
          n=rows.length;
          for (const id of eligible) if (sourceItems.has(id)) return void(reason='unexpected_commodity');
          return;
        }
        const seen=new Set();
        for (;n<rows.length;n++) {
          if (n && !(n%512) && check(n)) return;
          const row=rows[n],id=row?.item?.id;
          if (!positive(id)||!positive(row.id)) return void(reason='invalid_identity');
          if (!(id<index.length ? index[id] : eligible.has(id))) continue;
          if (kind!=='auction') return void(reason='unexpected_commodity');
          if (seen.has(row.id)||!positive(row.quantity)) return void(reason='ambiguous_listing');
          if (++matched>20000) return void(reason='listing_limit');
          seen.add(row.id);present.add(id);
          const codes=row.item.bonus_lists;
          if (codes===undefined||Array.isArray(codes)&&!codes.length) continue;
          if (!Array.isArray(codes)||codes.length>32||!codes.every(positive)||(codes.length>1 && new Set(codes).size!==codes.length))
            return void(reason='ambiguous_bonus');
          // Preserve full item identity, ordered codes and modifiers. No inferred suffix.
          const mods=row.item.modifiers, count=Object.keys(row.item).length;
          const simple=count===3 && Array.isArray(mods) && mods.length<=32 &&
            mods.every(m=>m && typeof m==='object' && Object.keys(m).length===2 &&
              Number.isSafeInteger(m.type) && Number.isSafeInteger(m.value));
          const key=count===2 ? JSON.stringify({bonus_lists:codes,id})
            : simple ? JSON.stringify({bonus_lists:codes,id,modifiers:mods.map(m=>({type:m.type,value:m.value}))})
            : JSON.stringify(canon(row.item));
          if (key.length>512) return void(reason='signature_limit');
          let group=groups.get(key);
          if (!group) {
            if (groups.size>=8000) return void(reason='group_limit');
            group={offers:0,units:0,priced:0,min:null};groups.set(key,group);
          }
          group.offers++;group.units+=row.quantity;
          if (!Number.isSafeInteger(group.units)) return void(reason='overflow');
          if (row.quantity===1 && positive(row.buyout)) {
            group.priced++;group.min=group.min===null?row.buyout:Math.min(group.min,row.buyout);
          }
        }
      } catch { reason='probe_error'; }
      finally {
        check(n,true);
      }
    }
    function finish(verified,basket=[]) {
      if (closed) return;
      closed=true;
      const check=meter('finish');
      try {
        if (!verified||reason||feeds.size!==2||feeds.get('auction')!==feeds.get('commodity')) {
          report.status=reason||(!verified?'unverified':'incomplete_or_skew');return;
        }
        let compared=0,mismatched=0;
        for(const entry of basket) if(eligible.has(entry.id)){
          compared++;
          if(present.has(entry.id)!==entry.observed) mismatched++;
        }
        Object.assign(report,{compared,mismatched});
        if(mismatched){report.status='presence_mismatch';return;}
        let priced=0,offers=0;
        for (const g of groups.values()) { if (g.min!==null) priced++;offers+=g.offers; }
        Object.assign(report,{status:'complete',source:feeds.get('auction'),rows:total,matched,
          present:present.size,absent:ids.length-present.size,signatures:groups.size,priced,offers});
      } finally {
        groups.clear();present.clear();feeds.clear();
        if(check(0,true)){
          for(const k of ['compared','mismatched','source','rows','matched','present','absent','signatures','priced','offers']) delete report[k];
          report.status=reason;
        }
      }
    }
    return {feed,finish};
  }
  return Object.freeze({begin,report:slot=>({...reports.get(slot)})});
}
