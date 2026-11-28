-- ds-boss-test.lua - attempt logger for human DiamondSoul boss tests (mGBA 0.10+ scripting: Tools > Scripting).
-- Read-only: it never writes game memory. It prints one line per boss attempt to the scripting console and
-- appends it to ds-boss-tests.csv (next to mGBA's working directory) when the Lua io library is available.
-- Addresses: docs/re/diamond/aos-kb.md (VERIFIED against the clean USA ROM). NOT YET RUN in mGBA (UNTESTED; the
-- headless runner has no scripting). Results go to docs/re/diamond/tests/<mod>.csv (columns: tests/README.md).

local BOSS = { [0x21]="Creaking Skull", [0x36]="Manticore", [0x3C]="Great Armor", [0x45]="Big Golem",
  [0x6A]="Headhunter", [0x6B]="Death", [0x6C]="Legion", [0x6D]="Balore", [0x6E]="Julius",
  [0x6F]="Graham", [0x70]="Chaos" }
local FLAG = { [0x21]=0x0800, [0x36]=0x0400, [0x3C]=0x8000, [0x45]=0x1000, [0x6A]=0x0010, [0x6B]=0x0002,
  [0x6C]=0x0020, [0x6D]=0x0040, [0x6E]=0x0004, [0x6F]=0x0001, [0x70]=0x0080 }

local GAME_STATE, GLOBAL_FLAGS, BOSS_FLAGS = 0x02000010, 0x0200042C, 0x0200037E
local PLAYER_HP, PLAYER_MAXHP, ROOM = 0x0201327A, 0x0201327E, 0x02000088
local SLOT0, SLOTS, STRIDE = 0x020012D0, 46, 0x84            -- room entity slots 0x1B..0x48

local function s16(v) if v >= 0x8000 then return v - 0x10000 end return v end

local function findBoss()
  local id, hp, n = nil, 0, 0
  for i = 0, SLOTS - 1 do
    local e = SLOT0 + i * STRIDE
    if emu:read32(e) ~= 0 then
      local eid = emu:read8(e + 0x36)
      if BOSS[eid] then
        n = n + 1
        local h = s16(emu:read16(e + 0x34))
        if id == nil or h > hp then id, hp = eid, h end
      end
    end
  end
  return id, hp, n
end

local attempt = nil
local count = 0
local csv = nil
pcall(function()
  csv = io.open("ds-boss-tests.csv", "a")
  if csv then csv:write("attempt,boss,result,seconds,hits_taken,damage_taken,min_hp,max_hp,boss_hp_left,room\n") end
end)

local function finish(result)
  count = count + 1
  local a = attempt
  local secs = (a.frames or 0) / 59.73
  local line = string.format("%d,%s,%s,%.1f,%d,%d,%d,%d,%d,0x%08X", count, BOSS[a.id] or "?", result, secs,
    a.hits, a.dmg, a.minHp, a.maxHp, a.bossHp, a.room)
  console:log("[DS test] " .. line)
  if csv then csv:write(line .. "\n"); csv:flush() end
  attempt = nil
end

callbacks:add("frame", function()
  local state = emu:read8(GAME_STATE)
  local fight = (emu:read32(GLOBAL_FLAGS) & 2) ~= 0
  local hp = emu:read16(PLAYER_HP)
  if attempt == nil then
    if state == 4 and fight then
      local id, bhp = findBoss()
      if id then
        attempt = { id = id, frames = 0, hits = 0, dmg = 0, lastHp = hp, minHp = hp, maxHp = emu:read16(PLAYER_MAXHP),
          bossHp = bhp, room = emu:read32(ROOM) }
      end
    end
    return
  end
  attempt.frames = attempt.frames + 1
  if hp < attempt.lastHp then attempt.hits = attempt.hits + 1; attempt.dmg = attempt.dmg + (attempt.lastHp - hp) end
  attempt.lastHp = hp
  if hp < attempt.minHp then attempt.minHp = hp end
  local id, bhp = findBoss()
  if id then attempt.bossHp = bhp end
  if state ~= 4 or hp == 0 then finish("death")
  elseif not fight then
    if (emu:read16(BOSS_FLAGS) & (FLAG[attempt.id] or 0)) ~= 0 then finish("win") else finish("left") end
  end
end)

console:log("[DS test] boss attempt logger loaded")
