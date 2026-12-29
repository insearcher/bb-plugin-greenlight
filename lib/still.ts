import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const places = ["/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"];

// Telegram makes no preview of a large video from a bot, so the chat shows an
// empty box until it plays. With ffmpeg on the machine the video brings its own
// frame. Without it the video goes as it is.
export async function still(video: File, signal: AbortSignal) {
  const dir = await mkdtemp(join(tmpdir(), "greenlight-"));
  try {
    const path = join(dir, "video.mp4");
    await writeFile(path, Buffer.from(await video.arrayBuffer()));
    const { stdout } = await run(
      "ffmpeg",
      [
        ...["-v", "error", "-nostdin"],
        ...["-protocol_whitelist", "file", "-format_whitelist", "mov"],
        ...["-t", "5", "-i", path, "-map_metadata", "-1"],
        // The most typical of the first frames: the very first is often black.
        "-vf",
        "thumbnail=60,scale=320:320:force_original_aspect_ratio=decrease",
        ...["-frames:v", "1", "-q:v", "4", "-f", "mjpeg", "pipe:1"],
      ],
      {
        signal,
        timeout: 15_000,
        // Telegram takes a preview of up to 200 kB.
        maxBuffer: 200_000,
        encoding: "buffer",
        env: { PATH: [process.env.PATH, ...places].join(":") },
      },
    );
    if (stdout.length)
      return new File([new Uint8Array(stdout)], "still.jpg", {
        type: "image/jpeg",
      });
  } catch {
    // A video without a preview is better than no video.
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
