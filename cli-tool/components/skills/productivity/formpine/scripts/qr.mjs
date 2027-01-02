import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

// Only the official visitor or temporary preview URL can supply QR assets.
// Use a new file name so a second run never overwrites an existing download.
export async function saveQr(result, directory) {
  const target = result.preview || result.url;
  if (!/^https:\/\/formpine\.com\/(?:f|try)\/[a-f0-9-]{36}$/.test(target))
    throw Error("Invalid QR destination");
  const paths = {},
    base = "formpine-" + randomUUID();
  for (const ext of ["png", "svg"]) {
    const address = target + "/qr." + ext;
    if (result.qr?.[ext] !== address) throw Error("Unexpected QR source");
    const response = await fetch(address, {
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const mime = ext === "png" ? "image/png" : "image/svg+xml";
    if (
      !response.ok ||
      response.headers.get("content-type")?.split(";")[0] !== mime
    )
      throw Error("QR unavailable");
    let count = 0;
    const parts = [];
    for await (const part of response.body) {
      count += part.length;
      if (count > 1024 * 1024) throw Error("QR too large");
      parts.push(part);
    }
    const bytes = Buffer.concat(parts);
    if (
      !count ||
      (ext === "png"
        ? !bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
        : !/^<svg\s/.test(bytes.toString()))
    )
      throw Error("Invalid QR image");
    const file = join(directory, base + "." + ext);
    await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
    paths[ext] = file;
  }
  return paths;
}
