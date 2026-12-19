# Native C

A minimal C99 terminal game using `integrations/native`, a local Node host and two phone seats. The left stick moves your number, the right stick aims, and the bottom face button scores and sends a cue plus rumble. The C program owns the simulation, normalized input hub and roster. No graphics or networking library is required in C.

Use Node 22 or newer, CMake 3.16 or newer and a POSIX C compiler on macOS or Linux. From the SDK root:

```sh
node examples/native-c/server.mjs
```

The launcher builds with CMake using two compiler jobs, then starts the executable. Set `NATIVE_BUILD_DIR` to retain the build in a known scratch directory. Set `NATIVE_EXE` to reuse an already built executable. To build it yourself:

```sh
cmake -S examples/native-c -B /absolute/scratch/native-c -DCMAKE_BUILD_TYPE=Release
cmake --build /absolute/scratch/native-c --parallel 2
NATIVE_BUILD_DIR=/absolute/scratch/native-c \
NATIVE_EXE=/absolute/scratch/native-c/native_local \
node examples/native-c/server.mjs
```

CMake builds `native_local`, the static core, and a **`controller_plus_shared`** target (`libcontroller_plus.dylib` on macOS or `.so` on Linux) that can be loaded by Python/ctypes. The shared target uses the same SDK source and header. This starter supplies C, rather than a separate Python game or binding.

The native SDK deliberately leaves transport to the caller. `server.mjs` authenticates an SDK host `Session` with the Node host's freshly generated endpoint, room and host token. It forwards full JSON frames to C over stdin and sends C's command frames back through that authenticated Session. Credentials stay in Node memory; player pages receive only the invitation. C uses `tr_decode_host_frame`, `tr_hub_apply`, `tr_hub_state`, roster reconciliation and the public command builders. Permanent removal calls `tr_hub_forget`; temporary departure preserves the seat and score.

For real phones on the same Wi-Fi, replace this example IP with the computer's reachable address:

```sh
PUBLIC_ORIGIN=http://192.168.1.20:49705 node examples/native-c/server.mjs
```

Open [the local terminal view and QR lobby](http://127.0.0.1:49705/) on the computer, or the advertised LAN URL on the shared display, then scan its QR with both phones. The terminal view is the C program's actual character grid; the QR comes from `ControllerHost`. This graphics-free example does not create a GPU QR texture. Choose Gamepad in MENU if necessary.

```sh
node --test examples/native-c/test.mjs
```

Two SDK `Session` phones exercise the built C executable: both sticks, separate players, scores, feedback commands and receipts, leave/resume, removal, refreshed QR and shutdown. Protocol phones return `unavailable` for output. Optional Chrome captures are a later phone-rendering pass. The CMake build includes the shared library; a Python ABI/runtime test is not included.

The shared Node handlers cover `join` with `resumed`, `leave`, `removed`, `invitation` and `feedback-result`; C reconciles the authenticated roster. Type `remove p1` in the host terminal to free a seat. Ctrl+C stops the bridge and executable, neutralizes input and closes the host/server. EOF and SIGTERM also release C input.

See [shared setup](../local-common/README.md) for addresses, scratch paths, test captures and trusted local HTTPS for motion on iPhone. This game needs only touch; no sensor permission is required. Real phone Wi-Fi, camera scanning, physical sticks, speakers and vibration motors remain device checks.

The Node bridge negotiates SDK extensions and forwards timing, motion and view-result frames. The C game uses `tr_decode_event` and `tr_hub_apply`; `tr_hub_input_time` / `tr_hub_clock` expose local monotonic milliseconds. Its gamepad view has `id: "native-controls"` and movement, aim and score captions. For compact views or surface patches, use the [native API](../../integrations/native/README.md).
