import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { imageSize, readRooms } from "./readRooms";

/** Just enough of a PNG for its size to be read (signature + IHDR). */
function png(w: number, h: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

/** Just enough of a JPEG for its size to be read (SOI, an APP0 segment, then a baseline SOF0). */
function jpeg(w: number, h: number): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const sof = Buffer.alloc(11);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(8 + 3, 2);
  sof.writeUInt8(8, 4);
  sof.writeUInt16BE(h, 5);
  sof.writeUInt16BE(w, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}

let dir = "";
const room = (id: string, files: Record<string, string | Buffer>) => {
  mkdirSync(path.join(dir, id));
  for (const [name, body] of Object.entries(files)) writeFileSync(path.join(dir, id, name), body);
};
const entry = (id: string) => readRooms(dir).find((r) => r.id === id)!;

const PANES = {
  windowPanes: [
    [
      [0.1, 0.1],
      [0.3, 0.1],
      [0.3, 0.4],
    ],
  ],
};

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "rooms-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("readRooms: the still's size", () => {
  it("reads the still's pixel size, so window polygons become a mask of the same shape", () => {
    room("g", { "scene-config.json": JSON.stringify({ title: "G", aspectRatio: "16:9", anchors: PANES }), "base.jpg": jpeg(1376, 768) });
    expect(entry("g").size).toEqual([1376, 768]);
    room("h", {
      "room.json": JSON.stringify({ name: "H", files: { still: "still.png" }, windows: PANES.windowPanes }),
      "still.png": png(1264, 848),
    });
    expect(entry("h").size).toEqual([1264, 848]);
  });

  it("leaves it out when the still can't be read", () => {
    room("i", {
      "room.json": JSON.stringify({ name: "I", files: { still: "still.jpg" }, windows: PANES.windowPanes }),
      "still.jpg": "not a jpeg",
    });
    expect(entry("i").size).toBeUndefined();
  });
});

describe("imageSize", () => {
  it("reads PNG and JPEG headers", () => {
    expect(imageSize(png(1264, 848))).toEqual([1264, 848]);
    expect(imageSize(jpeg(1376, 768))).toEqual([1376, 768]);
  });

  it("is null for anything else", () => {
    expect(imageSize(Buffer.from("not an image"))).toBeNull();
    expect(imageSize(Buffer.alloc(0))).toBeNull();
  });
});
