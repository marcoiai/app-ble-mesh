import java.nio.file.*;

/** CLI fixture emitter. No real payload is included in the repo. */
public final class LevelPackSoapEmit {
  public static void main(String[] args) throws Exception {
    if (args.length != 2) throw new IllegalArgumentException("usage: LevelPackSoapEmit source.xml output.lpxj1");
    Files.write(Path.of(args[1]), LevelPackSoapBench.encode(Files.readAllBytes(Path.of(args[0]))));
  }
}
