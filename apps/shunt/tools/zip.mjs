// A zip file from a list of { name, data }: enough of the format (PKWARE APPNOTE 6.3.10) for packages of a few megabytes, so that packing
// needs nothing but Node. The dates are fixed, so the same files always give the same archive.
import { crc32, deflateRawSync } from "node:zlib";

export function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const title = Buffer.from(name), packed = deflateRawSync(data, { level: 9 }), head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6); head.writeUInt16LE(8, 8);      // names are UTF-8, data is deflated
    head.writeUInt16LE(0x5821, 12);                                                                                            // 2024-01-01
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(title.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); head.copy(entry, 6, 4, 30); entry.writeUInt32LE(offset, 42);
    parts.push(head, title, packed); central.push(entry, title);
    offset += 30 + title.length + packed.length;
  }
  const list = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, list, end]);
}
