import { parseCanonicalJson, type CanonicalStatement } from "./canonical.ts";
import { parseDiscountStatement } from "./import-discount.ts";
import { parseMaxWorkbook } from "./import-max.ts";
import { ParseError } from "./errors.ts";

export function parseUpload(bytes: Buffer): CanonicalStatement {
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return parseMaxWorkbook(bytes);
  const text = decodeUpload(bytes).replace(/^\uFEFF/, "");
  const trimmed = text.trimStart();
  if (trimmed.startsWith("{")) return parseCanonicalJson(trimmed);
  if (trimmed.includes("תיאור התנועה")) return parseDiscountStatement(trimmed);
  throw new ParseError("Unrecognized file. Use a Max workbook, a Discount CSV, or canonical JSON.");
}

function decodeUpload(bytes: Buffer): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.alloc(bytes.length - 2);
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      swapped[i - 2] = bytes[i + 1];
      swapped[i - 1] = bytes[i];
    }
    return swapped.toString("utf16le");
  }
  return bytes.toString("utf8");
}
