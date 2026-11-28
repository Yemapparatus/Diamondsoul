-- ds-sw-monitor.lua - read-only monitor for the DiamondSoul speed and weapon-per-kill TEST ROMs
-- (tools/re/diamond/proto/speed_mod_testrom.asm, weapon_kill_testrom.asm; docs/re/diamond/stats-and-weapons.md).
-- mGBA 0.10+ scripting (Tools > Scripting > File > Load script). It never writes game memory.
--
-- Every 120 frames in game it logs:
--   * lag: emulator frames minus game frames (FrameCounter 0x02000000 counts main-loop passes; a difference means
--     the game ran slower than 60 fps in that window, e.g. because of extra updates);
--   * speed module: on/off, extra updates and skipped updates per second, frames in which the extra-update budget ran
--     out, and every room entity (slots 0x1B..0x48) whose enemy id has a speed class, with its HP and state;
--   * weapon module: handled / pending boss bits, number of grants, last weapon, the equipped weapon and the mirror.
-- It logs every weapon grant and every change of the equipped weapon at once.
-- NOT YET RUN in mGBA: check on the first run that the numbers look sane.

local SLOT_BASE, STRIDE = 0x020004E4, 0x84
local function slot(i) return SLOT_BASE + i * STRIDE end
local function s16(v) if v >= 0x8000 then return v - 0x10000 end return v end

local function findMarker(text)
  for a = 0x087B0000, 0x087CFFFC, 0x100 do
    local ok = true
    for k = 1, #text do
      if emu:read8(a + k - 1) ~= string.byte(text, k) then ok = false; break end
    end
    if ok then return a end
  end
  return nil
end

local spdMark = findMarker("DSOUL-SPEED-TEST")
local wkMark = findMarker("DSOUL-WEAPON-TEST")
local SPD_CFG = spdMark and emu:read32(spdMark + 0x14)
local SPD_RAM = spdMark and emu:read32(spdMark + 0x18)
local WK_CFG = wkMark and emu:read32(wkMark + 0x14)
local WK_RAM = wkMark and emu:read32(wkMark + 0x18)

local function classText(c)
  if c == 0 then return "-" end
  local k = c & 0x0F
  if (c & 0x80) ~= 0 then return string.format("-%.1f%%", k * 12.5) end
  return string.format("+%.1f%%", k * 12.5)
end

local frames, lastFC, lastExtra, lastSkip, budgetOut = 0, nil, 0, 0, 0
local lastCount, lastWeapon = nil, nil

callbacks:add("frame", function()
  frames = frames + 1
  if emu:read8(0x02000010) ~= 4 then return end
  if SPD_RAM and emu:read8(SPD_CFG + 2) ~= 0 and emu:read8(SPD_RAM + 4) == 0 then budgetOut = budgetOut + 1 end

  local weapon = emu:read8(0x02013268)
  if WK_RAM then
    local count = emu:read8(WK_RAM + 0x11)
    if lastCount ~= nil and count ~= lastCount then
      console:log(string.format("[weapon] GRANT #%d: weapon %02X  (BossFlags %04X, pending %04X)", count,
        emu:read8(WK_RAM + 0x10), emu:read16(0x0200037E), emu:read16(WK_RAM + 6)))
    end
    lastCount = count
  end
  if lastWeapon ~= nil and weapon ~= lastWeapon then
    console:log(string.format("[weapon] equipped weapon %02X -> %02X (BossFlags %04X)", lastWeapon, weapon,
      emu:read16(0x0200037E)))
  end
  lastWeapon = weapon

  if frames % 120 ~= 0 then return end
  local fc = emu:read32(0x02000000)
  local lag = lastFC and (120 - (fc - lastFC)) or 0
  lastFC = fc
  local line = string.format("[ds] lag %d/120", lag)
  if SPD_RAM then
    local extra, skip = emu:read32(SPD_RAM + 0x18), emu:read32(SPD_RAM + 0x1C)
    line = line .. string.format(" | speed %s extra %d/s skip %d/s budget-out %d",
      (emu:read8(SPD_CFG) ~= 0 and emu:read8(SPD_RAM + 6) == 0) and "ON" or "off",
      (extra - lastExtra) // 2, (skip - lastSkip) // 2, budgetOut)
    lastExtra, lastSkip, budgetOut = extra, skip, 0
    local list = {}
    for i = 0x1B, 0x48 do
      local e = slot(i)
      if emu:read32(e) ~= 0 then
        local id = emu:read8(e + 0x36)
        local c = (id < 113) and emu:read8(SPD_CFG + 0x18 + id) or 0
        if c ~= 0 then
          list[#list + 1] = string.format("%02X:%02X %s hp%d st%d", i, id, classText(c), s16(emu:read16(e + 0x34)),
            emu:read8(e + 0x0A))
        end
      end
    end
    if #list > 0 then line = line .. " | " .. table.concat(list, ", ") end
  end
  if WK_RAM then
    line = line .. string.format(" | weapon %02X; kills handled %04X pending %04X grants %d last %02X mirror %02X/%02X/%02X",
      weapon, emu:read16(WK_RAM + 4), emu:read16(WK_RAM + 6), emu:read8(WK_RAM + 0x11), emu:read8(WK_RAM + 0x10),
      emu:read8(WK_RAM + 0x14), emu:read8(WK_RAM + 0x1C), emu:read8(WK_RAM + 0x24))
  end
  console:log(line)
end)

console:log(string.format("[ds] monitor loaded: speed build %s, weapon build %s",
  spdMark and string.format("%08X (cfg %08X ram %08X)", spdMark, SPD_CFG, SPD_RAM) or "absent",
  wkMark and string.format("%08X (cfg %08X ram %08X)", wkMark, WK_CFG, WK_RAM) or "absent"))
