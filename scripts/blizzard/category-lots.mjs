import {createHash} from 'node:crypto';

export function buildCategoryLots(config, snapshot) {
  const {categories, partBytes} = config;
  if (!Array.isArray(categories) || !Number.isInteger(partBytes) || partBytes < 4096 || partBytes > 65536) {
    throw Error('invalid_collection_categories');
  }
  const itemsById = new Map(snapshot.items.map(row => [row.id, row]));
  const remaining = new Set(itemsById.keys());
  const categoryIds = new Set();
  const lots = [];
  for (const {id, itemIds} of categories) {
    if (typeof id !== 'string' || !/^[a-z-]+$/.test(id) || categoryIds.has(id) || !Array.isArray(itemIds)) {
      throw Error('invalid_collection_categories');
    }
    categoryIds.add(id);
    let part = 0;
    let items = [];
    let size = 2;
    for (const itemId of itemIds) {
      if (!remaining.delete(itemId)) throw Error('invalid_collection_categories');
      const row = itemsById.get(itemId);
      const bytes = Buffer.byteLength(JSON.stringify(row));
      if (bytes + 2 > partBytes) throw Error('collection_item_too_large');
      if (items.length && size + bytes + 1 > partBytes) {
        lots.push({category: id, part: part++, items});
        items = [];
        size = 2;
      }
      size += bytes + Number(items.length > 0);
      items.push(row);
    }
    if (items.length) lots.push({category: id, part, items});
  }
  if (remaining.size) throw Error('invalid_collection_categories');

  const {items, ...header} = snapshot;
  const uploadId = createHash('sha256').update(JSON.stringify([
    header.market, header.basketVersion, header.feeds.map(feed => [feed.kind, feed.at, feed.sha256]), lots,
  ])).digest('hex');
  return {header, uploadId, lots, staged: new Set()};
}
