package plus.controller.host;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** A tiny test runner with no dependencies: java plus.controller.host.TestMain [name-filter]. */
public final class TestMain {
    interface Body { void run() throws Exception; }

    static final Map<String, Body> TESTS = new LinkedHashMap<>();

    static void test(String name, Body body) { TESTS.put(name, body); }

    static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    static void eq(Object expected, Object actual, String message) {
        if (!java.util.Objects.equals(expected, actual)) throw new AssertionError(message + ": expected " + expected + " but was " + actual);
    }

    static void throwsIae(Body body, String message) throws Exception {
        try {
            body.run();
        } catch (IllegalArgumentException expected) {
            return;
        }
        throw new AssertionError(message + ": expected IllegalArgumentException");
    }

    public static void main(String[] args) {
        UnitTests.register();
        EndToEndTests.register();
        SecureTransportTests.register();
        SampleTests.register();
        RoomApiTests.register();
        RelaysTests.register();
        String filter = args.length > 0 ? args[0] : "";
        int passed = 0;
        List<String> failed = new ArrayList<>();
        for (Map.Entry<String, Body> e : TESTS.entrySet()) {
            if (!e.getKey().contains(filter)) continue;
            long start = System.nanoTime();
            try {
                e.getValue().run();
                passed++;
                System.out.printf("PASS %-60s %5d ms%n", e.getKey(), (System.nanoTime() - start) / 1_000_000);
            } catch (Throwable t) {
                failed.add(e.getKey());
                System.out.printf("FAIL %-60s %s%n", e.getKey(), t);
                StackTraceElement[] st = t.getStackTrace();
                for (int i = 0; i < Math.min(6, st.length); i++) System.out.println("       at " + st[i]);
            }
        }
        System.out.println("tests: " + passed + " passed, " + failed.size() + " failed " + failed);
        System.exit(failed.isEmpty() ? 0 : 1);
    }
}
