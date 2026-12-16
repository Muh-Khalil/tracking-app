// "Check the model": compare what the app showed with what you said you were really doing, with times.

/** One prediction: what the app showed at a moment, and what you said you were doing. */
export interface CheckEntry {
  at: number;            // epoch ms (end of the 3 s the prediction is about)
  shown: string;         // label on screen
  raw: string;           // what the model said for this single window, before smoothing
  confidence: number;    // model confidence for `raw`
  truth: string | null;  // what you picked as your real activity, if anything
}

/** A stretch of time where the app showed the same label (and you had picked the same real activity). */
export interface Run { start: number; end: number; shown: string; truth: string | null; n: number }

/** Join predictions that follow each other with the same label into runs, oldest first. */
export function toRuns(log: CheckEntry[], maxGapMs = 5000): Run[] {
  const runs: Run[] = [];
  for (const e of log) {
    const r = runs[runs.length - 1];
    if (r && r.shown === e.shown && r.truth === e.truth && e.at - r.end <= maxGapMs) { r.end = e.at; r.n++; }
    else runs.push({ start: e.at, end: e.at, shown: e.shown, truth: e.truth, n: 1 });
  }
  return runs;
}

export interface Score { n: number; ok: number; per: { truth: string; n: number; ok: number; mostShown: string }[] }

/** Of the predictions made while a real activity was picked: how many showed that activity. */
export function score(log: CheckEntry[]): Score {
  const per = new Map<string, { n: number; ok: number; shown: Map<string, number> }>();
  let n = 0, ok = 0;
  for (const e of log) {
    if (e.truth === null) continue;
    const p = per.get(e.truth) ?? { n: 0, ok: 0, shown: new Map<string, number>() };
    p.n++; n++;
    if (e.shown === e.truth) { p.ok++; ok++; }
    p.shown.set(e.shown, (p.shown.get(e.shown) ?? 0) + 1);
    per.set(e.truth, p);
  }
  return { n, ok, per: [...per.entries()].map(([truth, p]) => ({ truth, n: p.n, ok: p.ok,
    mostShown: [...p.shown.entries()].sort((a, b) => b[1] - a[1])[0][0] })) };
}

const two = (v: number) => String(v).padStart(2, '0');
/** Clock time with seconds, e.g. 14:32:05 */
export function fmtClock(t: number) { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; }

/** One row per prediction, for a report or a spreadsheet. */
export function checkCsv(log: CheckEntry[]): string {
  const rows = log.map((e) => [fmtClock(e.at), e.at, e.truth ?? '', e.shown, e.raw, e.confidence.toFixed(3),
    e.truth === null ? '' : e.shown === e.truth ? 'yes' : 'no'].join(','));
  return ['time,ts_ms,i_was_doing,app_showed,model_said_this_window,model_confidence,match', ...rows].join('\n');
}
