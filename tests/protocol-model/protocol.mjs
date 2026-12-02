// LOCAL CONTRACT MODEL ONLY. No network or Cloudflare binding is used here.
// This specifies acceptance invariants; it is not a deployable R2/D1 adapter.
import {createHash} from 'node:crypto';

export const HOUR = 3_600_000;
export const PILOT_MARKETS = Object.freeze([
  Object.freeze({id: 'forever.normal.alliance.eu', provider: 'Blizzard', region: 'eu', houseId: 111, physicalKey: 'blizzard:eu:111', faction: 'alliance', ruleset: 'normal', minute: 24}),
  Object.freeze({id: 'forever.normal.horde.us', provider: 'Blizzard', region: 'us', houseId: 114, physicalKey: 'blizzard:us:114', faction: 'horde', ruleset: 'normal', minute: 32}),
]);

export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}
export const digest = value => createHash('sha256').update(typeof value === 'string' ? value : canonical(value)).digest('hex');
const copy = value => structuredClone(value);
const check = (condition, code) => { if (!condition) throw new Error(code); };

export function slotKey(market, hour) {
  check(Number.isSafeInteger(hour) && hour % HOUR === 0, 'invalid_hour');
  check(PILOT_MARKETS.some(m => m.id === market.id && m.physicalKey === market.physicalKey), 'unknown_pilot_market');
  return `${market.physicalKey}:${new Date(hour).toISOString()}`;
}

export function validateBasket(basket) {
  const ids = basket?.itemIds;
  check(typeof basket?.version === 'string' && basket.version.length > 0 && Array.isArray(ids) && ids.length > 0, 'invalid_basket');
  check(ids.every(id => Number.isSafeInteger(id) && id > 0) && new Set(ids).size === ids.length, 'invalid_basket_ids');
  const groups = basket.categories;
  check(Array.isArray(groups) && groups.length > 0 && new Set(groups.map(g => g.id)).size === groups.length, 'invalid_categories');
  const assigned = groups.flatMap(g => g.itemIds);
  check(assigned.length === ids.length && new Set(assigned).size === ids.length && ids.every(id => assigned.includes(id)), 'invalid_categories');
}

export function validateCapture(capture, basket) {
  validateBasket(basket);
  const market = PILOT_MARKETS.find(m => m.id === capture.market);
  check(market && capture.region === market.region && capture.houseId === market.houseId && capture.namespace === `dynamic-forever-${market.region}`, 'capture_market_mismatch');
  check(capture.slotKey === slotKey(market, capture.scheduledHour) && capture.dueAt === capture.scheduledHour + market.minute * 60_000, 'capture_slot_mismatch');
  check(Number.isSafeInteger(capture.startedAt) && Number.isSafeInteger(capture.retrievedAt) && capture.startedAt <= capture.retrievedAt, 'capture_time_invalid');
  check(capture.basketVersion === basket.version, 'basket_version_mismatch');
  check(capture.expectedIdsHash === digest([...basket.itemIds].sort((a,b) => a-b)), 'basket_ids_hash_mismatch');
  check(Array.isArray(capture.feeds) && capture.feeds.length === 2 && new Set(capture.feeds.map(f => f.kind)).size === 2, 'two_feeds_required');
  for (const feed of capture.feeds) {
    check(['auction', 'commodity'].includes(feed.kind), 'feed_kind_invalid');
    const expected = `https://${market.region}.api.blizzard.com/data/wow/ruleset/2/auctions/${market.houseId}${feed.kind === 'commodity' ? '/commodities' : ''}?namespace=${capture.namespace}`;
    check(feed.url === expected && feed.namespace === capture.namespace && feed.houseId === capture.houseId, 'feed_identity_mismatch');
    check(Number.isSafeInteger(feed.at) && feed.at <= capture.retrievedAt && /^[a-f0-9]{64}$/.test(feed.sha256), 'feed_source_invalid');
    check(feed.status === 200 || feed.status === 304, 'feed_status_invalid');
    if (feed.status === 304) {
      check(feed.cacheProof?.kind === feed.kind && feed.cacheProof.at === feed.at && feed.cacheProof.sha256 === feed.sha256 && feed.cacheProof.url === feed.url && feed.cacheProof.basketVersion === basket.version, 'unchanged_feed_unproven');
    }
  }
  const rows = capture.items;
  check(Array.isArray(rows) && rows.length === basket.itemIds.length && new Set(rows.map(r => r.id)).size === rows.length && basket.itemIds.every(id => rows.some(r => r.id === id)), 'capture_items_incomplete');
  for (const row of rows) {
    const group = basket.categories.find(g => g.itemIds.includes(row.id));
    check(row.category === group.id, 'item_category_mismatch');
    check(['OK', 'SANS_PRIX', 'INDISPONIBLE'].includes(row.status), 'item_status_invalid');
    if (row.status === 'INDISPONIBLE') check(row.min === null && row.quantity === null && row.feed === null && row.at === null && row.reason === 'not_listed_in_snapshot', 'missing_item_marker_invalid');
    else {
      const feed = capture.feeds.find(f => f.kind === row.feed);
      check(feed && row.at === feed.at, 'item_source_mismatch');
      check(Number.isSafeInteger(row.quantity) && row.quantity >= 0, 'quantity_invalid');
      if (row.status === 'OK') check(Number.isFinite(row.min) && row.min > 0, 'price_invalid');
      else check(row.min === null, 'unpriced_item_invalid');
    }
  }
  return true;
}

