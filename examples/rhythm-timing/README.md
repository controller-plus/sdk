# Rhythm timing

From the SDK root, run `node examples/rhythm-timing/server.mjs` and open [http://127.0.0.1:49820/](http://127.0.0.1:49820/). Scan the page's QR with a phone. For a physical phone, start with `PUBLIC_ORIGIN=http://YOUR_LAN_IP:49820 node examples/rhythm-timing/server.mjs`, replacing the placeholder with this computer's reachable address. This example uses local touch controls and needs no external service or build. Stop it with Ctrl-C.

The game schedules sixteen beats in Node's monotonic clock. The shared page estimates the difference between that clock and its own with five short `/clock` requests, keeping the shortest round trip. It then anchors browser `performance.now()` to `AudioContext.currentTime` and schedules oscillator clicks in audio seconds. HTTP clock mapping is an estimate; browser audio output latency still needs calibration.

The phone's input `time` already uses the Node host clock. `RhythmJudge` scores rising edges after subtracting the signed correction entered on the shared page. For calibration, use the [sixteen-tap median recipe](https://controller.plus/docs/recipes.html#rhythm-timing-and-calibration); this small example uses a manual correction so its delivery policy is easy to inspect. Repeat calibration after resume or an audio/device change. A returning phone waits for the next song.

Judging allows ±180 ms around a note, with Perfect at ±65 ms. Input older than 400 ms or in the future is rejected. Misses wait until the note's window, correction and delivery grace have elapsed. Outcomes settle in chart order, including the final note, so an older delayed miss cannot erase a newer combo. These are example game policies, not SDK guarantees or anti-cheat rules. `judge.mjs` has deterministic tests in the SDK's main suite.

The page shows names and scores and the phone receives score/combo LCD updates. Host credentials stay inside the server. Headless tests check the timing arithmetic and local server; they do not establish audible output, human calibration accuracy or physical network timing.
