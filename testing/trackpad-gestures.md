# Trackpad gesture contract

The browser, iOS and Android implement the same state machine. `trackpad-vectors.json`
is its canonical recorded-input fixture. Native repositories carry byte-identical copies
in their test resources. These are deterministic synthetic input recordings, not hardware
measurements. Coordinates are logical screen points; timestamps are monotonic milliseconds.

| State or transition | Rule |
| --- | --- |
| First contact | Flush the old mode, report the count, remember the first landing time. |
| One contact | Accumulate pointer movement at 1.7 units per point. |
| Two or more contacts | Accumulate scroll movement at 1.7 / contact count / 3 units per point. |
| Contact count changes | Consume final coordinates and flush the old mode before reporting the new count. Each surviving contact keeps its own latest position as its movement baseline. |
| Tap | All contacts lifted, exactly one contact was used, duration <260 ms, travel always <6 points. Send left down/up. |
| Possible second tap | A first contact lands <300 ms after the preceding left tap's release. Keep its small movements pending. A second stationary tap sends another down/up. |
| Tap then drag | The possible second tap reaches 6 points of travel. Send left down once, then its buffered movement. Release on final lift. |
| Hold then drag | One unmoved contact reaches 450 ms. Send left down once; release on final lift. |
| Two-finger tap | All contacts lifted, exactly two contacts used, total duration <320 ms from first landing, neither contact ever reached 6 points, and no drag occurred. Send right down/up only now. |
| Third contact | Permanently disqualify clicks for this gesture. |
| Another finger during drag | Flush movement and release left before reporting the new count. |
| Cancellation, surface loss or disconnect | Cancel frame and hold callbacks; discard unsent movement; report cancelled zero contacts if advertised; release a held button once; clear the previous tap. |

Crossing the travel threshold is sticky, even if a finger returns to its starting point.
A replacement third contact also disqualifies a click. Intermediate lifts retain the gesture's click eligibility flags and first landing time.
The 450 ms hold never restarts on a remaining finger after a multi-contact gesture.

Frame batches send fractions. A large batch is split into ±200 pointer or ±50 scroll
packets per axis, subtracting every emitted packet from the accumulator. The complete
sum is delivered; no rounding remainder or excess is dropped. Only cancellation clears
unsent motion. Hosts supply native double-click counts. Contact events are optional and
sent only when the trackpad's `touchEvent` field is a nonempty string.

Run `node --test tests/trackpad-gesture.test.mjs tests/trackpad-browser.test.mjs` for the
pure machine and the actual painted surface in one headless Chrome. The native suites
are `TrackpadGestureTests` (XCTest) and `TrackpadGestureTest` (JUnit).
