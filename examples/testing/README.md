# Test a local game

From the unpacked SDK archive (a source checkout needs `npm ci` first):

![The private quiz after both players answer](../../docs/images/private-choice.png)

```sh
node --test examples/testing/private-choice.test.mjs
```

Use Node 22 or newer and an installed Chrome on macOS or Linux. Set `CHROME_PATH` if Chrome is elsewhere. Set `CONTROLLER_PLUS_TEST_TMP` to choose where its temporary profile lives. The test skips when Chrome is absent.

[game.mjs](game.mjs) starts a local `ControllerHost` on the first free loopback port in 49300–49399. Each player picks a route. Only that phone receives its answer; public state contains the answer count.

Set `CONTROLLER_PLUS_TEST_FIRST_PORT` and `CONTROLLER_PLUS_TEST_LAST_PORT` to restrict that range in a shared test environment. Explicit `startGame({ firstPort, lastPort })` options take priority.

[private-choice.test.mjs](private-choice.test.mjs) opens two isolated phones in one headless Chrome. It taps the drawn choices, checks feedback, rotates, resumes a seat and checks gamepad input. Teardown stops Chrome and the host, including after a failed assertion.

Read [Testing](https://controller.plus/docs/testing.html) for the page API, driver methods, cleanup and hardware limits. The example uses source imports to run in the checkout. In an installed SDK project, import the shipped driver from `@controller-plus/sdk/testing`.
