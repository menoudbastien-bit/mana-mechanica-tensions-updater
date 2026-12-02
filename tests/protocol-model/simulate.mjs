import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {ProtocolModel, HOUR, PILOT_MARKETS} from './protocol.mjs';
import {START, syntheticBasket, fixtureCapture} from './fixtures.mjs';

export function runPilotSimulation() {
  const basket=syntheticBasket(674);
  let model=new ProtocolModel({basket,lotSize:50});
  const captures=[],delayed=[];
  const pauseHours=[12,13,14];
  for(let hour=0;hour<48;hour++)for(const market of PILOT_MARKETS)model.expect(market,START+hour*HOUR);
  let backlogDuringPause=0, delayedConsolidations=0;
  for(let hour=0;hour<48;hour++) {
    for(const market of PILOT_MARKETS) {
      const capture=fixtureCapture(market,hour,{basket});
      const manifest=model.archive(capture);
      captures.push({capture,manifest});
      if(pauseHours.includes(hour)) delayed.push({capture,manifest});
      else model.importAll(manifest.captureId,{faultOnce:hour===15?{index:0,fault:'after_commit'}:null});
    }
    if(hour===14) {
      backlogDuringPause=model.rebuildTracking().filter(row=>row.state==='archived_d1_pending').length;
      assert.equal(backlogDuringPause,6);
      assert.equal(new Set(delayed.map(x=>x.manifest.captureId)).size,6);
      for(const {manifest} of delayed)model.verifiedManifest(manifest.captureId);
      // Restart the importer: only durable model state is restored, with no
      // pendingUploads process Map and no precomputed tracking spreadsheet.
      model=ProtocolModel.restore(JSON.stringify(model.snapshot()));
    }
    if(hour===15) {
      // Fresh hour 15 has consolidated first. Replay older captures out of
      // order and redeliver every notification to test deduplication.
      const freshCurrent=structuredClone(model.state.current);
      for(const {capture,manifest} of [...delayed].reverse()) {
        model.importAll(manifest.captureId);
        model.importAll(manifest.captureId);
        const receipt=model.state.captureReceipts[manifest.captureId];
        assert.equal(receipt.retrievedAt,capture.retrievedAt);
        assert.deepEqual(receipt.sourceTimes,capture.feeds.map(f=>({kind:f.kind,at:f.at})));
        delayedConsolidations++;
      }
      assert.deepEqual(model.state.current,freshCurrent);
    }
  }
  const rebuilt=ProtocolModel.restore(JSON.stringify(model.snapshot())).rebuildTracking();
  const expectedObservations=96*basket.itemIds.length;
  const actualObservations=Object.keys(model.state.observations).length;
  assert.equal(actualObservations,expectedObservations);
  assert.ok(rebuilt.every(row=>row.state==='consolidated'));
  return {
    kind:'LOCAL_CONTRACT_SIMULATION_NOT_REMOTE_PILOT',
    baselineCommit:'8f0eef06e12596dc8fdbcae684aa8dbfd167cdea',
    syntheticData:true, syntheticBasketVersion:basket.version, itemsPerCapture:basket.itemIds.length,
    markets:PILOT_MARKETS.map(m=>({id:m.id,houseId:m.houseId,physicalKey:m.physicalKey,phaseMinuteUTC:m.minute})),
    simulatedStartUTC:new Date(START).toISOString(),simulatedEndExclusiveUTC:new Date(START+48*HOUR).toISOString(),
    pauseHoursUTC:pauseHours.map(h=>new Date(START+h*HOUR).toISOString()),
    expectedSlots:96,archivedCaptures:captures.length,consolidatedCaptures:Object.keys(model.state.captureReceipts).length,
    backlogDuringPause,delayedConsolidations,currentPriceRegressions:0,duplicateObservations:actualObservations-expectedObservations,
    sourceObservationRows:actualObservations,lotReceipts:Object.keys(model.state.lotReceipts).length,
    reconstructedTrackingRows:rebuilt.length,timestampsPreserved:true,
    delayedCaptures:delayed.map(({capture,manifest})=>({market:capture.market,slotKey:capture.slotKey,captureId:manifest.captureId,retrievedAt:new Date(capture.retrievedAt).toISOString(),sourceTimes:capture.feeds.map(f=>({kind:f.kind,at:new Date(f.at).toISOString()})),consolidated:true})),
    limitations:['Aucune API Blizzard, R2, D1 ou Google Sheets réelle utilisée.','674 identifiants synthétiques; le panier publié doit être figé et contrôlé avant pilote distant.','Atomicité et exclusion mutuelle simulées; les adaptateurs Cloudflare et notifications restent à implémenter et vérifier.','Les 96 créneaux simulés ne prouvent aucune ponctualité GitHub ou disponibilité du déclencheur indépendant.'],
  };
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url))process.stdout.write(JSON.stringify(runPilotSimulation(),null,2)+'\n');