export function makeCapture({market, hour, basket, feeds, items, startedAt = hour + market.minute * 60_000, retrievedAt = startedAt + 1_000}) {
  const capture = {schemaVersion: 2, provider: 'Blizzard', market: market.id, region: market.region, houseId: market.houseId, namespace: `dynamic-forever-${market.region}`, slotKey: slotKey(market, hour), scheduledHour: hour, dueAt: hour + market.minute * 60_000, startedAt, retrievedAt, basketVersion: basket.version, expectedIdsHash: digest([...basket.itemIds].sort((a,b) => a-b)), feeds: copy(feeds), items: copy(items)};
  validateCapture(capture, basket);
  return capture;
}

const freshState = () => ({slots: {}, objects: {}, manifests: {}, staging: {}, lotReceipts: {}, captureReceipts: {}, observations: {}, current: {}, replayPayloads: {}, calculations: {}, events: [], stats: {lotWrites: 0, receiptReads: 0, consolidations: 0}, writer: null});

export class ProtocolModel {
  constructor({basket, state = freshState(), lotSize = 100} = {}) {
    validateBasket(basket);
    check(Number.isSafeInteger(lotSize) && lotSize > 0 && lotSize <= 200, 'invalid_lot_size');
    this.basket = copy(basket);
    this.state = copy(state);
    this.lotSize = lotSize;
  }
  snapshot() { return copy({basket: this.basket, state: this.state, lotSize: this.lotSize}); }
  static restore(serialized) { return new ProtocolModel(typeof serialized === 'string' ? JSON.parse(serialized) : serialized); }
  expect(market, hour) {
    const key = slotKey(market, hour);
    this.state.slots[key] ??= {slotKey: key, market: market.id, scheduledHour: hour, dueAt: hour + market.minute * 60_000, captureId: null, state: 'no_capture', attempts: 0};
    return key;
  }
  reserve(market, hour, owner, now, leaseMs = 5 * 60_000) {
    const slot = this.state.slots[this.expect(market, hour)];
    if (slot.captureId) return {acquired: false, captureId: slot.captureId};
    if (slot.claim && slot.claim.expiresAt > now && slot.claim.owner !== owner) return {acquired: false};
    slot.claim = {owner, expiresAt: now + leaseMs};
    return {acquired: true, slotKey: slot.slotKey};
  }
  archive(capture, {fault = null} = {}) {
    validateCapture(capture, this.basket);
    for (const feed of capture.feeds.filter(f => f.status === 304)) {
      const proven = Object.values(this.state.manifests).some(manifest => {
        const raw = this.state.objects[manifest.objectKey] ?? this.state.replayPayloads[manifest.captureId];
        if (!raw || digest(raw) !== manifest.objectHash) return false;
        const prior = JSON.parse(raw);
        if (!(prior.market === capture.market && prior.basketVersion === capture.basketVersion && prior.feeds.some(f => f.kind === feed.kind && f.at === feed.at && f.sha256 === feed.sha256 && f.url === feed.url))) return false;
        const byId = rows => [...rows].sort((a,b) => a.id-b.id);
        return canonical(byId(prior.items.filter(r => r.feed === feed.kind))) === canonical(byId(capture.items.filter(r => r.feed === feed.kind)));
      });
      check(proven, 'unchanged_feed_has_no_archived_proof');
    }
    const market = PILOT_MARKETS.find(m => m.id === capture.market);
    const slot = this.state.slots[this.expect(market, capture.scheduledHour)];
    const bytes = canonical(capture), hash = digest(bytes), id = `${capture.slotKey}:${hash}`;
    if (slot.captureId && slot.captureId !== id) throw new Error('slot_already_has_different_capture');
    slot.attempts++;
    slot.startedAt = capture.startedAt;
    try {
      if (fault === 'before_object') throw new Error('r2_503');
      if (this.state.objects[id] !== undefined) check(this.state.objects[id] === bytes, 'immutable_capture_conflict');
      this.state.objects[id] = bytes;
      this.state.events.push({event: 'object_written', captureId: id});
      if (fault === 'after_object') throw new Error('r2_transport');
      const readback = fault === 'corrupt_readback' ? bytes + 'broken' : fault === 'readback_missing' ? undefined : fault === 'readback_truncated' ? bytes.slice(0,-10) : this.state.objects[id];
      check(typeof readback === 'string' && digest(readback) === hash, 'archive_hash_mismatch');
      validateCapture(JSON.parse(readback), this.basket);
      this.state.events.push({event: 'object_verified', captureId: id});
      const lots = [];
      for (const category of this.basket.categories) {
        const rows = capture.items.filter(r => r.category === category.id);
        for (let offset = 0; offset < rows.length; offset += this.lotSize) {
          const items = rows.slice(offset, offset + this.lotSize);
          lots.push({index: lots.length, category: category.id, itemIds: items.map(r => r.id), hash: digest(items)});
        }
      }
      const manifest = {version: 2, captureId: id, slotKey: capture.slotKey, objectKey: id, objectHash: hash, basketVersion: capture.basketVersion, expectedIdsHash: capture.expectedIdsHash, itemCount: capture.items.length, lots};
      if (this.state.manifests[id]) check(canonical(this.state.manifests[id]) === canonical(manifest), 'immutable_manifest_conflict');
      this.state.manifests[id] = manifest;
      slot.captureId = id;
      slot.state = this.state.captureReceipts[id] ? 'consolidated' : 'archived';
      this.state.events.push({event: 'manifest_written', captureId: id});
      if (fault === 'after_manifest') throw new Error('r2_ack_lost');
      return copy(manifest);
    } catch (error) {
      slot.state = this.state.manifests[id] ? 'archived' : 'backup_pending';
      slot.error = error.message;
      throw error;
    }
  }
  verifiedManifest(id) {
    const manifest = this.state.manifests[id];
    check(manifest, 'validated_manifest_required');
    const raw = this.state.objects[manifest.objectKey];
    check(typeof raw === 'string' && digest(raw) === manifest.objectHash, 'archive_object_unrecoverable');
    const capture = JSON.parse(raw);
    validateCapture(capture, this.basket);
    check(id === `${capture.slotKey}:${manifest.objectHash}` && manifest.slotKey === capture.slotKey && manifest.basketVersion === capture.basketVersion && manifest.expectedIdsHash === capture.expectedIdsHash && manifest.itemCount === capture.items.length, 'manifest_capture_mismatch');
    const ids = manifest.lots.flatMap(l => l.itemIds);
    check(ids.length === this.basket.itemIds.length && new Set(ids).size === ids.length && this.basket.itemIds.every(id => ids.includes(id)), 'manifest_lots_incomplete');
    check(manifest.lots.every((lot, index) => lot.index === index && lot.hash === digest(lot.itemIds.map(id => capture.items.find(r => r.id === id))) && lot.itemIds.every(id => capture.items.find(r => r.id === id).category === lot.category)), 'manifest_lot_hash_mismatch');
    return {manifest: copy(manifest), capture};
  }
  readLotReceipt(id, index) {
    this.state.stats.receiptReads++;
    const receipt = this.state.lotReceipts[`${id}/${index}`];
    if (!receipt) return null;
    const lot = this.state.manifests[id]?.lots[index];
    check(lot && receipt.captureId === id && receipt.index === index && receipt.hash === lot.hash && receipt.count === lot.itemIds.length, 'lot_receipt_mismatch');
    return copy(receipt);
  }
  readCaptureReceipt(id) {
    this.state.stats.receiptReads++;
    const receipt = this.state.captureReceipts[id];
    if (!receipt) return null;
    const manifest = this.state.manifests[id], payload = this.state.replayPayloads[id];
    check(manifest && receipt.captureId === id && receipt.slotKey === manifest.slotKey && receipt.objectHash === manifest.objectHash && receipt.itemCount === manifest.itemCount && typeof payload === 'string' && digest(payload) === manifest.objectHash, 'capture_receipt_mismatch');
    return copy(receipt);
  }
  importLot(id, index, {fault = null} = {}) {
    check(this.state.writer === null, 'single_writer_required');
    this.state.writer = id;
    try {
      const {manifest, capture} = this.verifiedManifest(id), lot = manifest.lots[index];
      check(lot, 'unknown_lot');
      const existing = this.readLotReceipt(id, index);
      if (existing) { check(existing.hash === lot.hash, 'receipt_hash_mismatch'); return {alreadyApplied: true}; }
      // Copy-on-write emulates the all-or-nothing storage transaction boundary.
      // It does not prove that any deployed endpoint uses a D1 transaction.
      const draftRows = copy(this.state.staging[id] ?? {});
      const rows = lot.itemIds.map(itemId => copy(capture.items.find(r => r.id === itemId)));
      check(digest(rows) === lot.hash, 'lot_hash_mismatch');
      for (const row of rows) draftRows[row.id] = row;
      if (fault === 'before_commit') throw new Error('d1_503_before_commit');
      const receipt = {captureId: id, index, hash: lot.hash, count: rows.length};
      this.state.staging[id] = draftRows;
      this.state.lotReceipts[`${id}/${index}`] = receipt;
      this.state.stats.lotWrites++;
      this.state.events.push({event: 'lot_committed', captureId: id, index});
      if (fault === 'after_commit') throw new Error('d1_503_ack_lost');
      return {alreadyApplied: false};
    } finally { this.state.writer = null; }
  }
  consolidate(id, {fault = null} = {}) {
    const durableReceipt = this.readCaptureReceipt(id);
    if (durableReceipt) return durableReceipt;
    const {manifest, capture} = this.verifiedManifest(id);
    for (const lot of manifest.lots) {
      const receipt = this.readLotReceipt(id, lot.index);
      check(receipt && receipt.hash === lot.hash && receipt.count === lot.itemIds.length, 'missing_lot_receipt');
    }
    const rows = this.state.staging[id] ?? {};
    check(Object.keys(rows).length === this.basket.itemIds.length && this.basket.itemIds.every(itemId => rows[itemId]), 'staging_items_incomplete');
    check(capture.items.every(row => canonical(rows[row.id]) === canonical(row)), 'staging_hash_mismatch');
    const observations = copy(this.state.observations), current = copy(this.state.current);
    for (const row of capture.items) {
      // A changed commodity feed must not duplicate unchanged auction data.
      // Basket/category attribution belongs to the capture, not source identity.
      // An explicit absent marker needs both feeds as its source evidence.
      const sourceIdentity = capture.feeds.filter(f => row.feed === null || f.kind === row.feed).sort((a,b) => a.kind.localeCompare(b.kind)).map(f => [f.kind, f.at, f.sha256]);
      const {category, ...scientificRow} = row;
      const observationKey = digest([capture.market, sourceIdentity, scientificRow]);
      observations[observationKey] ??= {market: capture.market, row: copy(row), sourceIdentity, firstRetrievedAt: capture.retrievedAt};
      const key = `${capture.market}/${row.id}`;
      const sourceAt = row.at ?? Math.min(...capture.feeds.map(f => f.at));
      const previous = current[key];
      if (!previous || sourceAt > previous.sourceAt || sourceAt === previous.sourceAt && capture.retrievedAt > previous.retrievedAt) current[key] = {captureId: id, sourceAt, retrievedAt: capture.retrievedAt, row: copy(row)};
    }
    if (fault === 'before_commit') throw new Error('d1_consolidation_503');
    const receipt = {captureId: id, slotKey: capture.slotKey, objectHash: manifest.objectHash, itemCount: capture.items.length, sourceTimes: capture.feeds.map(f => ({kind: f.kind, at: f.at})), retrievedAt: capture.retrievedAt, status: 'consolidated'};
    this.state.observations = observations;
    this.state.current = current;
    this.state.captureReceipts[id] = receipt;
    this.state.replayPayloads[id] = canonical(capture);
    this.state.slots[capture.slotKey].state = 'consolidated';
    this.state.stats.consolidations++;
    if (fault === 'after_commit') throw new Error('d1_consolidation_ack_lost');
    return copy(receipt);
  }
  importAll(id, {faultOnce = null} = {}) {
    const durableReceipt = this.readCaptureReceipt(id);
    if (durableReceipt) return durableReceipt;
    const {manifest} = this.verifiedManifest(id);
    for (const lot of manifest.lots) {
      const existing = this.readLotReceipt(id, lot.index);
      if (existing) { check(existing.hash === lot.hash, 'receipt_hash_mismatch'); continue; }
      try { this.importLot(id, lot.index, {fault: faultOnce?.index === lot.index ? faultOnce.fault : null}); }
      catch (error) {
        if (!error.message.startsWith('d1_503')) throw error;
        const read = this.readLotReceipt(id, lot.index);
        if (read) check(read.hash === lot.hash, 'receipt_hash_mismatch');
        else this.importLot(id, lot.index);
      }
    }
    return this.consolidate(id);
  }
  drainReady(captureIds, {now, maxSteps = 10000, beforeStep = () => null, faultFor = () => null} = {}) {
    // One synchronous worker in this reference model. A real adapter requires
    // an atomic lease/queue consumer, not a SELECT followed by an UPDATE.
    const pending = new Set(captureIds), completed = [], suspended = [];
    for (let step = 0; step < maxSteps; step++) {
      const added = beforeStep(step);
      if (added) pending.add(added);
      const eligible = [...pending].filter(id => {
        const slot = this.state.slots[this.state.manifests[id]?.slotKey];
        return slot && slot.state !== 'suspended' && (!slot.retryAt || slot.retryAt <= now);
      }).sort((a,b) => this.state.slots[this.state.manifests[b].slotKey].dueAt - this.state.slots[this.state.manifests[a].slotKey].dueAt || a.localeCompare(b));
      if (!eligible.length) break;
      const id = eligible[0], slot = this.state.slots[this.state.manifests[id].slotKey];
      let attemptedLot = null;
      try {
        const {manifest} = this.verifiedManifest(id);
        const missing = manifest.lots.find(lot => !this.readLotReceipt(id, lot.index));
        if (missing) {
          attemptedLot = missing;
          this.importLot(id, missing.index, {fault: faultFor(id, missing.index)});
          slot.importFailures = 0;
        } else {
          this.consolidate(id);
          pending.delete(id);
          completed.push(id);
        }
      } catch (error) {
        if (attemptedLot && error.message.startsWith('d1_503')) {
          const receipt = this.readLotReceipt(id, attemptedLot.index);
          if (receipt && receipt.hash === attemptedLot.hash && receipt.count === attemptedLot.itemIds.length) {
            slot.importFailures = 0;
            this.state.events.push({event:'lot_acknowledged_by_receipt',captureId:id,index:attemptedLot.index});
            continue;
          }
        }
        slot.importFailures = (slot.importFailures ?? 0) + 1;
        slot.retryAt = now + 15 * 60_000;
        slot.error = error.message;
        if (slot.importFailures >= 3) { slot.state = 'suspended'; suspended.push(id); pending.delete(id); }
        this.state.events.push({event: 'import_deferred', captureId: id, error: error.message, retryAt: slot.retryAt});
      }
    }
    return {pending: [...pending], completed, suspended};
  }
  markCalculation(id, status) {
    check(this.state.captureReceipts[id], 'calculation_requires_consolidation');
    check(['pending', 'failed', 'complete'].includes(status), 'invalid_calculation_status');
    this.state.calculations[id] = status;
  }
  cleanup(id, {calculationNeedsCapture = false} = {}) {
    const manifest = this.state.manifests[id];
    const receipt = this.readCaptureReceipt(id); // Required durable reread.
    check(manifest && receipt && receipt.objectHash === manifest.objectHash, 'cleanup_receipt_required');
    const replayPayload = this.state.replayPayloads[id];
    check(typeof replayPayload === 'string' && digest(replayPayload) === receipt.objectHash, 'cleanup_replay_data_required');
    if (calculationNeedsCapture) check(this.state.calculations[id] === 'complete', 'cleanup_calculation_pending');
    delete this.state.objects[manifest.objectKey];
    this.state.events.push({event: 'capture_cleaned_after_receipt', captureId: id});
  }
  retentionAlerts(now) {
    return Object.values(this.state.slots).filter(slot => slot.captureId && !this.state.captureReceipts[slot.captureId] && now - slot.dueAt >= 48 * HOUR).map(slot => ({slotKey: slot.slotKey, captureId: slot.captureId, ageHours: (now - slot.dueAt) / HOUR, action: 'retain_and_escalate'}));
  }
  rebuildTracking() {
    return Object.values(this.state.slots).sort((a,b) => a.dueAt-b.dueAt || a.market.localeCompare(b.market)).map(slot => {
      const id = slot.captureId, manifest = this.state.manifests[id], receipt = this.state.captureReceipts[id];
      const raw = id && (this.state.objects[id] ?? this.state.replayPayloads[id]);
      const capture = raw ? JSON.parse(raw) : null;
      const calculation = this.state.calculations[id] ?? null;
      return {slotKey: slot.slotKey, market: slot.market, dueAt: slot.dueAt, startedAt: slot.startedAt ?? null, captureId: id, state: receipt ? (calculation === 'failed' ? 'calculation_failed' : 'consolidated') : slot.state === 'suspended' ? 'suspended' : manifest ? 'archived_d1_pending' : slot.state === 'backup_pending' ? 'backup_pending' : 'no_capture', archiveAttempts: slot.attempts ?? 0, importFailures: slot.importFailures ?? 0, retryAt: slot.retryAt ?? null, error: slot.error ?? null, claim: slot.claim ?? null, confirmedLots: id ? Object.values(this.state.lotReceipts).filter(r => r.captureId === id).length : 0, expectedLots: manifest?.lots.length ?? 0, sourceTimes: capture?.feeds.map(f => ({kind:f.kind,at:f.at})) ?? [], retrievedAt: capture?.retrievedAt ?? null};
    });
  }
}
