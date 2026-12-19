# .NET (MonoGame, FNA, custom engines)

The .NET package connects a C# game, as game host, to the SDK's Node `ControllerHost`. It has no Unity dependency. It keeps seats by stable player ID, releases input when a phone or the host connection is lost, restores held state after a reconnect without counting a new press, bounds every frame and delivers input on the game's own thread through `Poll()`.

Start with the [README next to the code](../integrations/dotnet/README.md): quick start, how to add the package, MonoGame and FNA adapter, routing and reconnect rules, and exactly what was tested.

Related: [node-host reference](sdk-node-host.md), [wire protocol](protocol.md), [Python bindings](python.md).
