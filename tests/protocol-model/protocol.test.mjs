import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ProtocolModel, HOUR, PILOT_MARKETS, digest, canonical, slotKey, validateCapture} from './protocol.mjs';
import {START, syntheticBasket, fixtureCapture} from './fixtures.mjs';
import {runPilotSimulation} from './simulate.mjs';

const small = () => syntheticBasket(14);
function setup() { const basket = small(); return {basket, model:new ProtocolModel({basket,lotSize:2}), capture:fixtureCapture(PILOT_MARKETS[0],0,{basket})}; }

test('stable slot identity unifies primary and rescue; expired claim can resume', () => {
  const {model} = setup(), market=PILOT_MARKETS[0];
  assert.equal(slotKey(market, START), 'blizzard:eu:111:2026-12-03T00:00:00.000Z');
  assert.equal(model.reserve(market, START, 'primary', START).acquired, true);
  assert.equal(model.reserve(market, START, 'rescue', START+1).acquired, false);
  assert.equal(model.reserve(market, START, 'rescue', START+6*60_000).acquired, true);
});

for (const fault of ['before_object','after_object','corrupt_readback','readback_missing','readback_truncated']) test(`R2 ${fault} blocks manifest and every D1 write`, () => {
  const {model,capture}=setup();
  assert.throws(()=>model.archive(capture,{fault}));
  assert.equal(Object.keys(model.state.manifests).length,0);
  assert.equal(Object.keys(model.state.staging).length,0);
  assert.equal(Object.keys(model.state.captureReceipts).length,0);
  assert.equal(model.rebuildTracking()[0].state,'backup_pending');
  assert.throws(()=>model.importAll(`${capture.slotKey}:${digest(capture)}`),/validated_manifest_required/);
});

test('manifest is written after object verification and a lost archive acknowledgement is recoverable', () => {
  const {model,capture}=setup();
  assert.throws(()=>model.archive(capture,{fault:'after_manifest'}),/r2_ack_lost/);
  assert.deepEqual(model.state.events.map(x=>x.event),['object_written','object_verified','manifest_written']);
  const id=Object.keys(model.state.manifests)[0];
  assert.equal(model.importAll(id).status,'consolidated');
  assert.equal(Object.keys(model.state.manifests).length,1);
});

test('archive retries are idempotent; another content version cannot overwrite the same slot', () => {
  const {model,capture}=setup(), first=model.archive(capture), next=model.archive(capture);
  assert.equal(first.captureId,next.captureId);
  const changed=structuredClone(capture);changed.items[0].min++;
  assert.throws(()=>model.archive(changed),/slot_already_has_different_capture/);
  assert.equal(model.state.objects[first.captureId],canonical(capture));
});

test('create-only R2 collision: identical bytes are reread; divergent existing bytes never produce an acknowledgement', () => {
  const {model,capture}=setup(), id=`${capture.slotKey}:${digest(capture)}`;
  // The object exists but no manifest does: e.g. crash after a conditional put.
  model.state.objects[id]=canonical(capture);
  assert.equal(model.archive(capture).captureId,id);
  const next=setup(), nextId=`${next.capture.slotKey}:${digest(next.capture)}`;
  next.model.state.objects[nextId]='different-existing-bytes';
  assert.throws(()=>next.model.archive(next.capture),/immutable_capture_conflict/);
  assert.equal(next.model.state.objects[nextId],'different-existing-bytes');
  assert.equal(Object.keys(next.model.state.manifests).length,0);
});

test('304 needs a matching source proof, not just the HTTP status', () => {
  const {basket,model}=setup();
  const capture=fixtureCapture(PILOT_MARKETS[0],1,{basket,sourceIndex:0,status:304});
  delete capture.feeds[0].cacheProof;
  assert.throws(()=>model.archive(capture),/unchanged_feed_unproven/);
  const wrong=fixtureCapture(PILOT_MARKETS[0],1,{basket,sourceIndex:0,status:304});
  wrong.feeds[0].cacheProof.basketVersion='OLD';
  assert.throws(()=>model.archive(wrong),/unchanged_feed_unproven/);
  const fabricated=fixtureCapture(PILOT_MARKETS[0],1,{basket,sourceIndex:0,status:304});
  assert.throws(()=>model.archive(fabricated),/unchanged_feed_has_no_archived_proof/);
});

test('two hourly 304 captures have distinct slot identities but no duplicate source observations', () => {
  const {model,basket,capture}=setup(), a=model.archive(capture);
  model.importAll(a.captureId);
  const b=model.archive(fixtureCapture(PILOT_MARKETS[0],1,{basket,sourceIndex:0,status:304}));
  model.importAll(b.captureId);
  assert.notEqual(a.captureId,b.captureId);
  assert.equal(Object.keys(model.state.captureReceipts).length,2);
  assert.equal(Object.keys(model.state.observations).length,basket.itemIds.length);
});

