# Controller+ for the JVM

Phones as game controllers for Java and other JVM games (Java 11 or newer). The library is the **game side**: it connects to a Controller+ host as the game, tracks one seat per stable player id, turns phone input into state and counted presses, and sends private views, public state, sounds and rumble. Players join by QR code, join link or typed code in the phone browser or Controller+ app.

The library has no engine dependency. The Arc game-loop example compiled against Mindustry v160.8 on JDK 21. Game-specific controls and LibGDX runtime behavior are untested. [GameActions](#hooks-for-your-game-loop) shows where an engine's update loop plugs in.

The wire it speaks is [protocol v1](https://controller.plus/docs/protocol.html): JSON over WebSocket, the same as the [Python binding](../python/README.md). Its phone-facing half is the SDK's Node `ControllerHost`, which keeps serving the phone page, QR and seats. Your JVM game connects to it as the host (or to a relay, below).

## What it does

- **Seats by stable player id.** A phone that leaves keeps its seat for a while. When it comes back with its ticket the id is the same, the event is `RESUMED`, and your game state for that id is still there. If you restarted your game while the phone was away, `RESUMED` is the first you hear of it, without `JOIN`: create the player there too.
- **Release on loss.** A leave, a lost phone, a lost connection to the host or a stale-input release makes the player neutral and drops uncollected presses.
- **Counted presses.** Each press is counted when its frame arrives, so a tap that starts and ends between two game frames still counts once. A hold counts once. Three taps count three.
- **No phantom presses.** If delivery stalls, the host releases held input; when the phone's refresh arrives the host marks it `recovered`. The held button comes back without a press. The same holds for this client's own input timeout, for a button already held when your game connects, and after the game's own reconnect.
- **Reconnect.** A lost host connection reconnects by itself, reconciles the roster, and tells you with `DISCONNECTED`, `LEAVE`, then `READY` and `RESUMED`. Bad credentials, an ended room and similar errors stop the retries.
- **Bounded input and output.** Incoming frames over 256 KiB or with out-of-range values are refused. Commands are validated before sending (private views 14,000 bytes, frames 16,384 bytes, feedback ranges). The event queue is bounded, and an overflow ends the connection and reconciles a fresh roster instead of growing.
- **Never blocks your loop.** Network work happens on library threads. `poll()`, the state queries and every send return at once.
- **Private host credentials.** The host token is kept out of `toString()`, logs, events and views. Cleartext `ws://` is accepted only for this computer or a local network; everything else must be `wss://`. HTTPS and WSS use the JVM's normal trust store, certificate chain and host name checks. There is no option to turn those off.

## Build

You need a JDK (11 to build the library, 21 for the tests) and the Gson jar. Gson is the only dependency: Maven coordinates `com.google.code.gson:gson:2.15.0`.

```sh
cd integrations/jvm
export GSON_JAR=/path/to/gson-2.15.0.jar      # defaults to the Maven local repository copy
export OUT=/absolute/path/to/scratch/jvm-build # build output, outside the checkout
./build.sh sample                              # library jar + sample
```

This writes `$OUT/controller-plus-host-0.40.1.jar` and compiles the sample into `$OUT/sample`. Annotation processing is off (`-proc:none`). The version follows the SDK. Nothing is published.

`pom.xml` declares the same library for Maven projects (`plus.controller:controller-plus-host:0.40.1`, Gson 2.15.0, release 11). It was written to match the tested `build.sh` build but was **not run** where this was developed, because Maven was not available there. The jar is not on Maven Central: build it from this source, or install it into your own repository.

## Run the sample in two minutes

Phone Dots is a small game: move a dot with the stick or D-pad, press the bottom button to dash (the phone rumbles), catch the star (a sound plays and the phone shows your score). It needs Node 22 or newer (`npm ci` once at the SDK root) and a phone.

```sh
# 1. The phone-facing half. On this computer only:
PORT=8090 node node/host.mjs | java -cp "$OUT/main:$OUT/sample:$GSON_JAR" plus.controller.sample.PhoneDots
```

The host prints its credentials (including the private host token) as one line into the pipe, and the game reads them from there. Nothing is written to disk. The game prints the player link; open `http://127.0.0.1:8090/qr.svg` in a browser to see the QR. Press Ctrl-C to stop both.

For a phone on your Wi-Fi, bind to the network and give the address phones can reach:

```sh
PORT=8090 BIND_ADDRESS=0.0.0.0 PUBLIC_ORIGIN=http://192.168.1.20:8090 node node/host.mjs | java -cp ... plus.controller.sample.PhoneDots
```

Anyone on that network can open the page, so use it only on a network you trust. For anything beyond a local test, serve the host over HTTPS (`TLS_PFX` and `TLS_PASS` give `node/host.mjs` a PKCS12 certificate) and use a certificate your phones trust.

`./smoke.sh` and `./smoke.sh sample` run a complete check with no phone: a real Node host, the command-line tool below (or the sample), and one simulated phone that joins, taps, holds and leaves.

## Use it in a game

```java
import com.google.gson.JsonObject;
import plus.controller.host.*;

Credentials credentials = Credentials.fromJson(hostCredentialsJson); // from your Node host, over a private pipe
try (HostClient client = new HostClient(credentials).start()) {
    GameActions actions = new GameActions(client, new GameActions.Handler() {
        @Override public void onJoin(Player p)   { sendFirstView(client, p); }
        @Override public void onResume(Player p) { sendFirstView(client, p); }
        @Override public void onPress(String playerId, Button button, int count) {
            if (button == Button.SOUTH) game.dash(playerId);          // count presses of this frame
        }
        @Override public void onMove(String playerId, double x, double y, double dt) {
            game.move(playerId, x * SPEED * dt, y * SPEED * dt);      // x right, y down, length at most 1
        }
        @Override public void onLeave(Player p)  { game.park(p.id()); } // already neutral
    }).watch(Button.SOUTH);

    while (game.running()) {            // your loop
        actions.update(game.dt());      // events, presses, movement; never blocks
        game.step(); game.draw();
    }
}
```

`Credentials` is `endpoint`, `room` and `hostToken` (and the player `joinUrl`). It comes from `ControllerHost.credentials()` in Node, or from a relay room (next section).

### The client in detail

| Method | Purpose |
| --- | --- |
| `new HostClient(credentials[, options]).start()` | Connect in the background. Returns at once. |
| `poll()` | Take the events since the last call, in order. |
| `state(id)`, `movement(id, deadzone)`, `takePresses(id, button)` | Current controls, stick plus D-pad, and counted presses (returns and clears). |
| `players()`, `joinUrl()`, `isReady()`, `failure()` | The seats (id, name, connected, reservation deadline), the current player link, readiness, and why it gave up. |
| `setView(id, view)` | A private view for one phone. `kind` is required; at most 14,000 bytes. |
| `publish(state)` | Public state for everyone. Keep secrets out. |
| `cue(id, cue)`, `rumble(id, low, high, ms, requestId)`, `stopFeedback(id, channel)` | Sound and vibration for one phone. |
| `patchSurface(id, patch)`, `instruments(id, patch)` | Display-only patches and gamepad readouts. |
| `remove(id)`, `endRoom()` | Remove a seat for good (wait for `REMOVED`); end a relay room. |
| `close()` | Stop retries, release input, stop the library's threads. |

Send methods return `true` when the local socket accepted the command, `false` while offline. That is not delivery: a phone's `FEEDBACK_RESULT` receipt says whether it played the cue, and not even that proves anyone heard or felt it. Invalid arguments throw `IllegalArgumentException`, also while offline. Keep sending below 180 commands per second. `awaitReady(Duration)` blocks and is for start-up scripts and tests only.

`HostClient.Options` sets the input timeout (default one second), retry delay, reconnect, event queue size and an optional `HttpClient` (for a proxy; never one that skips certificate checks).

### Hooks for your game loop

`GameActions` is the adapter most games want. Call `update(dtSeconds)` once per frame from your game's update (for an engine such as Arc or LibGDX, from its update loop) and implement the callbacks you need: `onJoin`, `onLeave`, `onResume`, `onRemoved`, `onPress(id, button, count)`, `onMove(id, x, y, dt)`, `onEvent`, `onFeedbackResult`, `onInvitation`, `onConnection`, `onError`. Within one update, lifecycle callbacks come first, then presses, then movement, and an away player never produces any. Key your game objects by the stable player id.

Phone events (`onEvent`) are the player's claim, not a fact. Check the seat, the game phase and the payload before acting on one.

## Open a room without your own server (relay)

```java
RoomApi.Room room = RoomApi.create(new RoomApi.Request("my-game", "My Game").maxPlayers(4));
System.out.println("Code: " + room.joinCode());          // six characters, typed under ENTER CODE
Files.writeString(Path.of("join.svg"), room.qrSvg());    // the join link as a QR picture
try (HostClient client = new HostClient(room.credentials()).start()) { ... client.endRoom(); }
```

The room opens on the Controller+ relay that answers this computer fastest; the first room of a run takes up to about a second longer for that. Put a relay's address before the request to use that one.

`RoomApi` calls the relay's public REST Room API (`POST /relay/api/rooms`) over HTTPS with the JVM's normal certificate and host name checks, reads at most 64 KiB, drops a QR picture that contains a script, and refuses an insecure endpoint from an HTTPS relay. A refusal throws `RoomApiException` with the relay's `code` (such as `rate_limited`). Rooms count against per-address limits: end them with `endRoom()`. `RoomApi.create` blocks, so call it at start-up; `createAsync` does not.

## Command-line tool

```sh
java -cp "$OUT/main:$GSON_JAR" plus.controller.host.Cli watch --credentials-stdin          # JSON from the Node host on stdin
java -cp "$OUT/main:$GSON_JAR" plus.controller.host.Cli watch --create my-game "My Game" --qr-svg room.svg
```

It prints joins, leaves, resumes, presses and events. It never prints the host token.

## Test

```sh
OUT=/absolute/path/to/scratch/jvm-build ./build.sh all     # compile everything, run all tests
OUT=... ./build.sh test "e2e:"                             # only the tests whose name contains this
```

Needs JDK 21, Node 22 and the SDK's `node_modules` (`npm ci` at the SDK root). Tests use ports 49030 to 49036 (`JAVA_TOOL_OPTIONS=-Dcp.port=NNNN` moves the first) and no framework: `TestMain` is a small runner.

- **Real:** an actual SDK `ControllerHost` and actual SDK `Session` phones (Node child processes, binary wire format), driven from Java. They cover join, two players' input, resume keeping the seat, held input released on leave, stale-input recovery, the game's own reconnect, private views and feedback to one phone only, receipts, seat removal, wrong credentials, a closed port, an event flood, an older host without extensions, and shutdown without leftover threads. A real TLS host with a throwaway certificate checks that an untrusted certificate and a wrong host name are both refused, and that a trusted one works.
- **Stand-in:** the Room API tests use a local HTTP server that answers like the documented REST API. The room behind it is a real Node host. The hosted relay was not contacted.
- **Not covered:** any real engine, a real phone or browser, the hosted relay, and Maven.

## Limits

Direct peer links (WebRTC) and binary wire format 1 are not used: the client speaks JSON over WebSocket only, with the extensions `surface-patch`, `motion-state`, `view-result` and `seat-lifecycle`. Motion and tilt reports arrive as `MOTION` events but are not fused into input. No hardware controllers are read; only phones.

### Compile the Arc example

Use the official Mindustry v160.8 server JAR as a compile-time dependency. From the JVM integration directory, set `ARC_JAR` to that JAR, `HOST_JAR` to the output of `./build.sh`, and `GSON_JAR` to Gson. Compile the frame and shutdown hooks with:

```sh
mkdir -p build/arc
javac --release 11 -proc:none -Xlint:all -Werror -cp "$ARC_JAR:$HOST_JAR:$GSON_JAR" -d build/arc tests/arc/ArcPhoneLoop.java
```

Arc supplies frame time in seconds through `Core.graphics.getDeltaTime()`. The compile check covers those hooks. Gameplay inside Mindustry still needs its own test.
