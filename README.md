# trackapp

A browser-based mobile app (PWA) that records **GPS, accelerometer and gyroscope** data on the phone,
shows a **live map** with today's route, keeps a **history** of routes, stops and trips, and stores
everything **only on the phone** (IndexedDB, with localStorage for settings). No login, no database.

Activity recognition is a **hook**: the app cuts 2.56 s sensor windows and hands them to
`src/model/predictor.ts`. Until you connect your model, windows are stored with the label `unlabelled`.

## Screens

| Screen | What it does |
| --- | --- |
| Splash + consent | First run explains what is collected; tracking cannot start until the user agrees |
| Track | Start / Pause / Stop, "Tracking ON" banner, live map, current activity, GPS accuracy, speed, live sensor bars |
| History | Pick a day: route coloured by activity, activity timeline, stops (50 m for 3+ min) and trips |
| Data | Storage used, counts, Export CSV / JSON, Copy JSON, Recording mode (labelled raw 50 Hz data for training), Clear |
| Settings | GPS interval (1 to 60 s), accuracy filter, raw vs smoothed path, activity model choice and endpoint, GPS speed rule, simulated sensors, withdraw consent |

## Run it

Needs Node 18+.

```bash
npm install
npm run dev            # http://localhost:5173 on this computer
npm test               # unit tests (windowing, Kalman filter, stops/trips)
npm run build          # static files in dist/ (host anywhere that serves HTTPS)
```

On a computer there is no GPS or motion sensor: turn on **Settings → Simulated sensors**, then tap Start.
**Data → Add a sample day** fills yesterday with a synthetic day so History can be tried.

## Run it on a phone (sensors need HTTPS)

Browsers only give GPS and motion data to pages on **HTTPS** (or `localhost`). Pick one:

1. **Self-signed HTTPS on your Wi-Fi** (quickest)
   ```bash
   HTTPS=1 npm run dev          # Windows PowerShell: $env:HTTPS=1; npm run dev
   ```
   Open the `https://192.168.x.x:5173` address it prints on the phone (same Wi-Fi), accept the
   certificate warning, then allow Location and Motion when asked.
2. **Tunnel** (works from anywhere, real certificate)
   ```bash
   npm run dev
   cloudflared tunnel --url http://localhost:5173      # or: ngrok http 5173
   ```
   Open the `https://….trycloudflare.com` link on the phone.
3. **Static hosting**: `npm run build` and upload `dist/` to any HTTPS host (GitHub Pages, Netlify, Vercel).

Then use the browser's **Add to Home screen** to install it like an app.

Phone notes:
- **iPhone**: motion permission is asked when you tap Start (Safari requires a tap).
- **Keep the screen on** while tracking. The app holds a screen wake lock, but browsers stop sensors when
  the phone locks or the app is in the background. Background tracking needs a native app (future work).
- Data stays in that browser on that phone. Export before clearing site data or switching browsers.

## Plugging in your activity model

Everything is in **`src/model/`**. The window passed to the model:

- `samples`: 128 rows × 6 values `[ax, ay, az, gx, gy, gz]` at 50 Hz (UCI HAR layout)
- acceleration **including gravity in g** (m/s² ÷ 9.80665), rotation rate in **rad/s**
- **not normalised**: apply the same scaler you used in training
- also `startTs`, `endTs`, `sampleRate` and the latest `gpsSpeed` (m/s)

The model returns `{ label, confidence, probs?, model? }`. A new window arrives every 1.28 s (50 % overlap);
the label on screen only changes when a new label comes twice in a row, and predictions under 50 %
confidence are ignored. Labels `walking, running, sitting, standing, stairs,
vehicle` get their own colours; any other label still works.

Choose one in **Settings → Activity model**:

**A. Model server (optional, not used by this project)**
The app can also send each window to a server of your own that runs a model. No server code ships
with this project; the trained model runs in the app instead (option B). To use a server anyway,
pick **Model server** in Settings and enter its `https://…/predict` address.

Request: `POST {"window": [[ax, ay, az, gx, gy, gz] × 128]}`
Reply: `{"label": "walking", "confidence": 0.93, "probs": {...}, "model": "har-v1"}`

If the server is slow or unreachable, tracking continues and those windows are saved as `unknown`.

**B. In-app model (works offline): the KU-HAR CNN + BiGRU from `app.ipynb`**
The trained Keras model runs inside the app in plain TypeScript (`src/model/kuharNet.ts`), with no
server and no ML library.

