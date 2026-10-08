import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readPlayPreferences, writePlayPreferences, PREFERENCES_KEY } from '../src/preferences.ts';
const defaults = {schemaVersion:1,tonic:'C',mode:'ionian',octaves:[4,3],volume:0.7};

test('restores all settings across an independent reload and preserves the schema', () => {
  const values = new Map();
  const storage = {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  const prefs = {schemaVersion:1,tonic:'F#',mode:'locrian',octaves:[2,6],volume:0.42};
  assert.equal(writePlayPreferences(prefs,storage),true);
  assert.equal(values.has(PREFERENCES_KEY),true);
  assert.deepEqual(readPlayPreferences(storage),prefs);
});

test('invalid JSON, old schema and hostile or out-of-range settings fall back safely', () => {
  for (const value of [null, '{broken', JSON.stringify({...defaults,schemaVersion:2}),
    JSON.stringify({...defaults,mode:'__proto__'}), JSON.stringify({...defaults,tonic:'H'}),
    JSON.stringify({...defaults,octaves:[0,7]}), JSON.stringify({...defaults,volume:2}),
    JSON.stringify({...defaults,octaves:[4]}), JSON.stringify({...defaults,volume:'0.5'})]) {
    assert.deepEqual(readPlayPreferences({getItem:()=>value}),defaults);
  }
});

test('blocked browser storage is non-fatal on both reads and writes', () => {
  const storage = {getItem:()=>{throw new Error('blocked');},setItem:()=>{throw new Error('quota');}};
  assert.deepEqual(readPlayPreferences(storage),defaults);
  assert.equal(writePlayPreferences(defaults,storage),false);
  assert.equal(writePlayPreferences({...defaults,volume:NaN},storage),false);
});
