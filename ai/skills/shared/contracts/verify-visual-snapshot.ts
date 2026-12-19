import { Buffer } from "node:buffer";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { crc32 } from "node:zlib";

const run = (): number => {
  const [reference, session, ...extra] = process.argv.slice(2);
  const root = realpathSync(process.cwd());
  const referenceRoot = join(root, "src", "docs", "visual");
  const isSnapshot = (file: string, directory: string): boolean =>
    isAbsolute(file) && resolve(file) === file && file.startsWith(directory + "/") &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*\.png$/.test(basename(file)) &&
    lstatSync(file, { throwIfNoEntry: false })?.isFile() === true && realpathSync(file) === file;
  if (!reference || !session || extra.length > 0 || !isSnapshot(reference, referenceRoot) ||
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(session)) {
    process.stderr.write("Pass an approved absolute PNG under src/docs/visual/ and the session ID.\n");
    return 2;
  }

  const captureRoot = join(root, "sessions", session, "visual");
  const capture = join(captureRoot, relative(referenceRoot, reference));
  if (!isSnapshot(capture, captureRoot)) {
    process.stderr.write(`Missing session screenshot: ${capture}.\n`);
    return 1;
  }

  const expected = readFileSync(reference);
  const actual = readFileSync(capture);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const isPng = (bytes: Buffer): boolean => {
    if (bytes.length < 45 || !bytes.subarray(0, 8).equals(signature) || bytes.readUInt32BE(8) !== 13 ||
      bytes.toString("ascii", 12, 16) !== "IHDR" || !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20)) {
      return false;
    }

    const chunks = (offset: number, hasImageData: boolean): boolean => {
      if (offset > bytes.length - 12) {
        return false;
      }

      const length = bytes.readUInt32BE(offset);
      const end = offset + 8 + length;
      if (end > bytes.length - 4 || crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) {
        return false;
      }

      const kind = bytes.toString("ascii", offset + 4, offset + 8);
      if (kind === "IEND") {
        return hasImageData && length === 0 && end + 4 === bytes.length;
      }

      return chunks(end + 4, hasImageData || (kind === "IDAT" && length > 0));
    };

    return chunks(8, false);
  };
  if (!isPng(expected) || !isPng(actual)) {
    process.stderr.write("The reference and capture must contain PNG image data.\n");
    return 1;
  }

  if (!actual.equals(expected)) {
    process.stderr.write(`Visual snapshot differs from its approved reference: ${basename(capture)}.\n`);
    return 1;
  }

  return 0;
};

process.exit(run());
