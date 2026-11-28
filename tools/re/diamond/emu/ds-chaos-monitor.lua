-- ds-chaos-monitor.lua - read-only monitor for the Chaos core fight (mGBA 0.10+ scripting: Tools > Scripting).
-- Use it with the Chaos test ROMs (tools/re/diamond/proto/chaos_mods_testrom*.asm) or any ROM: it never writes game
-- memory. Every 30 frames inside room 11:22 it logs the core(s), the bone snakes and the resources a second snake
-- needs; it also logs every change of the snake count. Addresses: docs/re/diamond/chaos.md (VERIFIED against the
-- clean USA ROM by disassembly). NOT YET RUN in mGBA: check on the first run that the numbers look sane.

local CORE_ROOM   = 0x08522BDC            -- room 11:22 header; [0x02000088] = current room
local CORE_UPDATE = 0x080A6ED5            -- phase-2 core update (EnemyChaos2Update)
local HEAD_UPDATE = 0x080A5A7D            -- bone snake head (BoneDragonUpdate)
local SEG_UPDATE  = 0x080A62B9            -- bone snake segment
local SLOT_BASE, STRIDE = 0x020004E4, 0x84
local HEAP, AFF = 0x020143F4, 0x030019D8  -- work heap (512 words); affine allocator state (+0x2E start, +0x30 count, +0x34 bits)
local DS_RAM = 0x0203F200                 -- CH_RAM of the test ROM (signature "CHDS", DVD entries, live config)

local function slot(i) return SLOT_BASE + i * STRIDE end
local function s16(v) if v >= 0x8000 then return v - 0x10000 end return v end
local function s32(v) if v >= 0x80000000 then return v - 0x100000000 end return v end

local function freeSlots(first, last)
  local n = 0
  for i = first, last do if emu:read32(slot(i)) == 0 then n = n + 1 end end
  return n
end

local function heapLargestFree()
  local idx, best = 0, 0
  while idx <= 0x1FE do
    local h = HEAP + idx * 4
    local used, size = emu:read16(h), emu:read16(h + 2)
    if used == 0 and size > best then best = size end
    idx = idx + size + 1
  end
  return best                                -- a snake needs >= 182 (FUN_0806C2CC: size >= 180 + 2)
end

local function affineFree()
  local start, count, bits = emu:read16(AFF + 0x2E), emu:read16(AFF + 0x30), emu:read32(AFF + 0x34)
  local n = 0
  for b = start, math.min(start + count, 32) - 1 do if (bits >> b) & 1 == 0 then n = n + 1 end end
  return n                                   -- a snake needs 2 (head + tail)
end

local lastHeads = -1
local frame = 0
callbacks:add("frame", function()
  frame = frame + 1
  if emu:read32(0x02000088) ~= CORE_ROOM then lastHeads = -1; return end
  local cores, heads, segs = {}, 0, 0
  for i = 0x1B, 0xDF do
    local e = slot(i)
    local u = emu:read32(e)
    if u == CORE_UPDATE and emu:read8(e + 0x36) == 0x70 then
      cores[#cores + 1] = string.format("core@%08X st=%d/%d hp=%d eyes=%d x=%.1f y=%.1f", e, emu:read8(e + 0x0A),
        emu:read8(e + 0x0B), s16(emu:read16(e + 0x34)), emu:read8(e + 0x1C), s32(emu:read32(e + 0x40)) / 65536,
        s32(emu:read32(e + 0x44)) / 65536)
    elseif u == HEAD_UPDATE and emu:read8(e + 0x0A) ~= 10 then heads = heads + 1
    elseif u == SEG_UPDATE then segs = segs + 1 end
  end
  if heads ~= lastHeads then
    console:log(string.format("[chaos] f%d snake heads %d -> %d (segments %d)", frame, math.max(lastHeads, 0), heads, segs))
    lastHeads = heads
  end
  if frame % 30 ~= 0 then return end
  local alt = (emu:read8(0x0200008E) & 0x40) ~= 0
  local roomFree = alt and freeSlots(0xD0, 0xDF) or freeSlots(0x1B, 0x48)
  local dsSig = emu:read32(DS_RAM) == 0x53444843
  local dsInfo = ""
  if dsSig then
    dsInfo = string.format(" | DS flags=%02X thr=%d vx=%.3f vy=%.3f", emu:read8(DS_RAM + 0x20), emu:read16(DS_RAM + 0x22),
      s32(emu:read32(DS_RAM + 0x34)) / 65536, s32(emu:read32(DS_RAM + 0x38)) / 65536)
  end
  console:log(string.format("[chaos] %s | heads %d segs %d | free: room %d particle %d heap %d affine %d | cam %d,%d%s",
    (#cores > 0) and table.concat(cores, " ; ") or "no core", heads, segs, roomFree, freeSlots(0x49, 0xCF),
    heapLargestFree(), affineFree(), emu:read16(0x0200A09A), emu:read16(0x0200A09E), dsInfo))
end)

console:log("[chaos] monitor loaded (room 11:22 only)")
