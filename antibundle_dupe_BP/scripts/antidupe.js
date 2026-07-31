

import { world, system, BlockComponentTypes } from "@minecraft/server";

const WATCH_SECONDS = 4;   
const TICK_PERIOD   = 3;   
const BUNDLE_ID     = "minecraft:bundle";


const watched = new Map();


function nowMs() { return Date.now(); }

function k(dimId, x, y, z) {
  return String(dimId) + ":" + (x | 0) + "," + (y | 0) + "," + (z | 0);
}

function isTargetId(id) {
  if (!id) return false;
  return id.includes("hopper") || id.includes("piston") || id.includes("dropper");
}

function addWatch(block, seconds, player, keepUntilClose) {
  if (!block) return;
  const dim = block.dimension;
  const dimId = dim && typeof dim.id === "string" ? dim.id : "minecraft:overworld";
  const loc = block.location || {};
  const x = (loc.x | 0) || 0;
  const y = (loc.y | 0) || 0;
  const z = (loc.z | 0) || 0;
  const exp = nowMs() + Math.max(500, (seconds || WATCH_SECONDS) * 1000);
  const key = k(dimId, x, y, z);
  const rec = watched.get(key) || {
    dimension: dim,
    dimId,
    x,
    y,
    z,
    expire: exp,
    player,
    viewers: new Map()
  };

  rec.dimension = dim;
  rec.expire = exp;
  rec.player = player || rec.player;
  if (keepUntilClose && player && player.id) {
    rec.viewers.set(player.id, player);
  }
  watched.set(key, rec);
}

function stopWatching(block, player) {
  if (!block) return;
  const loc = block.location || {};
  const key = k(block.dimension.id, loc.x, loc.y, loc.z);
  const rec = watched.get(key);
  if (!rec) return;

  if (player && player.id) rec.viewers.delete(player.id);
  if (rec.viewers.size === 0) watched.delete(key);
}

function returnBundle(stack, player, block) {
  let remainder = stack;

  try {
    const playerInv = player && player.getComponent("minecraft:inventory");
    if (playerInv && playerInv.container) {
      remainder = playerInv.container.addItem(stack);
    }
  } catch (e) {}

  if (!remainder) return;

  try {
    const loc = player && player.location;
    if (loc && player.dimension) {
      player.dimension.spawnItem(remainder, {
        x: loc.x,
        y: loc.y + 1,
        z: loc.z
      });
      return;
    }
  } catch (e) {}

  try {
    const loc = block.location;
    block.dimension.spawnItem(remainder, {
      x: loc.x + 1.5,
      y: loc.y + 0.5,
      z: loc.z + 0.5
    });
  } catch (e) {}
}

function ejectBundlesFromBlock(block, player) {
  const inv = block.getComponent(BlockComponentTypes.Inventory);
  if (!inv) return 0;
  const cont = inv.container;
  if (!cont) return 0;

  let n = 0;
  for (let i = 0; i < cont.size; i++) {
    const st = cont.getItem(i);
    if (!st) continue;
    const id = st.typeId || "";
    if (id === BUNDLE_ID || id.indexOf("bundle") !== -1) {
      try {
        // Remove first so a failed removal can never create a duplicate item.
        cont.setItem(i, undefined);
      } catch (e) {
        continue;
      }
      returnBundle(st, player, block);
      n++;
    }
  }
  return n;
}


function nextHopper(block) {
  try {
    const perm = block.permutation;
    const prop = perm && typeof perm.getProperty === "function"
      ? perm.getProperty("minecraft:facing_direction")
      : null;
    const faced = prop ? prop.value : undefined;
    
    const DIRS = [
      { x: 0,  y: -1, z: 0  }, 
      { x: 0,  y: 1,  z: 0  }, 
      { x: 0,  y: 0,  z: -1 }, 
      { x: 0,  y: 0,  z: 1  }, 
      { x: -1, y: 0,  z: 0  }, 
      { x: 1,  y: 0,  z: 0  }  
    ];
    const loc = block.location || {};
    const bx = (loc.x | 0) || 0;
    const by = (loc.y | 0) || 0;
    const bz = (loc.z | 0) || 0;
    const dim = block.dimension;

    if (typeof faced === "number" && faced >= 0 && faced < DIRS.length) {
      const d = DIRS[faced];
      const nb = dim.getBlock({ x: bx + d.x, y: by + d.y, z: bz + d.z });
      if (nb && isTargetId(nb.typeId)) return nb;
    }
  } catch (e) {}
  return undefined;
}


function cleanWatched() {
  const t = nowMs();
  const entries = Array.from(watched.entries());
  for (let i = 0; i < entries.length; i++) {
    const pair = entries[i];
    const key = pair[0];
    const rec = pair[1];

    if (rec.viewers.size === 0 && t >= rec.expire) {
      watched.delete(key);
      continue;
    }

    const dim = rec.dimension;
    if (!dim) continue;

    const b = dim.getBlock({ x: rec.x, y: rec.y, z: rec.z });
    if (b && isTargetId(b.typeId)) {
      const player = rec.viewers.size > 0
        ? rec.viewers.values().next().value
        : rec.player;
      ejectBundlesFromBlock(b, player);
    }
  }
}

world.afterEvents.blockContainerOpened.subscribe((ev) => {
  const b = ev.block;
  if (!b || !isTargetId(b.typeId)) return;
  const player = ev.openSource && ev.openSource.entity;

  ejectBundlesFromBlock(b, player);
  addWatch(b, WATCH_SECONDS, player, true);
  const out = nextHopper(b);
  if (out) {
    ejectBundlesFromBlock(out, player);
    addWatch(out, WATCH_SECONDS, player, true);
  }
});

world.afterEvents.blockContainerClosed.subscribe((ev) => {
  const b = ev.block;
  if (!b || !isTargetId(b.typeId)) return;
  const player = ev.closeSource && ev.closeSource.entity;

  // Run one final cleanup before ending the watch.
  ejectBundlesFromBlock(b, player);
  stopWatching(b, player);
  const out = nextHopper(b);
  if (out) {
    ejectBundlesFromBlock(out, player);
    stopWatching(out, player);
  }
});


system.runInterval(cleanWatched, TICK_PERIOD);
