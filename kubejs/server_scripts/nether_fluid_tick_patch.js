const ChunkEventLoad = Java.loadClass(
  "net.neoforged.neoforge.event.level.ChunkEvent$Load",
);

const queue = [];
const queued = new Set();
let workerRunning = false;

const directions = [
  [-1, 0, 0],
  [1, 0, 0],
  [0, 0, -1],
  [0, 0, 1],
  [0, -1, 0],
];
const layersPerTick = 8;
const key_prefix = "fluid_tick_processed_v1";

function processQueue() {
  if (queue.length === 0) {
    workerRunning = false;
    return;
  }

  let task = queue[0];
  let level = task.level;
  let taskPos = new BlockPos(task.minBlockX, task.y, task.minBlockZ);
  while (!level.hasChunkAt(taskPos)) {
    queue.shift();
    queued.delete(task.key);
    
    // Try next task
    if (queue.length === 0) {
      workerRunning = false;
      return;
    }

    task = queue[0];
    level = task.level;
    taskPos = new BlockPos(task.minBlockX, task.y, task.minBlockZ);
  }

  let tickCount = 0;
  let fluidBlocks = 0;
  const endY = Math.min(task.y + layersPerTick, task.maxY);

  for (let x = 0; x < 16; x++) {
    for (let z = 0; z < 16; z++) {
      const worldX = task.minBlockX + x;
      const worldZ = task.minBlockZ + z;

      for (let y = task.y; y < endY; y++) {
        const block = level.getBlock(worldX, y, worldZ);
        const fluid = block.blockState.fluidState;

        if (fluid.isEmpty()) continue;
        fluidBlocks++;

        let exposed = false;
        for (const [dx, dy, dz] of directions) {
          const neighborX = worldX + dx;
          const neighborY = y + dy;
          const neighborZ = worldZ + dz;
          const neighborPos = new BlockPos(neighborX, neighborY, neighborZ);
          if (!level.hasChunkAt(neighborPos)) continue;

          const neighbor = level.getBlock(neighborX, neighborY, neighborZ);
          if (neighbor.blockState.isAir()) {
            exposed = true;
            break;
          }
        }
        if (!exposed) continue;

        level.scheduleTick(block.pos, fluid.getType(), 1);
        tickCount++;
      }
    }
  }

  task.tickCount += tickCount;
  task.fluidBlocks += fluidBlocks;
  task.y = endY;

  if (task.y >= task.maxY) {
    if (task.tickCount > 0) {
      console.log(
        `[FluidTick] Chunk ${task.chunkX}, ${task.chunkZ}: ${task.fluidBlocks} fluid blocks found, ${task.tickCount} exposed fluid ticks scheduled`,
      );
    }
    level.persistentData.putBoolean(task.key, true);
    queue.shift();
    queued.delete(task.key);
  }

  level.getServer().scheduleInTicks(1, processQueue);
}

NativeEvents.onEvent(ChunkEventLoad, (event) => {
  const level = event.getLevel();
  if (level.isClientSide()) return;
  if (String(level.dimension) !== "minecraft:the_nether") return;

  const chunkPos = event.getChunk().getPos();
  const cx = chunkPos.x;
  const cz = chunkPos.z;
  const minBlockX = chunkPos.getMinBlockX();
  const minBlockZ = chunkPos.getMinBlockZ();
  const key = `${key_prefix}_${cx}_${cz}`;

  if (level.persistentData.getBoolean(key)) return;
  if (queued.has(key)) return;
  
  queued.add(key)
  queue.push({
    level: level,
    key: key,
    chunkX: cx,
    chunkZ: cz,
    minBlockX: minBlockX,
    minBlockZ: minBlockZ,
    y: 63,
    maxY: 128,
    fluidBlocks: 0,
    tickCount: 0,
  });

  if (!workerRunning) {
    workerRunning = true;
    level.getServer().scheduleInTicks(10, processQueue);
  }
});
