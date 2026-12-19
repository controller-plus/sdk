package plus.controller.host;

import java.util.Objects;

/** One seat. The id is stable for the life of the seat, across phone reconnects. */
public final class Player {
    private final String id;
    private final String name;
    private final boolean connected;
    private final long reservedUntilMillis;

    Player(String id, String name, boolean connected, long reservedUntilMillis) {
        this.id = id;
        this.name = name;
        this.connected = connected;
        this.reservedUntilMillis = reservedUntilMillis;
    }

    public String id() { return id; }
    public String name() { return name; }
    /** False while the phone is away and the seat is reserved for it. */
    public boolean connected() { return connected; }
    /** The host's Unix-millisecond deadline for a reserved seat, or -1 when connected or unknown. */
    public long reservedUntilMillis() { return reservedUntilMillis; }

    Player withConnected(boolean value) {
        return new Player(id, name, value, value ? -1 : reservedUntilMillis);
    }

    @Override public boolean equals(Object other) {
        if (!(other instanceof Player)) return false;
        Player p = (Player) other;
        return p.id.equals(id) && p.name.equals(name) && p.connected == connected
                && p.reservedUntilMillis == reservedUntilMillis;
    }

    @Override public int hashCode() { return Objects.hash(id, name, connected, reservedUntilMillis); }

    @Override public String toString() { return "Player{" + id + ", " + name + (connected ? ", connected}" : ", away}"); }
}
