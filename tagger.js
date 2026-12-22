// Photo tagger: the file work (Adam 2026-12-22, docs/photo-tagger.md). Runs only in the teammate's browser.
// Tags are written INTO each photo as standard XMP metadata (what Windows, Bridge, Lightroom and photo libraries read).
// The picture data itself is copied byte for byte: never decoded, resized or saved again (Adam: never compress photos).
(function (root) {
  "use strict";
  const enc = new TextEncoder(), dec = new TextDecoder();
  const XMP_ID = enc.encode("http://ns.adobe.com/xap/1.0/\0");
  const esc = s => String(s == null ? "" : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const starsSay = n => n ? `${n} star${n === 1 ? "" : "s"}` : "";
  // what goes in the file's own keyword list: the tags, plus the event, ages and stars so they're searchable too
  const keywords = t => [...new Set([...(t.tags || []), t.event, ...(t.ages || []), t.setting, starsSay(t.stars)]
    .map(x => String(x || "").trim()).filter(Boolean))];

  function block(t) {
    return `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">`
      + `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${esc(t.description)}</rdf:li></rdf:Alt></dc:description>`
      + `<dc:subject><rdf:Bag>${keywords(t).map(k => `<rdf:li>${esc(k)}</rdf:li>`).join("")}</rdf:Bag></dc:subject>`
      + (t.stars ? `<xmp:Rating>${t.stars}</xmp:Rating>` : "") + `</rdf:Description>`;
  }
  // New XMP, or the photo's own XMP (camera and Lightroom details) with only the description, keywords and stars replaced.
  function xmp(t, old) {
    if (old && /<\/rdf:RDF>/.test(old)) {
      const body = old.replace(/<\?xpacket[^>]*\?>/g, "").trim()
        .replace(/<dc:description>[\s\S]*?<\/dc:description>/g, "").replace(/<dc:subject>[\s\S]*?<\/dc:subject>/g, "")
        .replace(/<xmp:Rating>[\s\S]*?<\/xmp:Rating>/g, "").replace(/\sxmp:Rating="[^"]*"/g, "")
        .replace(/<MicrosoftPhoto:Rating>[\s\S]*?<\/MicrosoftPhoto:Rating>/g, "").replace(/\sMicrosoftPhoto:Rating="[^"]*"/g, "");
      const i = body.lastIndexOf("</rdf:RDF>");
      return body.slice(0, i) + block(t) + body.slice(i);
    }
    return `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">${block(t)}</rdf:RDF></x:xmpmeta>`;
  }
  const packet = x => `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>${x}<?xpacket end="w"?>`;
  const join = parts => { const n = parts.reduce((a, p) => a + p.length, 0), o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
  const starts = (u, at, id) => id.every((b, i) => u[at + i] === b);

  // JPEG: [everything before the picture data, with our XMP in it] + the rest of the file exactly as it was
  function jpeg(u, t) {
    if (u[0] !== 0xff || u[1] !== 0xd8) throw new Error("not a JPG");
    const head = [u.subarray(0, 2)], keep = []; let i = 2, old = "", lead = 0;
    while (i + 4 <= u.length && u[i] === 0xff) {
      const m = u[i + 1];
      if (m === 0xff) { i++; continue; }                         // padding
      if (m < 0xe0 || m > 0xef) break;                            // past the header blocks: leave the rest alone
      const len = (u[i + 2] << 8) | u[i + 3];
      if (len < 2 || i + 2 + len > u.length) throw new Error("damaged JPG");
      const seg = u.subarray(i, i + 2 + len);
      if (m === 0xe1 && len > XMP_ID.length + 2 && starts(seg, 4, XMP_ID)) old = dec.decode(seg.subarray(4 + XMP_ID.length));
      else { keep.push(seg); if (m === 0xe0 || (m === 0xe1 && lead === keep.length - 1)) lead = keep.length; }
      i += 2 + len;
    }
    let body = enc.encode(packet(xmp(t, old)));
    if (body.length + XMP_ID.length + 2 > 65533) body = enc.encode(packet(xmp(t, "")));   // no room beside a huge edit history
    const n = body.length + XMP_ID.length + 2;
    if (n > 65533) throw new Error("tags too long");
    const app1 = join([new Uint8Array([0xff, 0xe1, n >> 8, n & 255]), XMP_ID, body]);
    return { head: join([...head, ...keep.slice(0, lead), app1, ...keep.slice(lead)]), rest: i };
  }

  let T = null;
  const crcTable = () => T || (T = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }));
  function crc(u, c = 0) { const t = crcTable(); c = ~c >>> 0; for (let i = 0; i < u.length; i++) c = t[(c ^ u[i]) & 255] ^ (c >>> 8); return ~c >>> 0; }
  const u32be = n => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);

  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], PXMP = enc.encode("XML:com.adobe.xmp\0");
  function png(u, t) {
    if (!starts(u, 0, PNG)) throw new Error("not a PNG");
    const v = new DataView(u.buffer, u.byteOffset, u.byteLength), keep = []; let i = 8, old = "";
    while (i + 12 <= u.length) {
      const len = v.getUint32(i), type = dec.decode(u.subarray(i + 4, i + 8));
      if (type === "IDAT" || type === "IEND") break;
      if (i + 12 + len > u.length) throw new Error("damaged PNG");
      const seg = u.subarray(i, i + 12 + len);
      if (type === "iTXt" && starts(seg, 8, PXMP)) { if (seg[8 + PXMP.length] === 0) old = dec.decode(seg.subarray(8 + PXMP.length + 4, seg.length - 4)); }
      else keep.push(seg);
      i += 12 + len;
    }
    const data = join([enc.encode("iTXt"), PXMP, new Uint8Array(4), enc.encode(packet(xmp(t, old)))]);
    const chunk = join([u32be(data.length - 4), data, u32be(crc(data))]);
    return { head: join([u.subarray(0, 8), keep[0], chunk, ...keep.slice(1)]), rest: i };
  }
  // -> { head, rest }: the new file is head + the original's bytes from `rest` on
  function tagBytes(u, t) { return u[0] === 0x89 ? png(u, t) : jpeg(u, t); }

  // ---------- one .zip, nothing squeezed ("stored") ----------
  const le = (n, b) => { const o = new Uint8Array(b); for (let i = 0; i < b; i++) o[i] = Math.floor(n / 2 ** (8 * i)) & 255; return o; };
  function dosTime(ms) { const d = new Date(ms || Date.now()), y = Math.max(1980, d.getFullYear());
    return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()]; }
  // entries: [{name, crc, size, modified, parts: [Uint8Array | Blob]}] -> parts for one Blob
  function zipParts(entries) {
    const out = [], dir = []; let at = 0;
    for (const e of entries) {
      const name = enc.encode(e.name), [tm, dt] = dosTime(e.modified);
      const common = join([le(0x0800, 2), le(0, 2), le(tm, 2), le(dt, 2), le(e.crc, 4), le(e.size, 4), le(e.size, 4), le(name.length, 2), le(0, 2)]);
      const local = join([le(0x04034b50, 4), le(20, 2), common, name]);
      out.push(local, ...e.parts);
      dir.push(join([le(0x02014b50, 4), le(20, 2), le(20, 2), common, le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(at, 4), name]));
      at += local.length + e.size;
    }
    const size = dir.reduce((a, d) => a + d.length, 0);
    if (at + size > 0xfffffff0) throw new Error("That's more than 4 GB in one go. Take some photos out and do them separately.");
    out.push(...dir, join([le(0x06054b50, 4), le(0, 4), le(entries.length, 2), le(entries.length, 2), le(size, 4), le(at, 4), le(0, 2)]));
    return out;
  }
  function uniqueNames(names) {
    const seen = new Set();
    return names.map(n => { const m = n.match(/^(.*?)(\.[^.]*)?$/); let x = n, k = 2; while (seen.has(x.toLowerCase())) x = `${m[1]} (${k++})${m[2] || ""}`; seen.add(x.toLowerCase()); return x; });
  }

  // ---------- the same tags as rows, in the order of the photo library's columns ----------
  const COLUMNS = ["Photo Description", "Photo Tags", "Photo Event", "Photo Stars", "Photo Ages", "Photo Setting", "Photo Shape"];
  const cells = t => [t.description, (t.tags || []).join(", "), t.event, starsSay(t.stars), (t.ages || []).join(", "), t.setting, t.shape]
    .map(x => String(x || "").replace(/[\t\r\n]+/g, " ").trim());
  const byName = (a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });   // SharePoint's own A to Z
  const tsv = items => [...items].sort(byName).map(x => cells(x.t).join("\t")).join("\n");
  const q = s => { s = String(s); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const csv = items => "\ufeff" + [["Name", ...COLUMNS], ...[...items].sort(byName).map(x => [x.name, ...cells(x.t)])].map(r => r.map(q).join(",")).join("\r\n") + "\r\n";

  const api = { tagBytes, crc, zipParts, uniqueNames, tsv, csv, COLUMNS, keywords, xmp };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Tagger = api;
})(typeof window !== "undefined" ? window : globalThis);
