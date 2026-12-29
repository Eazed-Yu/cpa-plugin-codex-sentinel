// Optional independent conformance check: Node 22+ and an unpacked lmfpd-sdk@0.4.0.
// No network access, execution service or API key required.
import assert from 'node:assert/strict';
import { mkdtemp, copyFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.argv[2]);
const metadata = JSON.parse(await readFile(join(root,'package.json')));
assert.equal(metadata.name,'lmfpd-sdk');
assert.equal(metadata.version,'0.4.0');
const {loadDetector} = await import(pathToFileURL(join(root,'index.js')));
const fixtures = JSON.parse(await readFile(new URL('../internal/fingerprint/testdata/analyze.json',import.meta.url)));
const dir = await mkdtemp(join(tmpdir(),'sentinel-dubias-'));
try {
  for(const file of ['models.json','shared_detector.bin']) {
    await copyFile(new URL('../internal/fingerprint/data/'+file,import.meta.url), join(dir,file==='models.json'?'unified_bank.json':file));
  }
  const detector = await loadDetector({source:dir});
  let count=0, maxDelta=0;
  for(const {name,outputs,expected} of fixtures){
    const out=detector.analyze(outputs);
    assert.equal(out.decision,expected ? expected.decision || 'scored' : 'unscorable',name);
    assert.equal(out.results.length,expected?.results?.length || 0,name);
    for(const [index,actual] of out.results.entries()){
      const want=expected.results[index];
      assert.equal(actual.model,want.model,name);
      assert.equal(actual.probability==null,want.probability==null,name);
      maxDelta=Math.max(maxDelta, Math.abs(actual.score-want.score), Math.abs((actual.probability??0)-(want.probability??0)));
      count++;
    }
  }
  assert.ok(maxDelta<1e-9);
  console.log(`${fixtures.length} cases; ${count} ranked entries; maximum absolute difference ${maxDelta}`);
} finally { await rm(dir,{recursive:true,force:true}); }
