// Runs Freerouting's command line and asks its router thread to stop after a number of completed
// passes or a time limit, whichever comes first, so that the job ends normally and the session
// file is written.
//
// Why: in Freerouting 2.1.0 the command-line option -mp sets RouterSettings.maxPasses, but the
// batch router's pass loop compares against stop_pass_no, which only the GUI sets (found by reading
// the bytecode of BatchAutorouter and RouterSettings); the job timeout is not honoured in command-line
// mode either. Without this the router never stops and never writes its session file.
//
// Build and run (make autoroute does both):
//   javac -d build/route/fr -cp freerouting-2.1.0.jar motherboard/gen/FrStop.java
//   java -Dfr.passes=2 -Dfr.seconds=1700 -cp build/route/fr:freerouting-2.1.0.jar FrStop \
//        -de signals.dsn -do signals.ses -mt 1
// fr.log names Freerouting's log file, where the completed passes are counted
// (default: its user data directory, /tmp/freerouting on Linux).
import java.nio.file.*;
import java.util.*;

public class FrStop {
    public static void main(String[] args) throws Exception {
        final int passes = Integer.getInteger("fr.passes", 2);
        final long limitMs = Long.getLong("fr.seconds", 1500L) * 1000L;
        final Path log = Paths.get(System.getProperty("fr.log", "/tmp/freerouting/freerouting.log"));
        final long before = count(log);
        final long t0 = System.currentTimeMillis();
        Thread watcher = new Thread(() -> {
            boolean asked = false;
            while (true) {
                try { Thread.sleep(2000); } catch (InterruptedException e) { return; }
                long done = count(log) - before;
                long el = System.currentTimeMillis() - t0;
                if (!asked && (done >= passes || el >= limitMs)) {
                    int n = 0;
                    for (Thread t : Thread.getAllStackTraces().keySet()) {
                        if (t instanceof app.freerouting.core.StoppableThread st) { st.request_stop_auto_router(); n++; }
                    }
                    System.out.println("FrStop: stop requested of " + n + " router thread(s) after " + done
                        + " pass(es) and " + (el / 1000) + " s");
                    asked = n > 0;
                }
            }
        });
        watcher.setDaemon(true);
        watcher.start();
        app.freerouting.Freerouting.main(args);
    }

    static long count(Path p) {
        try {
            if (!Files.exists(p)) return 0;
            long n = 0;
            for (String line : Files.readAllLines(p)) if (line.contains("Auto-router pass #")) n++;
            return n;
        } catch (Exception e) { return 0; }
    }
}
