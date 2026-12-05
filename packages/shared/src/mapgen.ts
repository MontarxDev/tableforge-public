export type GenRoom = {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

export type GeneratedMap = {
  seed: number;
  width: number;
  height: number;
  rooms: GenRoom[];
  walls: Array<[[number, number], [number, number]]>;
  fog: boolean[][]; // true = hidden
};

function mulberry32(a: number) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDungeon(seed: number, width = 40, height = 30, roomCount = 6): GeneratedMap {
  const rng = mulberry32(seed >>> 0);
  const rooms: GenRoom[] = [];
  for (let i = 0; i < roomCount; i++) {
    const w = 4 + Math.floor(rng() * 6);
    const h = 4 + Math.floor(rng() * 5);
    const x = 1 + Math.floor(rng() * Math.max(1, width - w - 2));
    const y = 1 + Math.floor(rng() * Math.max(1, height - h - 2));
    rooms.push({ id: `room-${i + 1}`, name: `Room ${i + 1}`, x, y, w, h });
  }
  const walls: GeneratedMap["walls"] = [];
  for (const r of rooms) {
    walls.push([[r.x, r.y], [r.x + r.w, r.y]]);
    walls.push([[r.x + r.w, r.y], [r.x + r.w, r.y + r.h]]);
    walls.push([[r.x + r.w, r.y + r.h], [r.x, r.y + r.h]]);
    walls.push([[r.x, r.y + r.h], [r.x, r.y]]);
  }
  // corridors between sequential rooms
  for (let i = 0; i < rooms.length - 1; i++) {
    const a = rooms[i];
    const b = rooms[i + 1];
    const ax = a.x + Math.floor(a.w / 2);
    const ay = a.y + Math.floor(a.h / 2);
    const bx = b.x + Math.floor(b.w / 2);
    const by = b.y + Math.floor(b.h / 2);
    walls.push([[ax, ay], [bx, ay]]);
    walls.push([[bx, ay], [bx, by]]);
  }
  const fog = Array.from({ length: height }, () => Array.from({ length: width }, () => true));
  // reveal first room
  const r0 = rooms[0];
  if (r0) {
    for (let y = r0.y; y < r0.y + r0.h; y++) {
      for (let x = r0.x; x < r0.x + r0.w; x++) {
        if (fog[y] && fog[y][x] !== undefined) fog[y][x] = false;
      }
    }
  }
  return { seed, width, height, rooms, walls, fog };
}

export function revealRoom(map: GeneratedMap, roomId: string): GeneratedMap {
  const room = map.rooms.find((r) => r.id === roomId);
  if (!room) return map;
  const fog = map.fog.map((row) => [...row]);
  for (let y = room.y; y < room.y + room.h; y++) {
    for (let x = room.x; x < room.x + room.w; x++) {
      if (fog[y] && fog[y][x] !== undefined) fog[y][x] = false;
    }
  }
  return { ...map, fog };
}

export function toUvttExport(map: GeneratedMap) {
  return {
    format: 0.3,
    resolution: { pixels_per_grid: 70, map_size: { x: map.width, y: map.height } },
    line_of_sight: map.walls,
    portals: [],
    lights: [],
    image: "",
    tableforge: { seed: map.seed, rooms: map.rooms },
  };
}
