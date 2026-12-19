# Phone Dots sample

A small Construct 3 project for the Controller+ phones add-on, and the local host it talks to.

| File | What it is |
|---|---|
| `build-project.mjs` | Writes `controller-plus-phone-dots.c3p`. The project's events, objects and settings are plain JavaScript objects in this file, so the source is readable and the same input gives the same bytes. Icons are drawn by the script. |
| `host.mjs` | The local Controller+ host: serves the phone page, makes the room, and answers the credentials request. |
| `serve-export.mjs` | Serves a Construct Web (HTML5) export of the project on `127.0.0.1` and starts `host.mjs` for it. |
| `event-sheet.mjs` | A code version of a similar sheet, run by the tests. |

## Build, open and run

```sh
# 1. The add-on and the project
node integrations/construct/scripts/build.mjs --out /tmp/controller-plus-construct
node integrations/construct/sample/build-project.mjs --out /tmp/controller-plus-construct
```

2. Install `controller-plus-phones-<version>.c3addon` in Construct (Menu, View, Addon manager, Install new addon...) and
   restart or reload the editor.
3. Open the project: Menu, Project, Open, **Open local file**, pick `controller-plus-phone-dots.c3p`. Dropping the file
   on the editor window also works. Its event sheet is "Phone Dots" and its layout "Game".
4. Start the host in a terminal and leave it open. Use the origin your game page runs from in `CONSTRUCT_ORIGINS`
   (scheme, name and port, no path). The host answers the credentials request only from this computer and only to that origin.

   ```sh
   CONSTRUCT_ORIGINS=http://127.0.0.1:50111 node integrations/construct/sample/host.mjs
   ```
5. Run the game (preview, or the export below). It opens the room, shows the QR code, and every phone that scans it gets a
   dot. Phones on the same Wi-Fi need `BIND=0.0.0.0` and `PUBLIC_ORIGIN=http://<this computer's address>:49070` for the host.

If you use another address than `http://127.0.0.1:49070` for the host, build the project with `--origin http://host:port`
(the sheet's "Open local room from credentials address" action takes this address).

## Export and serve the game

In Construct: Menu, Project, Export, **Web (HTML5)**, Zip file. Unzip the downloaded file into a new empty folder, then:

```sh
node integrations/construct/sample/serve-export.mjs <that folder>
# Game: http://127.0.0.1:50111/   Host: http://127.0.0.1:49070/
```

Open the game page and scan the QR code. Features that need HTTPS (see Construct's export note) are not used by this sample on loopback.
The test `tests/export.test.mjs` runs this export in headless Chrome with two real phone pages when
`CONSTRUCT_EXPORT_DIR` points at the unzipped folder.

## License

The sample is covered by the [Controller+ SDK Integration License 0.1](../LICENSE.md). The project file contains no Scirra
art or project files; its icons are drawn by `build-project.mjs`.
