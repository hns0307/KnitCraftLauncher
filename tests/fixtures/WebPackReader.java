import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.zip.ZipFile;

/** Offline test reader. All inputs are generated data, never executable game or pack code. */
class WebPackReader {
    public static void main(String[] args) throws Exception {
        var settings = Files.readString(Path.of("config", "fixture.properties"));
        if (!settings.equals("colour=blue")) throw new IllegalStateException("Incorrect override");
        try (var zip = new ZipFile("resourcepacks/local.zip")) {
            if (zip.size() != 2 || zip.getEntry("pack.mcmeta") == null) throw new IllegalStateException("Invalid sample");
            try (var entry = zip.getInputStream(zip.getEntry("assets/fixture/lang/en_us.json"))) {
                var text = new String(entry.readNBytes(256), StandardCharsets.UTF_8);
                if (!text.equals("{\"fixture\":\"local\"}")) throw new IllegalStateException("Incorrect resource");
            }
        }
        System.out.println("Synthetic ZIP and override verified");
    }
}