test('a changed commodity feed does not duplicate the unchanged auction feed', () => {
  const {model,basket,capture}=setup(), first=model.archive(capture);
  model.importAll(first.captureId);
  const mixed=fixtureCapture(PILOT_MARKETS[0],1,{basket});
  const unchanged=fixtureCapture(PILOT_MARKETS[0],1,{basket,sourceIndex:0,status:304});
  mixed.feeds[0]=unchanged.feeds[0];
  mixed.items=mixed.items.map(row=>row.feed==='auction'?unchanged.items.find(r=>r.id===row.id):row);
  model.importAll(model.archive(mixed).captureId);
  const changedRows=capture.items.filter(row=>row.feed!=='auction').length;
  assert.equal(Object.keys(model.state.observations).length,basket.itemIds.length+changedRows);
});

test('a basket extension does not duplicate unchanged scientific observations', () => {
  const basket=small(), model=new ProtocolModel({basket});
  model.importAll(model.archive(fixtureCapture(PILOT_MARKETS[0],0,{basket,noListings:false})).captureId);
  const extended=syntheticBasket(15), next=new ProtocolModel({basket:extended,state:model.state});
  const capture=fixtureCapture(PILOT_MARKETS[0],1,{basket:extended,sourceIndex:0,noListings:false});
  next.importAll(next.archive(capture).captureId);
  assert.equal(Object.keys(next.state.observations).length,15);
  assert.equal(Object.keys(next.state.captureReceipts).length,2);
});

test('304 cannot change cached item metrics while reusing its original source hash', () => {
  const {model,basket,capture}=setup();
  model.importAll(model.archive(capture).captureId);
  const corrupt=fixtureCapture(PILOT_MARKETS[0],1,{basket,sourceIndex:0,status:304});
  corrupt.items[0].min=1;
  assert.throws(()=>model.archive(corrupt),/unchanged_feed_has_no_archived_proof/);
});

test('missing, duplicate, wrongly categorized or unexplained absent items block archiving', () => {
  const {basket,capture}=setup();
  const missing=structuredClone(capture);missing.items.pop();
  assert.throws(()=>validateCapture(missing,basket),/capture_items_incomplete/);
  const duplicate=structuredClone(capture);duplicate.items[1]=duplicate.items[0];
  assert.throws(()=>validateCapture(duplicate,basket),/capture_items_incomplete/);
  const category=structuredClone(capture);category.items[0].category='bad';
  assert.throws(()=>validateCapture(category,basket),/item_category_mismatch/);
  const absent=structuredClone(capture);delete absent.items.at(-1).reason;
  assert.throws(()=>validateCapture(absent,basket),/missing_item_marker_invalid/);
});

test('wrong feed market, source time or basket version is rejected', () => {
  const {basket,capture}=setup();
  const market=structuredClone(capture);market.feeds[0].houseId=114;
  assert.throws(()=>validateCapture(market,basket),/feed_identity_mismatch/);
  const time=structuredClone(capture);time.items[0].at++;
  assert.throws(()=>validateCapture(time,basket),/item_source_mismatch/);
  const version=structuredClone(capture);version.basketVersion='wrong';
  assert.throws(()=>validateCapture(version,basket),/basket_version_mismatch/);
});

test('corrupted capture or manifest cannot unlock D1', () => {
  const {model,capture}=setup(), manifest=model.archive(capture), id=manifest.captureId;
  model.state.objects[id]+='x';
  assert.throws(()=>model.importAll(id),/archive_object_unrecoverable/);
  model.state.objects[id]=canonical(capture);
  model.state.manifests[id].lots[0].hash='0'.repeat(64);
  assert.throws(()=>model.importAll(id),/manifest_lot_hash_mismatch/);
  assert.equal(model.state.stats.lotWrites,0);
});

test('503 before transaction commit leaves neither observations nor receipt', () => {
  const {model,capture}=setup(), {captureId:id}=model.archive(capture);
  assert.throws(()=>model.importLot(id,0,{fault:'before_commit'}),/d1_503_before_commit/);
  assert.equal(model.state.staging[id],undefined);
  assert.equal(model.readLotReceipt(id,0),null);
  assert.equal(model.state.stats.lotWrites,0);
  model.importAll(id);
  assert.equal(model.state.captureReceipts[id].itemCount,14);
});

