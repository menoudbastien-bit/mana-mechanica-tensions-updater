// Deliberately synthetic IDs/values. Count 674 matches the dated protocol,
// but these are NOT the live watchlist or live Blizzard data.
import {HOUR, PILOT_MARKETS, makeCapture, digest} from './protocol.mjs';
export const START = Date.parse('2026-12-03T00:00:00Z');
export function syntheticBasket(count = 674) {
  const itemIds = Array.from({length: count}, (_,i) => i+1);
  const names = ['materials', 'consumables', 'equipment', 'recipes', 'quests', 'cosmetics', 'other'];
  return {version: `SYNTHETIC-PILOT-${count}-v1`, itemIds, categories: names.map((id,index) => ({id,itemIds:itemIds.filter((_,i) => i%names.length===index)})).filter(g => g.itemIds.length)};
}
export function fixtureCapture(market = PILOT_MARKETS[0], index = 0, {basket = syntheticBasket(), sourceIndex = index, status = 200, noListings = true} = {}) {
  const hour = START + index * HOUR, sourceAt = START + sourceIndex * HOUR + 10 * 60_000;
  const feeds = ['auction', 'commodity'].map(kind => {
    const url = `https://${market.region}.api.blizzard.com/data/wow/ruleset/2/auctions/${market.houseId}${kind === 'commodity' ? '/commodities' : ''}?namespace=dynamic-forever-${market.region}`;
    const sha256 = digest([market.physicalKey, kind, sourceIndex]);
    return {kind, status, at: sourceAt, sha256, url, namespace: `dynamic-forever-${market.region}`, houseId:market.houseId, ...(status===304?{cacheProof:{kind,at:sourceAt,sha256,url,basketVersion:basket.version}}:{})};
  });
  const items = basket.itemIds.map(id => {
    const category = basket.categories.find(g => g.itemIds.includes(id)).id;
    if (noListings && id === basket.itemIds.at(-1)) return {id, category, status:'INDISPONIBLE', min:null, quantity:null, feed:null, at:null, reason:'not_listed_in_snapshot'};
    return {id, category, status:'OK', min:1000+sourceIndex*10+id, quantity:20+id, feed:id%2?'auction':'commodity', at:sourceAt};
  });
  return makeCapture({market,hour,basket,feeds,items});
}