1. In Colab, run the last section of `app.ipynb` (**Export the model for the phone app**). It loads
   `best_model.keras` and `scaler.npz` from Drive and downloads `har_model.json`.
2. Put the file at `public/model/har_model.json`.
3. `npm test` now also checks that the app gives the same probabilities as Keras for the test
   windows stored in that file.
4. In the app pick **Settings → Activity model → In-app model**.

What the app feeds this model is different from the 128 x 6 window above, because it must match
KU-HAR, the data the model was trained on: the last **3 s at 100 Hz (300 rows x 6)**, acceleration
**without gravity in m/s²** and rotation in rad/s (`SensorWindow.kuhar`, built in `lib/tracker.ts`).
The first prediction therefore appears after about 4 s.

The 18 KU-HAR classes are merged into the app's labels by adding their probabilities: Stand, Sit,
Lay, Talk-stand and Talk-sit → `still`; Walk, Walk-backwards and Walk-circle → `walking`; Run →
`running`; Stair-up and Stair-down → `stairs`. The other classes keep their own names (`jump`,
`pick`, `push-up`, `sit-up`, `stand-sit`, `lay-stand`, `table-tennis`).

Standing, sitting and lying are one label on purpose: KU-HAR has gravity removed, so nothing in the
signal says which way up the body is, and the model mixes the three up. Before the model is asked,
the app also checks how much the phone moved in the 3 s (acceleration under 0.5 m/s² RMS and rotation
under 0.2 rad/s RMS counts as `still`); in the training data every Stand, Sit and Lay window is under
those limits and no walking, running, stairs, jump, pick, push-up or sit-up window is.

**Checking the model yourself**: on the Track screen, the activity card shows the model's top three
guesses, and the **Check the model** card lists every prediction with its clock time. Pick what you
are really doing in "I am really doing" and each prediction is marked right or wrong, with a running
score per activity. **Save as CSV** exports one row per prediction (time, what you did, what the app
showed, what the model said, confidence, match). The list is kept in memory for the current session.

Limits to know about: KU-HAR was recorded with the phone in a **waist pouch**, so carry the phone
the same way for best results; phone browsers deliver about 60 motion readings per second, which the
app stretches to 100 Hz; and the model has no `vehicle` class (the GPS speed rule below adds it).

**GPS speed rule**: with a model connected, more than 8 m/s for 30 s overrides the label to `vehicle`
(toggle in Settings, so you can report accuracy with and without it).

## What is stored

| Store | Contents |
| --- | --- |
| localStorage | settings, consent time, last session id |
| IndexedDB `sessions` | id, start, end |
| IndexedDB `points` | ts, lat, lon, accuracy, speed, Kalman-smoothed lat/lon, session |
| IndexedDB `activities` | start, end, label, average confidence, windows merged (equal consecutive labels merged) |
| IndexedDB `recordings` | Recording mode only: raw 50 Hz samples `[t, ax, ay, az, gx, gy, gz]` + label |

GPS cleaning: fixes worse than the accuracy limit (default 30 m), duplicate timestamps and jumps over
70 m/s are dropped. One point is kept every N seconds (default 5). The app asks the browser to keep the
data persistent and warns when storage passes 80 %.

## Exports

- `trackapp-points-*.csv`: one row per GPS point (raw and smoothed)
- `trackapp-activities-*.csv`: activity segments
- `trackapp-recordings-*.csv`: Recording mode samples, one row per 50 Hz sample, ready for training
- `trackapp-*.json`: everything

## Project layout

```
src/
  model/predictor.ts      <- the model hook (placeholder / http / in-app)
  model/customModel.ts    <- in-app model: loads public/model/har_model.json
  model/kuharNet.ts       the KU-HAR CNN + BiGRU forward pass in TypeScript
  lib/tracker.ts          tracking engine: sensors, sessions, windows, saving
  lib/windowing.ts        50 Hz resampler, 128/64 windows, label smoothing, unit conversion
  lib/check.ts            "Check the model": timed runs, score, CSV
  lib/geo.ts              haversine, Kalman filter, GPS cleaning, stops/trips
  lib/db.ts               IndexedDB stores
  lib/settings.ts         localStorage settings
  lib/exporter.ts         CSV / JSON export, storage usage
  lib/simulator.ts        simulated sensors for desktop testing
  screens/                Splash, Consent, Track, History, Data, Settings
tests/                    Vitest unit tests
```

Map tiles © OpenStreetMap contributors. For heavy use, switch to a tile provider with an API key
(OpenStreetMap's tile servers are for light use).