test('503 after transaction commit rereads its capture receipt and never duplicates a lot', () => {
  const {model,capture}=setup(), {captureId:id,lots}=model.archive(capture);
  model.importAll(id,{faultOnce:{index:0,fault:'after_commit'}});
  assert.equal(model.state.stats.lotWrites,lots.length);
  assert.equal(Object.keys(model.state.lotReceipts).length,lots.length);
  assert.ok(model.state.stats.receiptReads>lots.length);
  model.importAll(id);
  assert.equal(model.state.stats.lotWrites,lots.length);
  assert.equal(model.state.stats.consolidations,1);
});

test('partially imported capture stays invisible; missing receipt blocks consolidation', () => {
  const {model,capture}=setup(), {captureId:id}=model.archive(capture);
  model.importLot(id,0);
  assert.throws(()=>model.consolidate(id),/missing_lot_receipt/);
  assert.equal(Object.keys(model.state.current).length,0);
  assert.equal(Object.keys(model.state.observations).length,0);
  assert.equal(model.rebuildTracking()[0].state,'archived_d1_pending');
});

test('corrupt staged data and wrong receipt hash block consolidation', () => {
  const {model,capture}=setup(), {captureId:id,lots}=model.archive(capture);
  for(const lot of lots) model.importLot(id,lot.index);
  model.state.staging[id][1].min++;
  assert.throws(()=>model.consolidate(id),/staging_hash_mismatch/);
  model.state.staging[id][1].min--;
  model.state.lotReceipts[`${id}/0`].hash='0'.repeat(64);
  assert.throws(()=>model.consolidate(id),/lot_receipt_mismatch/);
});

test('a receipt belonging to another capture cannot confirm a lot', () => {
  const {model,capture}=setup(), {captureId:id}=model.archive(capture);
  model.importLot(id,0);
  model.state.lotReceipts[`${id}/0`].captureId='other-capture';
  assert.throws(()=>model.importAll(id),/lot_receipt_mismatch/);
  assert.equal(model.state.captureReceipts[id],undefined);
});

