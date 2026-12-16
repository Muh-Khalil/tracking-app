import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isStill, parseNet, predictProbs, toAppLabels, STILL } from '../src/model/kuharNet';

// Optional end-to-end check on real KU-HAR recordings: same path as the app (stillness check, model,
// label merge). Needs the model file and the dataset folder:
//   KUHAR_DATA="D:/.../Trimmed_raw_data/2.Trimmed_raw_data" pnpm test
const MODEL_FILE = process.env.KUHAR_MODEL ?? 'public/model/har_model.json';
const DATA = process.env.KUHAR_DATA ?? '';
const EXPECT: Record<string, string> = {
  '0.Stand': STILL, '1.Sit': STILL, '5.Lay': STILL, '11.Walk': 'walking', '14.Run': 'running',
  '15.Stair-up': 'stairs', '16.Stair-down': 'stairs', '8.Jump': 'jump',
};

describe.skipIf(!existsSync(MODEL_FILE) || !DATA || !existsSync(DATA))('real KU-HAR recordings', () => {
  it('labels recordings of each activity correctly most of the time', () => {
    const net = parseNet(JSON.parse(readFileSync(MODEL_FILE, 'utf8')));
    const report: string[] = [];
    for (const [dir, want] of Object.entries(EXPECT)) {
      const files = readdirSync(join(DATA, dir)).filter((f) => f.endsWith('.csv')).sort();
      // spread over the folder so several different people are included
      const pick = [0, 0.2, 0.4, 0.6, 0.8, 0.99].map((q) => files[Math.floor(q * (files.length - 1))]);
      let n = 0, ok = 0;
      for (const f of new Set(pick)) {
        const rows = readFileSync(join(DATA, dir, f), 'utf8').trim().split(/\r?\n/).map((l) => l.split(',').map(Number))
          .map((r) => [r[1], r[2], r[3], r[5], r[6], r[7]]);
        for (let b = 0; b + net.window <= rows.length && b < net.window * 6; b += net.window) {
          const win = rows.slice(b, b + net.window);
          const label = isStill(win) ? STILL : toAppLabels(net.classes, predictProbs(net, win)).label;
          n++; if (label === want) ok++;
        }
      }
      report.push(`${dir.padEnd(14)} -> ${want.padEnd(8)} ${ok}/${n}`);
      expect(ok / n, `${dir}: ${ok}/${n}`).toBeGreaterThan(0.7);
    }
    console.log('\n' + report.join('\n'));
  });
});
