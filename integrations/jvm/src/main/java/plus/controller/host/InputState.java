package plus.controller.host;

import java.util.Arrays;

/** An immutable copy of one player's controls: four axes (-1..1) and sixteen buttons (0..1). */
public final class InputState {
    public static final InputState NEUTRAL = new InputState(new double[4], new double[Button.COUNT]);

    private final double[] axes;
    private final double[] buttons;

    InputState(double[] axes, double[] buttons) {
        this.axes = axes;
        this.buttons = buttons;
    }

    public double axis(int index) { return axes[index]; }
    public double button(Button button) { return buttons[button.index()]; }
    /** A button counts as held from 0.5 up, the same threshold the wire protocol uses. */
    public boolean down(Button button) { return buttons[button.index()] >= 0.5; }
    public double[] axes() { return axes.clone(); }
    public double[] buttons() { return buttons.clone(); }

    public boolean neutral() {
        for (double v : axes) if (v != 0) return false;
        for (double v : buttons) if (v != 0) return false;
        return true;
    }

    /** Left stick plus the D-pad, as x (right positive) and y (down positive), diagonals normalized to length 1. */
    public double[] movement(double deadzone) {
        double x = axes[0], y = axes[1];
        if (down(Button.LEFT)) x -= 1;
        if (down(Button.RIGHT)) x += 1;
        if (down(Button.UP)) y -= 1;
        if (down(Button.DOWN)) y += 1;
        double length = Math.hypot(x, y);
        if (length <= deadzone || length == 0) return new double[] {0, 0};
        if (length > 1) { x /= length; y /= length; }
        return new double[] {x, y};
    }

    @Override public boolean equals(Object other) {
        return other instanceof InputState && Arrays.equals(axes, ((InputState) other).axes)
                && Arrays.equals(buttons, ((InputState) other).buttons);
    }

    @Override public int hashCode() { return 31 * Arrays.hashCode(axes) + Arrays.hashCode(buttons); }

    @Override public String toString() { return "InputState" + Arrays.toString(axes) + Arrays.toString(buttons); }
}
