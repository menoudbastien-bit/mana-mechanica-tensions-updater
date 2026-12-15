import {appendFileSync, readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {currentSlot} from './hourly-batches.mjs';
import {coverage, readSchedule} from './hourly-guard.mjs';

export function trigger({event, ref, created, signal}, now) {
  if (ref === 'refs/heads/main' && ['schedule', 'workflow_dispatch'].includes(event))
    return 'collect';
  if (event !== 'push' || ref !== 'refs/heads/mm-hourly-clock' || created) return 'test';
  if (signal === 'probe\n') return 'probe';
  return signal === new Date(currentSlot(now)).toISOString().replace('.000Z','Z') + '\n'
    ? 'collect' : 'expired';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {GITHUB_EVENT_NAME:event,GITHUB_REF:ref,GITHUB_OUTPUT,MM_CREATED}=process.env;
  const created=MM_CREATED==='true';
  const signal=event==='push' && ref==='refs/heads/mm-hourly-clock' && !created
    ? readFileSync('.clock-source/clock/slot.utc','utf8') : null;
  const action=trigger({event,ref,created,signal},Date.now());
  if (action==='probe') {
    const config=await readSchedule();
    const now=Date.now(), result=coverage(config,currentSlot(now),now);
    console.log(JSON.stringify({action,expected:result.expected,verified:result.verified,
      missing:result.missing.length,pilot:config.snapshotOnly?.itemCount}));
  }
  if (action==='expired') console.log('::warning::Ignoring an invalid or expired clock signal');
  console.log('Trigger decision: '+action);
  appendFileSync(GITHUB_OUTPUT,'collect='+(action==='collect')+'\n');
}
