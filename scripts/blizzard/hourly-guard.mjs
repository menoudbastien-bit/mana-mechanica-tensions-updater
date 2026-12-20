import {setTimeout as wait} from 'node:timers/promises';
import {CollectionError, SITE_URL} from './collector.mjs';
import {collectibleMarkets} from '../../lib/blizzard/markets.mjs';
import {hourlyBatches, runHourlyBatches, currentSlot} from './hourly-batches.mjs';

const minute = 60_000;
const maxAge = 90 * minute;
const catalogue = hourlyBatches().flatMap(({start, ids}) =>
  ids.map(id => ({id, start, house: collectibleMarkets.find(m => m.id === id)})));

// Read the version published for each house. A matching item count alone is
// insufficient when a basket changes without growing.
export function expectedBasket(config, market) {
  const target = config.snapshotOnly?.market === market.id ? config.snapshotOnly
    : config.collectionBasketsByRegion?.[market.region] ?? config.collectionBasket;
  if (!target?.version || !Number.isSafeInteger(target.itemCount) || target.itemCount <= 0)
    throw new CollectionError('invalid_published_basket');
  return target;
}

export function coverage(config, slotStart, now) {
  if (config?.provider !== 'Blizzard' || !Array.isArray(config.markets) ||
      !Array.isArray(config.collectionStatus)) throw new CollectionError('missing_schedule_status');
  // Preserve source and identity checks for the 24 physical Ultimate houses.
  const limited = config.collectionScope === 'ultimate-eu-us-v1';
  const enabled = house => !limited || ['eu','us'].includes(house.region);
  const planned = catalogue.filter(({house}) => enabled(house));
  if (limited && planned.length !== 24) throw new CollectionError('schedule_registry_mismatch');
  const live = config.markets.filter(m => m.available && enabled(m));
  const rows = new Map(config.collectionStatus.map(s => [s.market, s]));
  if (live.length !== planned.length || rows.size !== config.collectionStatus.length ||
      planned.some(({id,house}) => !live.some(m => m.id === id && m.physicalKey === house.physicalKey)))
    throw new CollectionError('schedule_registry_mismatch');
  const missing = [], overdue = [], oldSource = [], wrongBasket = [];
  for (const {id, start, house} of planned) {
    const row = rows.get(id);
    const {version, itemCount} = expectedBasket(config, house);
    const checked = row?.lastCheckedAt;
    const valid = Number.isSafeInteger(checked) && checked <= now + minute && !row?.lastError;
    const sourceValid = Number.isSafeInteger(row?.sourceAt) && row.sourceAt > 0 && row.sourceAt <= now + 5*minute;
    const matches = row?.basketVersion === version && row?.itemCount === itemCount;
    if (!matches) wrongBasket.push(id);
    if (!Number.isSafeInteger(checked) || checked > now + minute || now - checked > maxAge) overdue.push(id);
    if (!sourceValid || now - row.sourceAt > maxAge) oldSource.push(id);
    // A valid 304 proves a check, never a new observation.
    if (!valid || !matches || !sourceValid || checked < slotStart + start * minute) missing.push(id);
  }
  return {slotStart, expected:planned.length, verified:planned.length - missing.length,
    missing, wrongBasket, overdue, oldSource};
}

export async function readSchedule({fetchFn=fetch, sleep=wait}={}) {
  for (let i=0; i<3; i++) {
    let response;
    try {
      response = await fetchFn(SITE_URL + '/api/blizzard/config', {
        redirect:'error', cache:'no-store', signal:AbortSignal.timeout(30_000)
      });
    } catch {
      if (i===2) throw new CollectionError('schedule_unavailable');
    }
    if (response?.ok) {
      try { return await response.json(); }
      catch { throw new CollectionError('invalid_schedule_response'); }
    }
    if (response && (response.status < 500 || response.headers?.get('retry-after') || i===2))
      throw new CollectionError('schedule_http',response.status);
    await sleep([5000,20000][i]);
  }
}

export async function runGuardedHour(options, {
  now=Date.now, read=readSchedule, run=runHourlyBatches
}={}) {
  const {log=()=>{}}=options;
  const initial=await read();
  const started=now(), slotStart=currentSlot(started);
  const before=coverage(initial,slotStart,started);
  log({stage:'hourly_open',started,...before});
  if (!before.missing.length) {
    log({stage:'hourly_already_checked',slotStart,verified:before.verified});
    return {ran:false,summary:{complete:true},alert:false,report:before};
  }
  const outcome=await run({...options,force:false,slotStart,include:new Set(before.missing)});
  const final=await read();
  const after=coverage(final,slotStart,now());
  const complete=after.missing.length===0;
  // Preserve the existing cross-server retry threshold. Surface a missing
  // cycle even when the collector returned no due markets and no HTTP error.
  const alert=outcome.alert || after.verified===0;
  log({stage:'hourly_close',ended:now(),...after,complete,alert});
  return {ran:true,alert,summary:{complete},report:after};
}
