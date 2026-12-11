import { startBridge } from './bridge';

const sim = process.argv.includes('--sim');
await startBridge({ sim });
console.log(sim ? 'bridge on 127.0.0.1:8765 with a fake receiver' : 'bridge on 127.0.0.1:8765 using the real network');
