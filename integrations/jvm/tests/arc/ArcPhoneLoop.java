// Compile-time example for the Arc API distributed with Mindustry.
import arc.ApplicationListener;
import arc.Core;
import plus.controller.host.GameActions;
import plus.controller.host.HostClient;

public final class ArcPhoneLoop implements ApplicationListener {
    private final HostClient client;
    private final GameActions actions;

    public ArcPhoneLoop(HostClient client, GameActions.Handler handler) {
        this.client = client;
        this.actions = new GameActions(client, handler);
    }

    @Override
    public void update() {
        // Arc Graphics supplies seconds, the unit GameActions expects.
        actions.update(Core.graphics.getDeltaTime());
    }

    @Override
    public void dispose() {
        client.close();
    }
}
