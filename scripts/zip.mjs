// Minimal ZIP writer, so the build needs no packages and gives the same bytes every time.
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {crc32, deflateRawSync} from "node:zlib";

// files: [{name, data}]. Dates are fixed at 1980-01-01.
export function zip(files) {
  const parts = [], directory = [];
  let offset = 0;
  for (const {name, data} of files) {
    const path = Buffer.from(name), packed = deflateRawSync(data, {level: 9});
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x800, 2); common.writeUInt16LE(8, 4);
    common.writeUInt16LE(0, 6); common.writeUInt16LE(0x21, 8);
    common.writeUInt32LE(crc32(data), 10); common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(path.length, 22);
    parts.push(Buffer.from("PK\x03\x04"), common, path, packed);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.from("PK\x01\x02"), Buffer.from([20, 0]), common, tail.subarray(0, 14), path);
    offset += 30 + path.length + packed.length;
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4); end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(central.length, 8); end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, central, Buffer.from("PK\x05\x06"), end]);
}

export function filesIn(dir, prefix = "") {
  return readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name < b.name ? -1 : 1).flatMap(e =>
    e.name.startsWith(".") ? [] : e.isDirectory() ? filesIn(join(dir, e.name), prefix + e.name + "/")
      : [{name: prefix + e.name, data: readFileSync(join(dir, e.name))}]);
}
