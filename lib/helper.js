// Builds the browser helper as a .zip locked to the address it's downloaded from.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const dir = path.join(__dirname, "..", "helper");
const VERSION = "1.0";

function manifest(origin) {
  const u = new URL(origin);
  const site = `${u.protocol}//${u.hostname}/*`; // match patterns cover every port
  return {
    manifest_version: 3, name: "Sectionals Scout helper", version: VERSION,
    description: `Lets ${u.hostname} look up teams on TennisRecord through your browser.`,
    permissions: ["scripting", "storage", "alarms"],
    host_permissions: ["https://www.tennisrecord.com/*", site],
    background: { service_worker: "background.js" },
    content_scripts: [{ matches: [site], js: ["bridge.js"], run_at: "document_start" }],
  };
}

// Plain "stored" zip: no dependency needed for three small files.
function zip(files) {
  const parts = [], central = []; let at = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name), data = Buffer.from(text), h = Buffer.alloc(30), c = Buffer.alloc(46), crc = zlib.crc32(data);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); central.push(c, n); at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, end]);
}

const helperZip = (origin) => zip([["manifest.json", JSON.stringify(manifest(origin), null, 2)], ...["background.js", "bridge.js"].map((f) => [f, fs.readFileSync(path.join(dir, f), "utf8")])]);

module.exports = { helperZip, manifest };