test('process restart from saved local state resumes only missing lots', async () => {
  const {model,capture}=setup(), {captureId:id,lots}=model.archive(capture);
  model.importLot(id,0);
  const dir=await mkdtemp(join(tmpdir(),'mana-protocol-test-'));
  try {
    await writeFile(join(dir,'state.json'),JSON.stringify(model.snapshot()));
    const restored=ProtocolModel.restore(await readFile(join(dir,'state.json'),'utf8'));
    restored.importAll(id);
    assert.equal(restored.state.stats.lotWrites,lots.length);
    assert.equal(restored.state.stats.consolidations,1);
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('lost consolidation response is idempotent on retry', () => {
  const {model,capture}=setup(), {captureId:id,lots}=model.archive(capture);
  for(const lot of lots) model.importLot(id,lot.index);
  assert.throws(()=>model.consolidate(id,{fault:'after_commit'}),/d1_consolidation_ack_lost/);
  model.consolidate(id);
  assert.equal(model.state.stats.consolidations,1);
});

test('older backlog never overwrites a more recent price; original source/retrieval times remain', () => {
  const {model,basket,capture}=setup(), old=model.archive(capture);
  const fresh=fixtureCapture(PILOT_MARKETS[0],3,{basket}), freshManifest=model.archive(fresh);
  model.importAll(freshManifest.captureId);
  const current=structuredClone(model.state.current);
  model.importAll(old.captureId);
  assert.deepEqual(model.state.current,current);
  assert.equal(model.state.captureReceipts[old.captureId].retrievedAt,capture.retrievedAt);
  assert.deepEqual(model.state.captureReceipts[old.captureId].sourceTimes,capture.feeds.map(f=>({kind:f.kind,at:f.at})));
});

test('retention older than 48h alerts without silently deleting unresolved captures', () => {
  const {model,capture}=setup(), {captureId:id}=model.archive(capture);
  assert.equal(model.retentionAlerts(START+50*HOUR).length,1);
  assert.ok(model.state.objects[id]);
  assert.throws(()=>model.cleanup(id),/cleanup_receipt_required/);
});

test('cleanup requires reread receipt and replay data, plus calculations when needed', () => {
  const {model,capture}=setup(), {captureId:id}=model.archive(capture);
  model.importAll(id);
  model.markCalculation(id,'failed');
  assert.throws(()=>model.cleanup(id,{calculationNeedsCapture:true}),/cleanup_calculation_pending/);
  assert.equal(model.rebuildTracking()[0].state,'calculation_failed');
  assert.equal(model.state.captureReceipts[id].status,'consolidated');
  model.markCalculation(id,'complete');
  const raw=model.state.replayPayloads[id];delete model.state.replayPayloads[id];
  assert.throws(()=>model.cleanup(id),/capture_receipt_mismatch/);
  model.state.replayPayloads[id]=raw;
  model.cleanup(id,{calculationNeedsCapture:true});
  assert.equal(model.state.objects[id],undefined);
  assert.equal(model.rebuildTracking()[0].state,'consolidated');
  assert.equal(model.importAll(id).status,'consolidated');
  assert.equal(model.state.stats.consolidations,1);
});

test('a mismatched durable receipt cannot authorize R2 deletion', () => {
  const {model,capture}=setup(), {captureId:id}=model.archive(capture);
  model.importAll(id);
  model.state.captureReceipts[id].captureId='other-capture';
  assert.throws(()=>model.cleanup(id),/capture_receipt_mismatch/);
  assert.ok(model.state.objects[id]);
});

test('one active writer is enforced within the reference adapter', () => {
  const {model,capture}=setup(), {captureId:id}=model.archive(capture);
  model.state.writer='another-capture';
  assert.throws(()=>model.importLot(id,0),/single_writer_required/);
  assert.equal(model.state.stats.lotWrites,0);
});

test('fresh capture takes priority between two old backlog lots', () => {
  const {model,basket,capture}=setup(), old=model.archive(capture);
  let freshId;
  model.drainReady([old.captureId],{now:START+5*HOUR,beforeStep(step){
    if(step===1){freshId=model.archive(fixtureCapture(PILOT_MARKETS[1],3,{basket})).captureId;return freshId;}
  }});
  const writes=model.state.events.filter(x=>x.event==='lot_committed');
  assert.equal(writes[0].captureId,old.captureId);
  assert.equal(writes[1].captureId,freshId);
  assert.equal(model.state.captureReceipts[freshId].status,'consolidated');
  assert.equal(model.state.captureReceipts[old.captureId].status,'consolidated');
});

test('lost responses on successive committed lots never suspend the scheduler', () => {
  const {model,capture}=setup(), {captureId:id,lots}=model.archive(capture);
  const result=model.drainReady([id],{now:START+HOUR,faultFor:()=> 'after_commit'});
  assert.deepEqual(result.completed,[id]);
  assert.deepEqual(result.suspended,[]);
  assert.equal(model.state.stats.lotWrites,lots.length);
  assert.equal(model.state.slots[capture.slotKey].importFailures,0);
  assert.equal(model.state.events.filter(x=>x.event==='lot_acknowledged_by_receipt').length,lots.length);
});

test('three failures at 15-minute spacing suspend one capture and let the other market finish', () => {
  const {model,basket,capture}=setup(), bad=model.archive(capture);
  const good=model.archive(fixtureCapture(PILOT_MARKETS[1],0,{basket}));
  const faultFor=id=>id===bad.captureId?'before_commit':null;
  const first=model.drainReady([bad.captureId,good.captureId],{now:START+HOUR,faultFor});
  assert.ok(first.completed.includes(good.captureId));
  model.drainReady([bad.captureId],{now:START+HOUR+14*60_000,faultFor});
  assert.equal(model.state.slots[capture.slotKey].importFailures,1);
  model.drainReady([bad.captureId],{now:START+HOUR+15*60_000,faultFor});
  const final=model.drainReady([bad.captureId],{now:START+HOUR+30*60_000,faultFor});
  assert.deepEqual(final.suspended,[bad.captureId]);
  assert.ok(model.state.objects[bad.captureId]);
  assert.equal(model.state.writer,null);
  const rebuilt=ProtocolModel.restore(JSON.stringify(model.snapshot())).rebuildTracking().find(row=>row.captureId===bad.captureId);
  assert.equal(rebuilt.state,'suspended');
  assert.equal(rebuilt.importFailures,3);
  assert.equal(rebuilt.retryAt,START+HOUR+45*60_000);
  assert.equal(rebuilt.error,'d1_503_before_commit');
});

test('tracking reconstruction includes expected slots that never started', () => {
  const {model}=setup();
  for(const market of PILOT_MARKETS)model.expect(market,START);
  const rebuilt=ProtocolModel.restore(JSON.stringify(model.snapshot())).rebuildTracking();
  assert.equal(rebuilt.length,2);
  assert.ok(rebuilt.every(row=>row.state==='no_capture'&&row.captureId===null));
});

test('48-hour pilot: 96 slots, six held for 3h, restart, catch-up, no source-time drift or current-price regression', async () => {
  const report=runPilotSimulation();
  assert.equal(report.expectedSlots,96);
  assert.equal(report.archivedCaptures,96);
  assert.equal(report.consolidatedCaptures,96);
  assert.equal(report.backlogDuringPause,6);
  assert.equal(report.delayedConsolidations,6);
  assert.equal(report.currentPriceRegressions,0);
  assert.equal(report.duplicateObservations,0);
  assert.equal(report.reconstructedTrackingRows,96);
  assert.equal(report.timestampsPreserved,true);
  await writeFile(new URL('./simulation-result.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
});
