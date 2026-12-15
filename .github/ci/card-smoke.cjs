// Run inside the built image by CI: every bundled map is cut to the banner's pixels, and a card renders
// offline with both cell shapes and both badges, then the /shitters board. Why each matters: CLAUDE.md, CI.
const { readFileSync, readdirSync } = require("node:fs");

// A JPEG's pixel size from its start-of-frame marker; null for anything that isn't a readable JPEG.
function jpegSize(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < buf.length;) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

import("../../src/view/card.ts").then(({ MAP_PX }) => {
  // A map off the banner's pixels draws soft, and nothing else would notice: the render below draws only Mirage.
  const dir = require.resolve("../../assets/maps/SOURCE").replace(/SOURCE$/, "");
  const off = readdirSync(dir).filter(f => f.endsWith(".jpg")).filter(f => {
    const size = jpegSize(readFileSync(dir + f));
    return size?.width !== MAP_PX.width || size?.height !== MAP_PX.height;
  });
  if (off.length) { console.log(`maps not cut to ${MAP_PX.width}x${MAP_PX.height}: ${off.join(", ")}`); process.exit(1); }
  return import("../../src/adapters/card.ts");
}).then(async ({ renderCard, renderBoard }) => {
  const avatar = readFileSync(require.resolve("../../assets/maps/de_mirage.jpg"));
  const row = { nickname: "smoke", kda: "20/15/5", adr: "90.0", kast: 75, rating: 1.2, swing: 1, eloAfter: 2000, eloChange: 25, mvp: true, avatar: null };
  const result = { won: true, ourScore: "13", theirScore: "9", elo: { ours: 2000, theirs: 1950 }, mapId: "de_mirage", matchId: "1-smoke", rows: [row, { ...row, nickname: "other", rating: 0.6, swing: -1, mvp: false }] };
  // renderCard hides a failed avatar behind its retry and a bad one behind a drop; either fails the smoke.
  let degraded = "";
  const logError = console.error;
  console.error = (...args) => { degraded ||= args.join(" "); logError(...args); };
  const tally = { nickname: "smoke", poops: 3, share: 30, matches: 10, solo_poops: 1, squad_poops: 2 };
  // Both banner shapes — a map with the Elo pills, as most posts have it, and the plain band — then the board.
  const cards = [await renderCard(result, avatar, [avatar, null]), await renderCard({ ...result, elo: null, mapId: null }, null, [avatar, null]),
    await renderBoard("10", [tally, { ...tally, nickname: "other", poops: 1, share: 10, matches: 10, solo_poops: 0, squad_poops: 1 }])];
  const ok = !degraded && cards.every(png => png && png[0] === 0x89 && png[1] === 0x50 && png.length > 10_000);
  console.log(ok ? `cards ok: ${cards.map(png => png.length).join(" B, ")} B` : `card failed to render${degraded ? ` cleanly: ${degraded}` : ""}`);
  process.exit(ok ? 0 : 1);
});
