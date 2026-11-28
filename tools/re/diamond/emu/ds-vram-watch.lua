-- ds-vram-watch.lua - read-only resource monitor for DiamondSoul boss challenges (swarms, double bosses, Julius twin,
-- extra Death sickles). mGBA 0.10+ scripting (Tools > Scripting > File > Load script). It never writes game memory.
--
-- Why: an extra enemy in a boss room competes for four limited pools. When one runs out the game degrades silently
-- (an enemy deletes itself, an attack does not fire, a sprite shows the wrong colours) or, in the worst case Fuse's
-- GraphicsAllocFixes exists for, a late boss cannot load its graphics at all. This script shows how full each pool
-- is in the current room and logs the high-water marks of every room you leave, so a tester can tell whether a
-- swarm or a second boss fits. Evidence for every address: docs/re/diamond/bosses.md section 2 (VERIFIED by
-- disassembly of the clean USA ROM). NOT YET RUN in mGBA: confirm on first use that the numbers move as expected
-- (e.g. entering a Medusa-head room should take 1 OBJ graphics slot and 1 room palette).
--
-- Pools:
--   OBJ graphics slots  16 x 0x800 bytes of OBJ VRAM. Table 0x02012FF0 + 8*slot: byte0 bit0 = used, byte1 = run
--                       length. Loader LoadOBJTilesGfx 0x0803B800; a 4-slot graphic needs a free run aligned to 4.
--   room OBJ palettes   4 entries (OBJ palettes 0xA..0xD): pointer list 0x020003E0, sub-index bytes 0x020003F0.
--                       LoadPalette 0x08068264 returns -1 when all 4 hold other (pointer, sub) pairs.
--   affine matrices     32 bits at 0x03001A0C (bit set = used), allocator 0x0803E654 (rotating sprites).
--   entity slots        room entities 0x1B..0x48 (46), particles/projectiles 0x49..0xCF (135); 0x84 bytes each.

local GAME_STATE, MENU_STATE, ROOM = 0x02000010, 0x02000064, 0x02000088
local GLOBAL_FLAGS, BOSS_FLAGS = 0x0200042C, 0x0200037E
local GFX_TABLE, PAL_PTRS, PAL_SUBS = 0x02012FF0, 0x020003E0, 0x020003F0
local AFFINE_MASK = 0x03001A0C
local ENT0, STRIDE = 0x020004E4, 0x84
local CUR_BOSS = 0x02013220   -- "current boss" pointer written by FUN_08034498 (0 when no fight)

local BOSS = { [0x21]="CreakingSkull", [0x36]="Manticore", [0x3C]="GreatArmor", [0x45]="BigGolem",
  [0x6A]="Headhunter", [0x6B]="Death", [0x6C]="Legion", [0x6D]="Balore", [0x6E]="Julius", [0x6F]="Graham",
  [0x70]="Chaos", [0x0E]="Ghost", [0x14]="WingedSkel", [0x39]="MedusaHead" }

local function s16(v) if v >= 0x8000 then return v - 0x10000 end return v end

local function gfxState()
  local used, map, free = 0, {}, 0
  for i = 0, 15 do
    local b = emu:read8(GFX_TABLE + 8 * i)
    if (b & 1) ~= 0 then used = used + 1; map[#map + 1] = "#" else free = free + 1; map[#map + 1] = "." end
  end
  local free4 = 0   -- free runs of 4 aligned to 4 (what Death/Legion/Headhunter/Balore/Grand Cross need)
  for base = 0, 12, 4 do
    local ok = true
    for i = base, base + 3 do if (emu:read8(GFX_TABLE + 8 * i) & 1) ~= 0 then ok = false end end
    if ok then free4 = free4 + 1 end
  end
  return used, table.concat(map), free4
end

local function palState()
  local n, s = 0, {}
  for i = 0, 3 do
    local p = emu:read32(PAL_PTRS + 4 * i)
    if p ~= 0 then n = n + 1; s[#s + 1] = string.format("%07X/%d", p & 0x0FFFFFFF, emu:read8(PAL_SUBS + i))
    else s[#s + 1] = "-" end
  end
  return n, table.concat(s, " ")
end

local function bitcount(v) local c = 0; while v ~= 0 do c = c + (v & 1); v = v >> 1 end; return c end

local function slotState()
  local room, part, bosses = 0, 0, {}
  for i = 0x1B, 0xCF do
    local e = ENT0 + i * STRIDE
    if emu:read32(e) ~= 0 then
      if i <= 0x48 then
        room = room + 1
        local id = emu:read8(e + 0x36)
        local name = BOSS[id]
        if name and s16(emu:read16(e + 0x34)) > 0 then
          bosses[#bosses + 1] = string.format("%s@%02X hp%d st%02X", name, i, s16(emu:read16(e + 0x34)), emu:read8(e + 0x0A))
        end
      else part = part + 1 end
    end
  end
  return room, part, bosses
end

local buf = nil
pcall(function() buf = console:createBuffer("DS resources") end)

local hw = nil
local function resetHw(room) hw = { room = room, gfx = 0, free4min = 4, pal = 0, aff = 0, rs = 0, ps = 0, frames = 0 } end

local frame = 0
callbacks:add("frame", function()
  frame = frame + 1
  if emu:read8(GAME_STATE) ~= 4 then return end
  local room = emu:read32(ROOM)
  if hw == nil then resetHw(room) end
  if room ~= hw.room then
    if hw.frames > 0 then
      console:log(string.format("[DS res] room %08X: gfx max %d/16, free 4-runs min %d, room palettes max %d/4, affine max %d/32, room slots max %d/46, particles max %d/135",
        hw.room, hw.gfx, hw.free4min, hw.pal, hw.aff, hw.rs, hw.ps))
    end
    resetHw(room)
  end
  local gu, gmap, f4 = gfxState()
  local pn, ps = palState()
  local aff = bitcount(emu:read32(AFFINE_MASK))
  local rs, pa, bosses = slotState()
  hw.frames = hw.frames + 1
  if gu > hw.gfx then hw.gfx = gu end
  if f4 < hw.free4min then hw.free4min = f4 end
  if pn > hw.pal then hw.pal = pn end
  if aff > hw.aff then hw.aff = aff end
  if rs > hw.rs then hw.rs = rs end
  if pa > hw.ps then hw.ps = pa end
  if (frame % 10) ~= 0 then return end
  local text = string.format(
    "room %08X  menu %d  fight %s  bossflags %04X  curBoss %08X\n" ..
    "OBJ gfx slots [%s] used %d/16  free aligned 4-runs %d (min %d)\n" ..
    "room palettes %d/4: %s (max %d)\n" ..
    "affine %d/32 (max %d)   room slots %d/46 (max %d)   particles %d/135 (max %d)\n" ..
    "bosses/swarm: %s\n",
    room, emu:read8(MENU_STATE), ((emu:read32(GLOBAL_FLAGS) & 2) ~= 0) and "ARMED" or "-", emu:read16(BOSS_FLAGS),
    emu:read32(CUR_BOSS), gmap, gu, f4, hw.free4min, pn, ps, hw.pal, aff, hw.aff, rs, hw.rs, pa, hw.ps,
    (#bosses > 0) and table.concat(bosses, ", ") or "none")
  if buf then buf:clear(); buf:print(text)
  elseif (frame % 120) == 0 then console:log(text) end
end)

console:log("[DS res] resource monitor loaded (read-only)")
