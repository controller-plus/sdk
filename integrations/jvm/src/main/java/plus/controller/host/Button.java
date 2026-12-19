package plus.controller.host;

/** The sixteen standard buttons, in wire order (index = position in the input's buttons array). */
public enum Button {
    SOUTH, EAST, WEST, NORTH, L1, R1, L2, R2, SELECT, START, L3, R3, UP, DOWN, LEFT, RIGHT;

    public static final int COUNT = 16;

    /** The position of this button in the wire array. */
    public int index() {
        return ordinal();
    }
}
