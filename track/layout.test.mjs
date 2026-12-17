// QWERTZ: y and z trade places in both readers, and swapping back restores everything
import assert from 'node:assert/strict';import {swapYZ} from './learn.js';import {calibration} from '../decoder/calibration.js';import {byChar} from '../decoder/layout.js';import {createDecoder} from '../decoder/index.js';import {describe} from '../read/prompt.js';
const d=await createDecoder(),old=JSON.stringify(calibration.profile),at=(c,i)=>({...{x:byChar[c].x,y:byChar[c].y,hand:byChar[c].hand||'R',finger:byChar[c].finger},t:i*150,conf:i%3?.9:.15}),type=s=>[...s].map(at);
const a=d.decode(type('are you ready for my story')).text;const yBefore=type('y')[0];swapYZ();const b=d.decode(type('are you ready for my story')).text,yAfter=type('y')[0];assert.equal(a.toLowerCase(),b.toLowerCase());assert.notDeepEqual([yBefore.x,yBefore.y],[yAfter.x,yAfter.y]);
swapYZ();assert.equal(JSON.stringify(calibration.profile),old)
// the server keeps its own layout and only gets told that the keys are swapped
assert.match(describe([{...yBefore,conf:.9}],false),/\[y /);assert.match(describe([{...yBefore,conf:.9}],true),/\[z /);console.log('layout ok:',a,'|',b)
