/* aos-runner.c - window-free headless mGBA driver for the Aria of Sorrow randomizer smoke tests.
 *
 * Links libmgba built from the official mGBA source (0.10.5, MPL-2.0) by tools/emu/build.mjs. There is no frontend:
 * no window, no audio device, no input device, no OpenGL. Nothing is read or written implicitly: no mGBA config
 * file, no BIOS search (mGBA's built-in HLE BIOS is used unless --bios is given), no .sav next to the ROM (save
 * memory lives in RAM only), no autoloaded patches or cheats. Every file this program writes is named by a command.
 *
 * Usage:
 *   aos-runner --rom <file.gba> [--bios <file>] [--script <file> | --stdin] [--hang-frames N] [--no-aos]
 *              [--log all|warn] [--quiet]
 *   aos-runner --version
 *
 * Commands (one per line; '#' starts a comment; numbers are decimal or 0x-hex). Each command prints exactly one JSON
 * line ({"type":"reply",...}); the last line is always {"type":"report",...}. The command reference is in
 * docs/EMULATOR-TESTS.md. tools/emu/run.mjs drives this program over stdin/stdout.
 *
 * Watchdog (checked after every frame): illegal opcode, jump to an unmapped address, CPU Stop with no wake source,
 * PC outside BIOS/IWRAM/ROM, the same non-BIOS PC at the end of K frames, no VBlankIntrWait/IntrWait/Halt for K
 * frames, game frame counter (0x02000000) frozen for K frames, game reset (SoftReset / RegisterRamReset SWI or the
 * frame counter going back), canary bytes changed.
 *
 * 1.1.0 (docs/speedup/PLAN.md ranks 3, 5, 6, 10): lookup-table hex and direct memory-block reads for readbytes; lazy
 * rendering (config render always|lazy|off, mGBA's GBA frameskip: emulation is unchanged, only the software
 * renderer's drawing is skipped); batched sampling (readmulti, step, run N nostatus, in-runner traces); runnerstate
 * save/load for branching scenarios from one boot. With the default `config render always` and none of the new
 * commands, every reply and the report are byte-identical to 1.0.0 except the version string.
 */
#include <mgba/flags.h>
#include <mgba/core/core.h>
#include <mgba/core/log.h>
#include <mgba/core/serialize.h>
#include <mgba/core/version.h>
#include <mgba/gba/core.h>
#include <mgba/internal/arm/arm.h>
#include <mgba/internal/gba/gba.h>
#include <mgba-util/vfs.h>

#include <ctype.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#else
#include <strings.h>
#define _stricmp strcasecmp
#define _strdup strdup
#endif

#define RUNNER_VERSION "1.1.0"

/* ---- Aria of Sorrow (USA) RAM map (docs/re/diamond/aos-kb.md, VERIFIED there unless noted) ---- */
#define AOS_FRAME_COUNTER 0x02000000u /* u32, incremented by the game loop */
#define AOS_GAME_STATE 0x02000010u    /* u8, 4 = in game */
#define AOS_KEYS_HELD 0x02000014u     /* u16 */
#define AOS_INPUT_LOCK 0x0200001Bu    /* u8 */
#define AOS_SKIP_EVENTS 0x02000060u   /* u8 (Xanthus label) */
#define AOS_MENU_STATE 0x02000064u    /* u8, 1 = in game, 3 = transition, 6 = pause, 8 = teleport */
#define AOS_MENU_SUB 0x02000065u
#define AOS_ROOM_PTR 0x02000088u      /* u32 current room header */
#define AOS_AREA 0x0200009Eu          /* u8 save sector */
#define AOS_ROOM_IDX 0x0200009Fu      /* u8 save room */
#define AOS_GAME_MODE 0x020000A1u     /* u8 */
#define AOS_GAME_TIME 0x020000ACu     /* u32 */
#define AOS_BOSS_FLAGS 0x0200037Eu    /* u16 */
#define AOS_ENTITY_LIST 0x020003DCu   /* u32 */
#define AOS_GLOBAL_FLAGS 0x0200042Cu  /* u32, & 2 = boss fight */
#define AOS_LANG_WORD 0x020004D0u     /* u32, 2 = French (DiamondSoul trampolines need != 2) */
#define AOS_PLAYER 0x020004E4u        /* entity slot 0 */
#define AOS_PAUSE_FLAGS 0x0200A074u
#define AOS_SCROLL_X 0x0200A098u      /* BG1 scroll, 16.16 (INFERRED format) */
#define AOS_SCROLL_Y 0x0200A09Cu
#define AOS_JULIUS 0x02013266u
#define AOS_WEAPON 0x02013268u
#define AOS_LEVEL 0x02013279u
#define AOS_HP 0x0201327Au
#define AOS_MP 0x0201327Cu
#define AOS_MAX_HP 0x0201327Eu
#define AOS_MAX_MP 0x02013280u
#define AOS_ROOM_SLOTS 0x020012D0u    /* slots 0x1B..0x48 */
#define AOS_ROOM_SLOT_COUNT 46
#define AOS_PARTICLE_SLOTS 0x02002A88u /* slots 0x49..0xCF */
#define AOS_PARTICLE_SLOT_COUNT 135
#define AOS_ENTITY_STRIDE 0x84u
/* DiamondSoul RAM (docs/DIAMONDSOUL-DESIGN.md 2.5 / 4.3) */
#define DS_RAM 0x0203F000u
#define DS_MAILBOX 0x0203F0F0u /* u8 command, u8 arg0, u16 arg1, u32 arg2; the ROM clears the command byte */
#define DS_CANARY 0x0203F7F0u

#define MAX_EVENTS 64
#define MAX_LOGS 48
#define MAX_CANARIES 8
#define MAX_WATCHES 32
#define MAX_WATCH_CHANGES 16
#define MAX_SHOTS 256
#define MAX_TRACES 32
#define MAX_REGION 0x40000u    /* one readbytes / readmulti / step / trace region */
#define MAX_MULTI 0x100000u    /* all regions of one readmulti / step reply */

enum RenderMode { RENDER_ALWAYS = 0, RENDER_LAZY = 1, RENDER_OFF = 2 };
static const char* const RENDER_NAMES[] = { "always", "lazy", "off" };

/* Direct views of mGBA's memory blocks (mirror-free base ranges only). Byte reads there are plain array reads in
 * GBALoad8 as well, without side effects; every other address (IO, BIOS, ROM, SRAM, mirrors) still goes over the bus. */
struct DirectBlock {
	uint32_t base;
	uint32_t size;
	const uint8_t* p;
};

/* trace add: `len` bytes at `addr` appended to the trace file every `every` frames; trace count: frames in which
 * [addr] <op> value held (both checked in afterFrame, next to the watchdog) */
struct Trace {
	char name[32];
	bool isCount;
	uint32_t addr;
	uint32_t len;
	uint32_t every;
	uint32_t countdown;
	uint32_t records;
	int size;
	char op[3];
	uint32_t value;
	uint32_t framesChecked;
	uint32_t hits;
	uint32_t firstHit;
	uint32_t lastHit;
};

struct TimelineEntry {
	uint32_t frame;
	uint32_t keys;
};

struct Shot {
	uint32_t frame;
	char* path;
	bool done;
	bool ok;
};

struct Event {
	uint32_t frame;
	uint32_t lastFrame;
	uint32_t count; /* identical consecutive events (same kind, pc, value) are merged */
	char kind[28];
	uint32_t pc;
	uint32_t value;
};

/* one entry per distinct (category, format string): vanilla AoS logs thousands of identical game errors */
struct LogEntry {
	const char* format; /* mGBA's format literal; a heap copy after runnerstate load (ownedFormat) */
	bool ownedFormat;
	int categoryId;
	uint32_t firstFrame;
	uint32_t lastFrame;
	uint32_t count;
	int level;
	char category[24];
	char message[160]; /* first formatted instance */
};

struct Canary {
	char name[32];
	uint32_t addr;
	uint32_t len;
	uint8_t* expect;
	bool failOnChange;
	bool violated;
	uint32_t frame;
	uint32_t offset;
	uint8_t got;
	uint8_t want;
	uint32_t changedBytes;
};

struct Watch {
	char name[32];
	uint32_t addr;
	int size;
	bool init;
	uint32_t value;
	uint32_t min;
	uint32_t max;
	uint32_t changes;
	uint32_t firstChangeFrame;
	uint32_t lastChangeFrame;
	uint32_t logFrame[MAX_WATCH_CHANGES];
	uint32_t logValue[MAX_WATCH_CHANGES];
};

struct Buf {
	char* p;
	size_t n;
	size_t cap;
};

static struct Runner {
	struct mCore* core;
	struct ARMCore* cpu;
	struct GBA* gba;
	color_t* video;
	unsigned width;
	unsigned height;
	uint8_t* ewram;
	size_t ewramSize;
	char* romPath;
	uint8_t* romData;
	size_t romSize;
	uint32_t romCrc;

	uint32_t frame;
	uint32_t keys;
	struct TimelineEntry* timeline;
	size_t tlCount;
	size_t tlCap;
	size_t tlNext;
	struct Shot shots[MAX_SHOTS];
	size_t shotCount;
	size_t shotsWritten;

	/* configuration */
	uint32_t hangFrames;
	uint32_t stuckPcFrames;
	bool aos;
	bool stopOnFail;
	bool allowReset;
	bool allowEwramExec;
	bool logAll;
	bool quiet;
	char* failShotPath;

	/* watchdog */
	uint32_t lastPc;
	uint32_t pcSameFrames;
	uint32_t waitSwisThisFrame;
	uint32_t waitSwisLastFrame;
	uint32_t waitSwisTotal;
	uint32_t lastWaitFrame;
	bool waitSeen;
	uint32_t keyReadsThisFrame;
	uint32_t keyReadsLastFrame;
	uint32_t lastFc;
	uint32_t lastFcChangeFrame;
	uint32_t fcAdvances;
	uint32_t maxFcStall;
	uint32_t swiCounts[256];
	uint32_t roomSlotsNow;
	uint32_t roomSlotsMax;
	uint32_t particleSlotsNow;
	uint32_t particleSlotsMax;

	/* result */
	bool failed;
	char failKind[16];
	char failDetail[200];
	uint32_t failFrame;
	uint32_t failPc;
	struct Event events[MAX_EVENTS];
	size_t eventCount;
	uint32_t eventsDropped;
	struct LogEntry logs[MAX_LOGS];
	size_t logCount;
	uint32_t logKindsDropped;
	uint32_t logTotal;
	uint32_t logByLevel[8];
	struct Canary canaries[MAX_CANARIES];
	size_t canaryCount;
	struct Watch watches[MAX_WATCHES];
	size_t watchCount;

	/* rendering */
	int renderMode;
	bool lastRendered; /* the video buffer holds the frame that ran last */
	uint32_t framesRendered;
	uint32_t framesSkipped;

	/* memory views and traces */
	struct DirectBlock direct[5];
	size_t directCount;
	struct Trace traces[MAX_TRACES];
	size_t traceCount;
	FILE* traceFile;
	char* tracePath;
	uint64_t traceBytes;

	void (*origSwi16)(struct ARMCore*, int);
	void (*origSwi32)(struct ARMCore*, int);
	void (*origIllegal)(struct ARMCore*, uint32_t);
	void (*origStub)(struct ARMCore*, uint32_t);
	struct mCoreCallbacks callbacks;
	struct mLogger logger;

	unsigned commandId;
	clock_t startClock;
} R;

/* ------------------------------------------------------------------ utilities */

static void bufGrow(struct Buf* b, size_t extra) {
	if (b->n + extra + 1 <= b->cap) {
		return;
	}
	size_t cap = b->cap ? b->cap : 1024;
	while (cap < b->n + extra + 1) {
		cap *= 2;
	}
	char* p = realloc(b->p, cap);
	if (!p) {
		fprintf(stderr, "aos-runner: out of memory\n");
		exit(1);
	}
	b->p = p;
	b->cap = cap;
}

static void bprintf(struct Buf* b, const char* fmt, ...) {
	va_list args;
	va_start(args, fmt);
	char tmp[512];
	int len = vsnprintf(tmp, sizeof(tmp), fmt, args);
	va_end(args);
	if (len < 0) {
		return;
	}
	if ((size_t) len < sizeof(tmp)) {
		bufGrow(b, (size_t) len);
		memcpy(b->p + b->n, tmp, (size_t) len + 1);
		b->n += (size_t) len;
		return;
	}
	bufGrow(b, (size_t) len);
	va_start(args, fmt);
	vsnprintf(b->p + b->n, (size_t) len + 1, fmt, args);
	va_end(args);
	b->n += (size_t) len;
}

static void bstr(struct Buf* b, const char* s) {
	bufGrow(b, 2);
	b->p[b->n++] = '"';
	for (; s && *s; ++s) {
		unsigned char c = (unsigned char) *s;
		bufGrow(b, 7);
		if (c == '"' || c == '\\') {
			b->p[b->n++] = '\\';
			b->p[b->n++] = (char) c;
		} else if (c < 0x20) {
			b->n += (size_t) snprintf(b->p + b->n, 7, "\\u%04x", c);
		} else {
			b->p[b->n++] = (char) c;
		}
	}
	bufGrow(b, 1);
	b->p[b->n++] = '"';
	b->p[b->n] = 0;
}

static void bhex(struct Buf* b, uint32_t v, int digits) {
	bprintf(b, "\"0x%0*X\"", digits, v);
}

static void emitLine(struct Buf* b) {
	fwrite(b->p, 1, b->n, stdout);
	fputc('\n', stdout);
	fflush(stdout);
}

static uint32_t crcTable[256];

static void crcInit(void) {
	for (uint32_t i = 0; i < 256; ++i) {
		uint32_t c = i;
		for (int k = 0; k < 8; ++k) {
			c = (c & 1) ? 0xEDB88320u ^ (c >> 1) : c >> 1;
		}
		crcTable[i] = c;
	}
}

static uint32_t crcUpdate(uint32_t crc, const uint8_t* p, size_t n) {
	crc = ~crc;
	for (size_t i = 0; i < n; ++i) {
		crc = crcTable[(crc ^ p[i]) & 0xFF] ^ (crc >> 8);
	}
	return ~crc;
}

/* Long-path-safe fopen: the scratchpad paths used by the tests exceed MAX_PATH (260), which mGBA's own VFile layer
 * (wchar_t wpath[PATH_MAX]) and plain fopen cannot open. */
static FILE* openFile(const char* path, const char* mode) {
#ifdef _WIN32
	wchar_t wpath[4096];
	wchar_t wfull[4096 + 8];
	wchar_t wmode[8];
	if (!MultiByteToWideChar(CP_UTF8, 0, path, -1, wpath, 4096)) {
		return NULL;
	}
	for (wchar_t* p = wpath; *p; ++p) {
		if (*p == L'/') {
			*p = L'\\';
		}
	}
	DWORD n = GetFullPathNameW(wpath, 4096, wfull + 4, NULL);
	if (!n || n >= 4096) {
		return NULL;
	}
	if (wfull[4] == L'\\' && wfull[5] == L'\\') {
		/* UNC path: \\server\share -> \\?\UNC\server\share */
		memmove(wfull + 8, wfull + 6, (n - 1) * sizeof(wchar_t));
		memcpy(wfull, L"\\\\?\\UNC\\", 8 * sizeof(wchar_t));
	} else {
		memcpy(wfull, L"\\\\?\\", 4 * sizeof(wchar_t));
	}
	MultiByteToWideChar(CP_UTF8, 0, mode, -1, wmode, 8);
	return _wfopen(wfull, wmode);
#else
	return fopen(path, mode);
#endif
}

static uint8_t* readWholeFile(const char* path, size_t* sizeOut) {
	FILE* f = openFile(path, "rb");
	if (!f) {
		return NULL;
	}
	if (fseek(f, 0, SEEK_END) != 0) {
		fclose(f);
		return NULL;
	}
	long size = ftell(f);
	if (size < 0) {
		fclose(f);
		return NULL;
	}
	fseek(f, 0, SEEK_SET);
	uint8_t* data = malloc(size ? (size_t) size : 1);
	if (!data || fread(data, 1, (size_t) size, f) != (size_t) size) {
		free(data);
		fclose(f);
		return NULL;
	}
	fclose(f);
	*sizeOut = (size_t) size;
	return data;
}

static bool writeWholeFile(const char* path, const void* data, size_t size) {
	FILE* f = openFile(path, "wb");
	if (!f) {
		return false;
	}
	bool ok = fwrite(data, 1, size, f) == size;
	ok = (fclose(f) == 0) && ok;
	return ok;
}

static bool parseU32(const char* s, uint32_t* out) {
	if (!s || !*s) {
		return false;
	}
	char* end = NULL;
	unsigned long long v = strtoull(s, &end, 0);
	if (!end || *end || v > 0xFFFFFFFFull) {
		return false;
	}
	*out = (uint32_t) v;
	return true;
}

static const char* const KEY_NAMES[] = { "A", "B", "SELECT", "START", "RIGHT", "LEFT", "UP", "DOWN", "R", "L" };

static bool parseKeys(const char* s, uint32_t* out) {
	uint32_t keys = 0;
	if (!s) {
		return false;
	}
	if (!strcmp(s, "-") || !_stricmp(s, "none") || !strcmp(s, "0")) {
		*out = 0;
		return true;
	}
	if (s[0] == '0' && (s[1] == 'x' || s[1] == 'X')) {
		return parseU32(s, out);
	}
	char tmp[128];
	snprintf(tmp, sizeof(tmp), "%s", s);
	for (char* tok = strtok(tmp, "+,|"); tok; tok = strtok(NULL, "+,|")) {
		bool found = false;
		for (int k = 0; k < 10; ++k) {
			if (!_stricmp(tok, KEY_NAMES[k])) {
				keys |= 1u << k;
				found = true;
				break;
			}
		}
		if (!found) {
			return false;
		}
	}
	*out = keys;
	return true;
}

static void bkeys(struct Buf* b, uint32_t keys) {
	char tmp[96] = "";
	for (int k = 0; k < 10; ++k) {
		if (keys & (1u << k)) {
			if (tmp[0]) {
				strcat(tmp, "+");
			}
			strcat(tmp, KEY_NAMES[k]);
		}
	}
	bstr(b, tmp[0] ? tmp : "none");
}

/* ------------------------------------------------------------------ memory access */

static bool inEwram(uint32_t addr, uint32_t len) {
	return R.ewram && addr >= 0x02000000u && addr - 0x02000000u + len <= R.ewramSize;
}

static uint32_t rd8(uint32_t addr) {
	if (inEwram(addr, 1)) {
		return R.ewram[addr - 0x02000000u];
	}
	return R.core->busRead8(R.core, addr);
}

static uint32_t rd16(uint32_t addr) {
	if (inEwram(addr, 2)) {
		const uint8_t* p = &R.ewram[addr - 0x02000000u];
		return (uint32_t) p[0] | ((uint32_t) p[1] << 8);
	}
	return R.core->busRead16(R.core, addr);
}

static uint32_t rd32(uint32_t addr) {
	if (inEwram(addr, 4)) {
		const uint8_t* p = &R.ewram[addr - 0x02000000u];
		return (uint32_t) p[0] | ((uint32_t) p[1] << 8) | ((uint32_t) p[2] << 16) | ((uint32_t) p[3] << 24);
	}
	return R.core->busRead32(R.core, addr);
}

static uint32_t rdSized(uint32_t addr, int size) {
	switch (size) {
	case 8:
		return rd8(addr);
	case 16:
		return rd16(addr);
	default:
		return rd32(addr);
	}
}

static void wrSized(uint32_t addr, int size, uint32_t v) {
	switch (size) {
	case 8:
		R.core->busWrite8(R.core, addr, (uint8_t) v);
		break;
	case 16:
		R.core->busWrite16(R.core, addr, (uint16_t) v);
		break;
	default:
		R.core->busWrite32(R.core, addr, v);
		break;
	}
}

static void initDirectBlocks(void) {
	static const uint32_t bases[] = { 0x02000000u, 0x03000000u, 0x05000000u, 0x06000000u, 0x07000000u };
	R.directCount = 0;
	for (size_t i = 0; i < sizeof(bases) / sizeof(*bases); ++i) {
		size_t size = 0;
		const uint8_t* p = mCoreGetMemoryBlock(R.core, bases[i], &size);
		if (p && size) {
			R.direct[R.directCount].base = bases[i];
			R.direct[R.directCount].size = (uint32_t) size;
			R.direct[R.directCount].p = p;
			++R.directCount;
		}
	}
}

static uint8_t rdByte(uint32_t a) {
	for (size_t k = 0; k < R.directCount; ++k) {
		const struct DirectBlock* d = &R.direct[k];
		if (a >= d->base && a - d->base < d->size) {
			return d->p[a - d->base];
		}
	}
	return (uint8_t) rd8(a);
}

/* Bytes [addr, addr + len) into out, exactly the values rd8 (GBALoad8) returns: one memcpy when the range lies inside
 * one direct block, else byte by byte (direct block or bus). */
static void readRange(uint32_t addr, uint32_t len, uint8_t* out) {
	for (size_t k = 0; k < R.directCount; ++k) {
		const struct DirectBlock* d = &R.direct[k];
		if (addr >= d->base && addr - d->base < d->size && len <= d->size - (addr - d->base)) {
			memcpy(out, d->p + (addr - d->base), len);
			return;
		}
	}
	for (uint32_t i = 0; i < len; ++i) {
		out[i] = rdByte(addr + i);
	}
}

static uint8_t* scratchBytes(size_t n) {
	static uint8_t* p = NULL;
	static size_t cap = 0;
	if (n > cap) {
		size_t c = cap ? cap : 4096;
		while (c < n) {
			c *= 2;
		}
		uint8_t* q = realloc(p, c);
		if (!q) {
			fprintf(stderr, "aos-runner: out of memory\n");
			exit(1);
		}
		p = q;
		cap = c;
	}
	return p;
}

static const char HEX_DIGITS[16] = { '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f' };

/* lower-case hex of len bytes through a lookup table (1.0.0 printed "%02x" per byte: same text, 4-6x slower) */
static void bhexbytes(struct Buf* b, const uint8_t* p, uint32_t len) {
	bufGrow(b, (size_t) len * 2);
	char* o = b->p + b->n;
	for (uint32_t i = 0; i < len; ++i) {
		o[2 * i] = HEX_DIGITS[p[i] >> 4];
		o[2 * i + 1] = HEX_DIGITS[p[i] & 15];
	}
	b->n += (size_t) len * 2;
	b->p[b->n] = 0;
}

/* `"hex"` of the region [addr, addr + len) */
static void bhexrange(struct Buf* b, uint32_t addr, uint32_t len) {
	uint8_t* tmp = scratchBytes(len ? len : 1);
	readRange(addr, len, tmp);
	bufGrow(b, 1);
	b->p[b->n++] = '"';
	bhexbytes(b, tmp, len);
	bufGrow(b, 1);
	b->p[b->n++] = '"';
	b->p[b->n] = 0;
}

static int parseSize(const char* s) {
	if (!s) {
		return 0;
	}
	if (!strcmp(s, "8") || !_stricmp(s, "u8") || !_stricmp(s, "b")) {
		return 8;
	}
	if (!strcmp(s, "16") || !_stricmp(s, "u16") || !_stricmp(s, "h")) {
		return 16;
	}
	if (!strcmp(s, "32") || !_stricmp(s, "u32") || !_stricmp(s, "w")) {
		return 32;
	}
	return 0;
}

/* ------------------------------------------------------------------ events, failures, logging */

/* Address of the instruction being executed (valid inside CPU hooks: mGBA's PC runs two instructions ahead). */
static uint32_t currentPc(void) {
	if (!R.cpu) {
		return 0;
	}
	return (uint32_t) R.cpu->gprs[ARM_PC] - (R.cpu->executionMode == MODE_THUMB ? 4u : 8u);
}

/* Address of the next instruction to execute (valid between instructions, e.g. at the end of a frame). */
static uint32_t nextPc(void) {
	if (!R.cpu) {
		return 0;
	}
	return (uint32_t) R.cpu->gprs[ARM_PC] - (R.cpu->executionMode == MODE_THUMB ? 2u : 4u);
}

static void addEvent(const char* kind, uint32_t pc, uint32_t value) {
	if (R.eventCount) {
		struct Event* last = &R.events[R.eventCount - 1];
		if (last->pc == pc && last->value == value && !strcmp(last->kind, kind)) {
			++last->count;
			last->lastFrame = R.frame;
			return;
		}
	}
	if (R.failed) {
		/* after the first failure a crashed CPU loops through the same few faults for the rest of the frame:
		 * merge by kind so the record stays readable */
		for (size_t i = R.eventCount; i-- > 0;) {
			struct Event* e = &R.events[i];
			if (e->frame < R.failFrame) {
				break;
			}
			if (!strcmp(e->kind, kind)) {
				++e->count;
				e->lastFrame = R.frame;
				return;
			}
		}
	}
	if (R.eventCount >= MAX_EVENTS) {
		++R.eventsDropped;
		return;
	}
	struct Event* e = &R.events[R.eventCount++];
	e->frame = R.frame;
	e->lastFrame = R.frame;
	e->count = 1;
	snprintf(e->kind, sizeof(e->kind), "%s", kind);
	e->pc = pc;
	e->value = value;
}

static bool writePng(const char* path);

static void fail(const char* kind, uint32_t pc, const char* fmt, ...) {
	if (R.failed) {
		return;
	}
	R.failed = true;
	snprintf(R.failKind, sizeof(R.failKind), "%s", kind);
	va_list args;
	va_start(args, fmt);
	vsnprintf(R.failDetail, sizeof(R.failDetail), fmt, args);
	va_end(args);
	R.failFrame = R.frame;
	R.failPc = pc;
	if (R.failShotPath && R.video) {
		writePng(R.failShotPath);
	}
}

static void logCallback(struct mLogger* logger, int category, enum mLogLevel level, const char* format, va_list args) {
	(void) logger;
	if (!R.logAll && !(level & (mLOG_FATAL | mLOG_ERROR | mLOG_WARN | mLOG_GAME_ERROR))) {
		return;
	}
	++R.logTotal;
	for (int i = 0; i < 7; ++i) {
		if (level & (1 << i)) {
			++R.logByLevel[i];
		}
	}
	char message[160];
	vsnprintf(message, sizeof(message), format, args);
	if (strstr(message, "Jumped to invalid address")) {
		uint32_t addr = 0;
		const char* colon = strrchr(message, ':');
		if (colon) {
			addr = (uint32_t) strtoul(colon + 1, NULL, 16);
		}
		addEvent("invalid-jump", currentPc(), addr);
		fail("crash", currentPc(), "%s", message);
	}
	for (size_t i = 0; i < R.logCount; ++i) {
		struct LogEntry* e = &R.logs[i];
		if (e->categoryId == category && (e->format == format || !strcmp(e->format, format))) {
			++e->count;
			e->lastFrame = R.frame;
			return;
		}
	}
	if (R.logCount < MAX_LOGS) {
		struct LogEntry* e = &R.logs[R.logCount++];
		e->format = format;
		e->ownedFormat = false;
		e->categoryId = category;
		e->firstFrame = e->lastFrame = R.frame;
		e->count = 1;
		e->level = level;
		snprintf(e->category, sizeof(e->category), "%s", mLogCategoryId(category) ? mLogCategoryId(category) : "?");
		snprintf(e->message, sizeof(e->message), "%s", message);
	} else {
		++R.logKindsDropped;
	}
}

static const char* levelName(int level) {
	switch (level) {
	case mLOG_FATAL:
		return "fatal";
	case mLOG_ERROR:
		return "error";
	case mLOG_WARN:
		return "warn";
	case mLOG_INFO:
		return "info";
	case mLOG_DEBUG:
		return "debug";
	case mLOG_STUB:
		return "stub";
	case mLOG_GAME_ERROR:
		return "game-error";
	default:
		return "?";
	}
}

static void noteSwi(int imm) {
	imm &= 0xFF;
	++R.swiCounts[imm];
	switch (imm) {
	case 0x00: /* SoftReset */
		addEvent("soft-reset", currentPc(), 0);
		if (!R.allowReset) {
			fail("reset", currentPc(), "SoftReset (SWI 0x00) called");
		}
		break;
	case 0x01: /* RegisterRamReset: normal during boot, suspicious later */
		if (R.fcAdvances > 60) {
			addEvent("register-ram-reset", currentPc(), (uint32_t) R.cpu->gprs[0]);
			if (!R.allowReset) {
				fail("reset", currentPc(), "RegisterRamReset (SWI 0x01) called after boot");
			}
		}
		break;
	case 0x02: /* Halt */
	case 0x04: /* IntrWait */
	case 0x05: /* VBlankIntrWait */
		++R.waitSwisThisFrame;
		++R.waitSwisTotal;
		break;
	case 0x03: /* Stop */
		addEvent("stop", currentPc(), 0);
		break;
	default:
		break;
	}
}

static void swi16Hook(struct ARMCore* cpu, int imm) {
	noteSwi(imm);
	R.origSwi16(cpu, imm);
}

static void swi32Hook(struct ARMCore* cpu, int imm) {
	noteSwi(imm >> 16);
	R.origSwi32(cpu, imm);
}

static void illegalHook(struct ARMCore* cpu, uint32_t opcode) {
	/* mGBA ignores the Wii U VC opcodes (0xE800 range in Thumb); so do we */
	if (!(cpu->executionMode == MODE_THUMB && (opcode & 0xFFC0) == 0xE800)) {
		addEvent("illegal-opcode", currentPc(), opcode);
		fail("crash", currentPc(), "illegal %s opcode 0x%08X", cpu->executionMode == MODE_THUMB ? "Thumb" : "ARM",
		     opcode);
	}
	R.origIllegal(cpu, opcode);
}

static void stubHook(struct ARMCore* cpu, uint32_t opcode) {
	addEvent("stub-opcode", currentPc(), opcode);
	R.origStub(cpu, opcode);
}

static void coreCrashedCallback(void* context) {
	(void) context;
	/* the address arrives in the following "Jumped to invalid address" log line */
	addEvent("core-crashed", currentPc(), 0);
	fail("crash", currentPc(), "jump to an unmapped address");
}

static void shutdownCallback(void* context) {
	(void) context;
	addEvent("shutdown", currentPc(), 0);
	fail("crash", currentPc(), "CPU Stop with no wake-up interrupt enabled (shutdown)");
}

static void sleepCallback(void* context) {
	(void) context;
	addEvent("sleep", currentPc(), 0);
}

static void keysReadCallback(void* context) {
	(void) context;
	++R.keyReadsThisFrame;
}

/* ------------------------------------------------------------------ PNG (stored deflate, no zlib dependency) */

static bool writePng(const char* path) {
	const unsigned w = R.width, h = R.height;
	const size_t rowLen = 1 + (size_t) w * 3;
	const size_t rawLen = rowLen * h;
	uint8_t* raw = malloc(rawLen);
	if (!raw) {
		return false;
	}
	for (unsigned y = 0; y < h; ++y) {
		uint8_t* row = raw + y * rowLen;
		row[0] = 0;
		const color_t* src = R.video + (size_t) y * 256;
		for (unsigned x = 0; x < w; ++x) {
			uint32_t c = (uint32_t) src[x];
			uint8_t r = (uint8_t) (c & 0xFF), g = (uint8_t) ((c >> 8) & 0xFF), bl = (uint8_t) ((c >> 16) & 0xFF);
			/* the renderer stores 5-bit channels << 3; replicate the top bits so white is 0xFF */
			row[1 + x * 3] = (uint8_t) (r | (r >> 5));
			row[2 + x * 3] = (uint8_t) (g | (g >> 5));
			row[3 + x * 3] = (uint8_t) (bl | (bl >> 5));
		}
	}
	size_t blocks = (rawLen + 65534) / 65535;
	size_t zlen = 2 + rawLen + blocks * 5 + 4;
	size_t total = 8 + (12 + 13) + (12 + zlen) + 12;
	uint8_t* png = malloc(total);
	if (!png) {
		free(raw);
		return false;
	}
	size_t o = 0;
	static const uint8_t sig[8] = { 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A };
	memcpy(png, sig, 8);
	o = 8;
#define PUT32(v) do { uint32_t _v = (v); png[o++] = (uint8_t) (_v >> 24); png[o++] = (uint8_t) (_v >> 16); \
		png[o++] = (uint8_t) (_v >> 8); png[o++] = (uint8_t) _v; } while (0)
	/* IHDR */
	PUT32(13);
	size_t chunk = o;
	memcpy(png + o, "IHDR", 4);
	o += 4;
	PUT32(w);
	PUT32(h);
	png[o++] = 8; /* bit depth */
	png[o++] = 2; /* RGB */
	png[o++] = 0;
	png[o++] = 0;
	png[o++] = 0;
	PUT32(crcUpdate(0, png + chunk, o - chunk));
	/* IDAT */
	PUT32((uint32_t) zlen);
	chunk = o;
	memcpy(png + o, "IDAT", 4);
	o += 4;
	png[o++] = 0x78;
	png[o++] = 0x01;
	uint32_t a = 1, bsum = 0;
	for (size_t off = 0; off < rawLen; off += 65535) {
		size_t n = rawLen - off < 65535 ? rawLen - off : 65535;
		png[o++] = (uint8_t) (off + n >= rawLen ? 1 : 0);
		png[o++] = (uint8_t) (n & 0xFF);
		png[o++] = (uint8_t) (n >> 8);
		png[o++] = (uint8_t) (~n & 0xFF);
		png[o++] = (uint8_t) ((~n >> 8) & 0xFF);
		memcpy(png + o, raw + off, n);
		for (size_t i = 0; i < n; ++i) {
			a = (a + raw[off + i]) % 65521;
			bsum = (bsum + a) % 65521;
		}
		o += n;
	}
	PUT32((bsum << 16) | a);
	PUT32(crcUpdate(0, png + chunk, o - chunk));
	/* IEND */
	PUT32(0);
	chunk = o;
	memcpy(png + o, "IEND", 4);
	o += 4;
	PUT32(crcUpdate(0, png + chunk, o - chunk));
#undef PUT32
	bool ok = writeWholeFile(path, png, o);
	free(png);
	free(raw);
	if (ok) {
		++R.shotsWritten;
	}
	return ok;
}

/* ------------------------------------------------------------------ per-frame watchdog */

static bool pcAllowed(uint32_t pc) {
	if (pc < 0x00004000u) {
		return true; /* BIOS (HLE) */
	}
	if ((pc >> 24) == 0x03) {
		return true; /* IWRAM and mirrors */
	}
	if ((pc >> 24) == 0x02) {
		return R.allowEwramExec;
	}
	if ((pc >> 24) >= 0x08 && (pc >> 24) <= 0x0D) {
		return (pc & 0x01FFFFFFu) < R.romSize;
	}
	return false;
}

static void countSlots(void) {
	uint32_t room = 0, particles = 0;
	for (uint32_t i = 0; i < AOS_ROOM_SLOT_COUNT; ++i) {
		if (rd32(AOS_ROOM_SLOTS + i * AOS_ENTITY_STRIDE)) {
			++room;
		}
	}
	for (uint32_t i = 0; i < AOS_PARTICLE_SLOT_COUNT; ++i) {
		if (rd32(AOS_PARTICLE_SLOTS + i * AOS_ENTITY_STRIDE)) {
			++particles;
		}
	}
	R.roomSlotsNow = room;
	R.particleSlotsNow = particles;
	if (room > R.roomSlotsMax) {
		R.roomSlotsMax = room;
	}
	if (particles > R.particleSlotsMax) {
		R.particleSlotsMax = particles;
	}
}

static void checkCanaries(void) {
	for (size_t i = 0; i < R.canaryCount; ++i) {
		struct Canary* c = &R.canaries[i];
		uint32_t changed = 0;
		for (uint32_t k = 0; k < c->len; ++k) {
			uint8_t got = (uint8_t) rd8(c->addr + k);
			if (got != c->expect[k]) {
				if (!changed && !c->violated) {
					c->violated = true;
					c->frame = R.frame;
					c->offset = k;
					c->got = got;
					c->want = c->expect[k];
					addEvent("canary", nextPc(), c->addr + k);
					if (c->failOnChange) {
						fail("canary", nextPc(), "canary '%s' byte 0x%08X changed from 0x%02X to 0x%02X", c->name,
						     c->addr + k, c->expect[k], got);
					}
				}
				++changed;
			}
		}
		if (changed > c->changedBytes) {
			c->changedBytes = changed;
		}
	}
}

static void updateWatches(void) {
	for (size_t i = 0; i < R.watchCount; ++i) {
		struct Watch* w = &R.watches[i];
		uint32_t v = rdSized(w->addr, w->size);
		if (!w->init) {
			w->init = true;
			w->value = w->min = w->max = v;
			continue;
		}
		if (v != w->value) {
			if (w->changes < MAX_WATCH_CHANGES) {
				w->logFrame[w->changes] = R.frame;
				w->logValue[w->changes] = v;
			}
			if (!w->changes) {
				w->firstChangeFrame = R.frame;
			}
			++w->changes;
			w->lastChangeFrame = R.frame;
			w->value = v;
		}
		if (v < w->min) {
			w->min = v;
		}
		if (v > w->max) {
			w->max = v;
		}
	}
}

static bool evalCond(uint32_t v, const char* op, uint32_t ref);

static void traceAfterFrame(void) {
	for (size_t i = 0; i < R.traceCount; ++i) {
		struct Trace* t = &R.traces[i];
		if (t->isCount) {
			++t->framesChecked;
			if (evalCond(rdSized(t->addr, t->size), t->op, t->value)) {
				if (!t->hits) {
					t->firstHit = R.frame;
				}
				++t->hits;
				t->lastHit = R.frame;
			}
			continue;
		}
		if (--t->countdown) {
			continue;
		}
		t->countdown = t->every;
		if (!R.traceFile) {
			continue;
		}
		/* record: u32 frame, u16 trace id, u16 0, u32 length, bytes (little-endian) */
		uint8_t head[12];
		uint32_t f = R.frame;
		head[0] = (uint8_t) f;
		head[1] = (uint8_t) (f >> 8);
		head[2] = (uint8_t) (f >> 16);
		head[3] = (uint8_t) (f >> 24);
		head[4] = (uint8_t) i;
		head[5] = (uint8_t) (i >> 8);
		head[6] = 0;
		head[7] = 0;
		head[8] = (uint8_t) t->len;
		head[9] = (uint8_t) (t->len >> 8);
		head[10] = (uint8_t) (t->len >> 16);
		head[11] = (uint8_t) (t->len >> 24);
		uint8_t* tmp = scratchBytes(t->len ? t->len : 1);
		readRange(t->addr, t->len, tmp);
		fwrite(head, 1, sizeof(head), R.traceFile);
		fwrite(tmp, 1, t->len, R.traceFile);
		R.traceBytes += sizeof(head) + t->len;
		++t->records;
	}
}

static void resetWatchdogBaseline(void) {
	R.lastPc = 0;
	R.pcSameFrames = 0;
	R.lastWaitFrame = R.frame;
	R.lastFcChangeFrame = R.frame;
	if (R.aos) {
		R.lastFc = rd32(AOS_FRAME_COUNTER);
	}
}

static void afterFrame(void) {
	uint32_t pc = nextPc();
	if (pc == R.lastPc) {
		++R.pcSameFrames;
	} else {
		R.pcSameFrames = 0;
		R.lastPc = pc;
	}
	if (!pcAllowed(pc)) {
		addEvent("pc-out-of-range", pc, 0);
		fail("crash", pc, "PC 0x%08X is outside BIOS/IWRAM/ROM at the end of frame %u", pc, R.frame);
	}
	/* A healthy frame ends inside the BIOS (VBlankIntrWait halt) or, when lagging, at a different game PC each
	 * frame. The same non-BIOS PC at the end of many consecutive frames means a CPU stuck in a tight loop. */
	if (R.stuckPcFrames && pc >= 0x00004000u && R.pcSameFrames >= R.stuckPcFrames) {
		addEvent("stuck-pc", pc, R.pcSameFrames);
		fail("hang", pc, "CPU stuck at PC 0x%08X for %u frames", pc, R.pcSameFrames);
	}
	R.waitSwisLastFrame = R.waitSwisThisFrame;
	R.keyReadsLastFrame = R.keyReadsThisFrame;
	if (R.waitSwisThisFrame) {
		R.lastWaitFrame = R.frame;
		R.waitSeen = true;
	} else if (R.waitSeen && R.hangFrames && R.frame - R.lastWaitFrame >= R.hangFrames) {
		addEvent("no-vblank-wait", pc, R.frame - R.lastWaitFrame);
		fail("hang", pc, "no VBlankIntrWait/IntrWait/Halt for %u frames (CPU stuck near PC 0x%08X)",
		     R.frame - R.lastWaitFrame, pc);
	}
	if (R.aos) {
		uint32_t fc = rd32(AOS_FRAME_COUNTER);
		if (fc != R.lastFc) {
			if (R.fcAdvances > 60 && fc < R.lastFc && R.lastFc - fc < 0x40000000u) {
				addEvent("frame-counter-reset", pc, fc);
				if (!R.allowReset) {
					fail("reset", pc, "game frame counter went back from %u to %u (game reset)", R.lastFc, fc);
				}
			}
			R.lastFc = fc;
			R.lastFcChangeFrame = R.frame;
			++R.fcAdvances;
		} else {
			uint32_t stall = R.frame - R.lastFcChangeFrame;
			if (stall > R.maxFcStall) {
				R.maxFcStall = stall;
			}
			if (R.hangFrames && R.fcAdvances > 0 && stall >= R.hangFrames) {
				addEvent("frame-counter-stall", pc, stall);
				fail("hang", pc, "game frame counter 0x02000000 unchanged for %u frames (PC 0x%08X)", stall, pc);
			}
		}
		countSlots();
	}
	checkCanaries();
	updateWatches();
	if (R.traceCount) {
		traceAfterFrame();
	}
	for (size_t i = 0; i < R.shotCount; ++i) {
		struct Shot* s = &R.shots[i];
		if (!s->done && s->frame <= R.frame) {
			s->done = true;
			s->ok = writePng(s->path);
		}
	}
}

static bool halted(void) {
	return R.failed && R.stopOnFail;
}

static bool shotDue(uint32_t frameAfter) {
	for (size_t i = 0; i < R.shotCount; ++i) {
		if (!R.shots[i].done && R.shots[i].frame <= frameAfter) {
			return true;
		}
	}
	return false;
}

/* Whether the next frame is drawn. always: every frame (mGBA's default, the 1.0.0 behaviour). lazy: the frames a
 * screenshot can see - the last frame of a command (wantRender), every frame of until / mailbox WAIT, a shotat frame,
 * every frame while fail-shot is set. off: only shotat frames and, with fail-shot, every frame. */
static bool renderNext(bool wantRender) {
	switch (R.renderMode) {
	case RENDER_ALWAYS:
		return true;
	case RENDER_LAZY:
		return wantRender || R.failShotPath || shotDue(R.frame + 1);
	default:
		return R.failShotPath || shotDue(R.frame + 1);
	}
}

/* Runs one frame unless a failure already stopped the run (stop-on-fail). Returns whether a frame ran. */
static bool runOneFrame(bool wantRender) {
	if (halted()) {
		return false;
	}
	while (R.tlNext < R.tlCount && R.timeline[R.tlNext].frame <= R.frame) {
		R.keys = R.timeline[R.tlNext].keys;
		++R.tlNext;
	}
	R.core->setKeys(R.core, R.keys);
	R.waitSwisThisFrame = 0;
	R.keyReadsThisFrame = 0;
	bool render = renderNext(wantRender);
	if (R.renderMode != RENDER_ALWAYS) {
		/* mGBA (src/gba/video.c) draws the scanlines and calls finishFrame while frameskipCounter <= 0 and decrements
		 * it at the start of VBlank, where runFrame returns; frameskip 0 makes it 0 again after a drawn frame. Memory,
		 * IO, DMA, IRQs and timing do not depend on it. In always mode the fields are never touched. */
		R.gba->video.frameskip = 0;
		R.gba->video.frameskipCounter = render ? 0 : 1;
	}
	R.core->runFrame(R.core);
	++R.frame;
	R.lastRendered = render;
	if (render) {
		++R.framesRendered;
	} else {
		++R.framesSkipped;
	}
	afterFrame();
	return true;
}

/* n frames; with renderLast the last one counts as the command's visible frame (drawn in lazy mode) */
static uint32_t runFrames(uint32_t n, bool renderLast) {
	uint32_t ran = 0;
	while (ran < n && runOneFrame(renderLast && ran + 1 == n)) {
		++ran;
	}
	return ran;
}

static void addTimeline(uint32_t frame, uint32_t keys) {
	if (R.tlCount == R.tlCap) {
		size_t cap = R.tlCap ? R.tlCap * 2 : 64;
		struct TimelineEntry* t = realloc(R.timeline, cap * sizeof(*t));
		if (!t) {
			fprintf(stderr, "aos-runner: out of memory\n");
			exit(1);
		}
		R.timeline = t;
		R.tlCap = cap;
	}
	/* keep sorted by frame (stable); entries in the past apply on the next frame */
	size_t pos = R.tlCount;
	while (pos > R.tlNext && R.timeline[pos - 1].frame > frame) {
		--pos;
	}
	memmove(&R.timeline[pos + 1], &R.timeline[pos], (R.tlCount - pos) * sizeof(*R.timeline));
	R.timeline[pos].frame = frame;
	R.timeline[pos].keys = keys;
	++R.tlCount;
}

/* ------------------------------------------------------------------ JSON views */

static void bfail(struct Buf* b) {
	if (!R.failed) {
		bprintf(b, "null");
		return;
	}
	bprintf(b, "{\"kind\":");
	bstr(b, R.failKind);
	bprintf(b, ",\"detail\":");
	bstr(b, R.failDetail);
	bprintf(b, ",\"frame\":%u,\"pc\":", R.failFrame);
	bhex(b, R.failPc, 8);
	bprintf(b, "}");
}

static void bstatus(struct Buf* b) {
	bprintf(b, "{\"frame\":%u,\"keys\":", R.frame);
	bkeys(b, R.keys);
	bprintf(b, ",\"pc\":");
	bhex(b, nextPc(), 8);
	bprintf(b, ",\"thumb\":%s", R.cpu->executionMode == MODE_THUMB ? "true" : "false");
	bprintf(b, ",\"pcSameFrames\":%u,\"waitSwisLastFrame\":%u,\"keyReadsLastFrame\":%u", R.pcSameFrames,
	        R.waitSwisLastFrame, R.keyReadsLastFrame);
	bprintf(b, ",\"ie\":");
	bhex(b, R.core->busRead16(R.core, 0x04000200u), 4);
	bprintf(b, ",\"ime\":%u", R.core->busRead16(R.core, 0x04000208u) & 1);
	if (R.aos) {
		uint32_t p = AOS_PLAYER;
		uint32_t flags = rd32(p + 0x10);
		int32_t sx = (int32_t) rd32(AOS_SCROLL_X);
		int32_t sy = (int32_t) rd32(AOS_SCROLL_Y);
		int16_t px = (int16_t) rd16(p + 0x42);
		int16_t py = (int16_t) rd16(p + 0x46);
		bprintf(b, ",\"aos\":{\"fc\":%u,\"gameState\":%u,\"menuState\":%u,\"menuSub\":%u,\"inputLock\":%u", rd32(AOS_FRAME_COUNTER),
		        rd8(AOS_GAME_STATE), rd8(AOS_MENU_STATE), rd8(AOS_MENU_SUB), rd8(AOS_INPUT_LOCK));
		bprintf(b, ",\"skipEvents\":%u,\"paused\":%u,\"keysHeld\":", rd8(AOS_SKIP_EVENTS), rd32(AOS_PAUSE_FLAGS) & 1);
		bhex(b, rd16(AOS_KEYS_HELD), 4);
		bprintf(b, ",\"room\":");
		bhex(b, rd32(AOS_ROOM_PTR), 8);
		bprintf(b, ",\"area\":%u,\"roomIdx\":%u,\"entityList\":", rd8(AOS_AREA), rd8(AOS_ROOM_IDX));
		bhex(b, rd32(AOS_ENTITY_LIST), 8);
		bprintf(b, ",\"gameMode\":");
		bhex(b, rd8(AOS_GAME_MODE), 2);
		bprintf(b, ",\"gameTime\":%u,\"hp\":%u,\"maxHp\":%u,\"mp\":%u,\"maxMp\":%u,\"level\":%u,\"weapon\":%u,\"julius\":%u",
		        rd32(AOS_GAME_TIME), rd16(AOS_HP), rd16(AOS_MAX_HP), rd16(AOS_MP), rd16(AOS_MAX_MP), rd8(AOS_LEVEL),
		        rd8(AOS_WEAPON), rd8(AOS_JULIUS));
		bprintf(b, ",\"globalFlags\":");
		bhex(b, rd32(AOS_GLOBAL_FLAGS), 8);
		bprintf(b, ",\"bossFight\":%s,\"bossFlags\":", (rd32(AOS_GLOBAL_FLAGS) & 2) ? "true" : "false");
		bhex(b, rd16(AOS_BOSS_FLAGS), 4);
		bprintf(b, ",\"langWord\":%u", rd32(AOS_LANG_WORD));
		bprintf(b, ",\"player\":{\"update\":");
		bhex(b, rd32(p), 8);
		bprintf(b, ",\"state\":%u,\"substate\":%u,\"flags\":", rd8(p + 0x0A), rd8(p + 0x0B));
		bhex(b, flags, 8);
		bprintf(b, ",\"grounded\":%s,\"x\":%d,\"y\":%d,\"scrollX\":%d,\"scrollY\":%d,\"roomX\":%d,\"roomY\":%d,"
		           "\"vx\":%d,\"vy\":%d,\"invuln\":%u}",
		        (flags & 0xF) == 0 ? "true" : "false", px, py, sx >> 16, sy >> 16, px + (sx >> 16), py + (sy >> 16),
		        (int32_t) rd32(p + 0x48), (int32_t) rd32(p + 0x4C), rd8(p + 0x1E));
		bprintf(b, ",\"slots\":{\"room\":%u,\"roomMax\":%u,\"particles\":%u,\"particlesMax\":%u}", R.roomSlotsNow,
		        R.roomSlotsMax, R.particleSlotsNow, R.particleSlotsMax);
		char magic[5];
		for (int i = 0; i < 4; ++i) {
			uint8_t c = (uint8_t) rd8(DS_RAM + (uint32_t) i);
			magic[i] = (c >= 0x20 && c < 0x7F) ? (char) c : '.';
		}
		magic[4] = 0;
		bprintf(b, ",\"ds\":{\"magic\":");
		bstr(b, magic);
		bprintf(b, ",\"word0\":");
		bhex(b, rd32(DS_RAM), 8);
		bprintf(b, ",\"mailbox\":{\"cmd\":%u,\"arg0\":%u,\"arg1\":%u,\"arg2\":", rd8(DS_MAILBOX), rd8(DS_MAILBOX + 1),
		        rd16(DS_MAILBOX + 2));
		bhex(b, rd32(DS_MAILBOX + 4), 8);
		bprintf(b, "}}}");
	}
	bprintf(b, "}");
}

static void breport(struct Buf* b) {
	double secs = (double) (clock() - R.startClock) / CLOCKS_PER_SEC;
	char title[17] = "", code[17] = "";
	R.core->getGameTitle(R.core, title);
	R.core->getGameCode(R.core, code);
	bprintf(b, "{\"type\":\"report\",\"runner\":\"aos-runner\",\"runnerVersion\":\"%s\",\"mgba\":", RUNNER_VERSION);
	bstr(b, projectVersion);
	bprintf(b, ",\"result\":");
	bstr(b, R.failed ? R.failKind : "ok");
	bprintf(b, ",\"fail\":");
	bfail(b);
	bprintf(b, ",\"rom\":{\"path\":");
	bstr(b, R.romPath);
	bprintf(b, ",\"size\":%u,\"crc32\":", (unsigned) R.romSize);
	bhex(b, R.romCrc, 8);
	bprintf(b, ",\"title\":");
	bstr(b, title);
	bprintf(b, ",\"code\":");
	bstr(b, code);
	bprintf(b, "},\"frames\":%u,\"seconds\":%.3f,\"fps\":%.1f", R.frame, secs, secs > 0 ? R.frame / secs : 0.0);
	bprintf(b, ",\"watchdog\":{\"hangFrames\":%u,\"stuckPcFrames\":%u,\"stopOnFail\":%s,\"allowReset\":%s,\"waitSwisTotal\":%u,\"waitSeen\":%s,"
	           "\"frameCounterAdvances\":%u,\"maxFrameCounterStall\":%u,\"swi\":{",
	        R.hangFrames, R.stuckPcFrames, R.stopOnFail ? "true" : "false", R.allowReset ? "true" : "false", R.waitSwisTotal,
	        R.waitSeen ? "true" : "false", R.fcAdvances, R.maxFcStall);
	bool first = true;
	for (int i = 0; i < 256; ++i) {
		if (R.swiCounts[i]) {
			bprintf(b, "%s\"0x%02X\":%u", first ? "" : ",", i, R.swiCounts[i]);
			first = false;
		}
	}
	bprintf(b, "}},\"slots\":{\"roomMax\":%u,\"roomLimit\":%u,\"particlesMax\":%u,\"particleLimit\":%u}", R.roomSlotsMax,
	        AOS_ROOM_SLOT_COUNT, R.particleSlotsMax, AOS_PARTICLE_SLOT_COUNT);
	bprintf(b, ",\"events\":[");
	for (size_t i = 0; i < R.eventCount; ++i) {
		const struct Event* e = &R.events[i];
		bprintf(b, "%s{\"frame\":%u,\"kind\":", i ? "," : "", e->frame);
		bstr(b, e->kind);
		bprintf(b, ",\"pc\":");
		bhex(b, e->pc, 8);
		bprintf(b, ",\"value\":");
		bhex(b, e->value, 8);
		bprintf(b, ",\"count\":%u,\"lastFrame\":%u}", e->count, e->lastFrame);
	}
	bprintf(b, "],\"eventsDropped\":%u,\"logs\":{\"total\":%u,\"byLevel\":{", R.eventsDropped, R.logTotal);
	first = true;
	for (int i = 0; i < 7; ++i) {
		if (R.logByLevel[i]) {
			bprintf(b, "%s\"%s\":%u", first ? "" : ",", levelName(1 << i), R.logByLevel[i]);
			first = false;
		}
	}
	bprintf(b, "},\"kinds\":[");
	for (size_t i = 0; i < R.logCount; ++i) {
		const struct LogEntry* e = &R.logs[i];
		bprintf(b, "%s{\"level\":\"%s\",\"category\":", i ? "," : "", levelName(e->level));
		bstr(b, e->category);
		bprintf(b, ",\"format\":");
		bstr(b, e->format);
		bprintf(b, ",\"example\":");
		bstr(b, e->message);
		bprintf(b, ",\"count\":%u,\"firstFrame\":%u,\"lastFrame\":%u}", e->count, e->firstFrame, e->lastFrame);
	}
	bprintf(b, "],\"kindsDropped\":%u},\"canaries\":[", R.logKindsDropped);
	for (size_t i = 0; i < R.canaryCount; ++i) {
		const struct Canary* c = &R.canaries[i];
		bprintf(b, "%s{\"name\":", i ? "," : "");
		bstr(b, c->name);
		bprintf(b, ",\"addr\":");
		bhex(b, c->addr, 8);
		bprintf(b, ",\"len\":%u,\"intact\":%s", c->len, c->violated ? "false" : "true");
		if (c->violated) {
			bprintf(b, ",\"firstChange\":{\"frame\":%u,\"addr\":", c->frame);
			bhex(b, c->addr + c->offset, 8);
			bprintf(b, ",\"was\":%u,\"now\":%u},\"maxChangedBytes\":%u", c->want, c->got, c->changedBytes);
		}
		bprintf(b, "}");
	}
	bprintf(b, "],\"watches\":[");
	for (size_t i = 0; i < R.watchCount; ++i) {
		const struct Watch* w = &R.watches[i];
		bprintf(b, "%s{\"name\":", i ? "," : "");
		bstr(b, w->name);
		bprintf(b, ",\"addr\":");
		bhex(b, w->addr, 8);
		bprintf(b, ",\"size\":%d,\"value\":%u,\"min\":%u,\"max\":%u,\"changes\":%u,\"firstChangeFrame\":%u,"
		           "\"lastChangeFrame\":%u,\"log\":[",
		        w->size, w->value, w->min, w->max, w->changes, w->firstChangeFrame, w->lastChangeFrame);
		uint32_t n = w->changes < MAX_WATCH_CHANGES ? w->changes : MAX_WATCH_CHANGES;
		for (uint32_t k = 0; k < n; ++k) {
			bprintf(b, "%s[%u,%u]", k ? "," : "", w->logFrame[k], w->logValue[k]);
		}
		bprintf(b, "]}");
	}
	bprintf(b, "],\"screenshots\":[");
	for (size_t i = 0; i < R.shotCount; ++i) {
		bprintf(b, "%s{\"frame\":%u,\"path\":", i ? "," : "", R.shots[i].frame);
		bstr(b, R.shots[i].path);
		bprintf(b, ",\"written\":%s}", R.shots[i].ok ? "true" : "false");
	}
	bprintf(b, "]");
	if (R.renderMode != RENDER_ALWAYS || R.framesSkipped) {
		/* absent in always mode without skipped frames: the 1.0.0 report layout */
		bprintf(b, ",\"render\":{\"mode\":\"%s\",\"framesRendered\":%u,\"framesSkipped\":%u,\"lastRendered\":%s}",
		        RENDER_NAMES[R.renderMode], R.framesRendered, R.framesSkipped, R.lastRendered ? "true" : "false");
	}
	bprintf(b, ",\"status\":");
	bstatus(b);
	bprintf(b, "}");
}

/* ------------------------------------------------------------------ commands */

#define MAX_ARGS 256

struct Reply {
	struct Buf b;
	bool ok;
	bool withStatus;
};

static void replyBegin(struct Reply* r, const char* cmd) {
	r->b.n = 0;
	bufGrow(&r->b, 0);
	r->b.p[0] = 0;
	bprintf(&r->b, "{\"type\":\"reply\",\"id\":%u,\"cmd\":", R.commandId);
	bstr(&r->b, cmd);
	r->ok = true;
	r->withStatus = false;
}

static void replyError(struct Reply* r, const char* fmt, ...) {
	char msg[300];
	va_list args;
	va_start(args, fmt);
	vsnprintf(msg, sizeof(msg), fmt, args);
	va_end(args);
	bprintf(&r->b, ",\"error\":");
	bstr(&r->b, msg);
	r->ok = false;
}

static bool evalCond(uint32_t v, const char* op, uint32_t ref) {
	if (!strcmp(op, "==")) {
		return v == ref;
	}
	if (!strcmp(op, "!=")) {
		return v != ref;
	}
	if (!strcmp(op, "<")) {
		return v < ref;
	}
	if (!strcmp(op, "<=")) {
		return v <= ref;
	}
	if (!strcmp(op, ">")) {
		return v > ref;
	}
	if (!strcmp(op, ">=")) {
		return v >= ref;
	}
	if (!strcmp(op, "&")) {
		return (v & ref) != 0;
	}
	if (!strcmp(op, "!&")) {
		return (v & ref) == 0;
	}
	return false;
}

static bool validOp(const char* op) {
	static const char* const ops[] = { "==", "!=", "<", "<=", ">", ">=", "&", "!&" };
	for (size_t i = 0; i < sizeof(ops) / sizeof(*ops); ++i) {
		if (!strcmp(op, ops[i])) {
			return true;
		}
	}
	return false;
}

static int hexNibble(char c) {
	if (c >= '0' && c <= '9') {
		return c - '0';
	}
	c = (char) tolower((unsigned char) c);
	if (c >= 'a' && c <= 'f') {
		return c - 'a' + 10;
	}
	return -1;
}

static uint8_t* parseHex(const char* s, uint32_t* lenOut) {
	size_t n = strlen(s);
	if (n == 0 || n % 2) {
		return NULL;
	}
	uint8_t* out = malloc(n / 2);
	if (!out) {
		return NULL;
	}
	for (size_t i = 0; i < n / 2; ++i) {
		int hi = hexNibble(s[2 * i]), lo = hexNibble(s[2 * i + 1]);
		if (hi < 0 || lo < 0) {
			free(out);
			return NULL;
		}
		out[i] = (uint8_t) (hi << 4 | lo);
	}
	*lenOut = (uint32_t) (n / 2);
	return out;
}

/* ------------------------------------------------------------------ traces */

static void closeTraceFile(void) {
	if (R.traceFile) {
		fclose(R.traceFile);
		R.traceFile = NULL;
	}
}

static void btraces(struct Buf* b) {
	bprintf(b, ",\"file\":");
	if (R.tracePath) {
		bstr(b, R.tracePath);
	} else {
		bprintf(b, "null");
	}
	bprintf(b, ",\"bytes\":%llu,\"traces\":[", (unsigned long long) R.traceBytes);
	for (size_t i = 0; i < R.traceCount; ++i) {
		const struct Trace* t = &R.traces[i];
		bprintf(b, "%s{\"id\":%u,\"name\":", i ? "," : "", (unsigned) i);
		bstr(b, t->name);
		bprintf(b, ",\"addr\":");
		bhex(b, t->addr, 8);
		if (t->isCount) {
			bprintf(b, ",\"kind\":\"count\",\"size\":%d,\"op\":", t->size);
			bstr(b, t->op);
			bprintf(b, ",\"value\":%u,\"frames\":%u,\"hits\":%u,\"firstHit\":%u,\"lastHit\":%u}", t->value, t->framesChecked,
			        t->hits, t->firstHit, t->lastHit);
		} else {
			bprintf(b, ",\"kind\":\"sample\",\"len\":%u,\"every\":%u,\"records\":%u}", t->len, t->every, t->records);
		}
	}
	bprintf(b, "]");
}

/* trace file <path> | add <name> <addr> <len> [every <K>] | count <name> <addr> <8|16|32> <op> <value> | flush |
 * report | clear. Returns false after replyError. */
static bool doTrace(int argc, char** argv, struct Reply* r) {
	const char* sub = argc > 1 ? argv[1] : "";
	uint32_t a = 0, b = 0, c = 0;
	if (!strcmp(sub, "file")) {
		if (argc < 3) {
			replyError(r, "usage: trace file <path>");
			return false;
		}
		closeTraceFile();
		R.traceFile = openFile(argv[2], "wb");
		if (!R.traceFile) {
			replyError(r, "cannot write %s", argv[2]);
			return false;
		}
		setvbuf(R.traceFile, NULL, _IOFBF, 1 << 16);
		free(R.tracePath);
		R.tracePath = _strdup(argv[2]);
		R.traceBytes = 0;
	} else if (!strcmp(sub, "add")) {
		if (argc < 5 || !parseU32(argv[3], &a) || !parseU32(argv[4], &b) || !b || b > MAX_REGION ||
		    (argc > 5 && (argc != 7 || strcmp(argv[5], "every") || !parseU32(argv[6], &c) || !c))) {
			replyError(r, "usage: trace add <name> <addr> <len<=0x40000> [every <K>]");
			return false;
		}
		if (R.traceCount >= MAX_TRACES) {
			replyError(r, "too many traces");
			return false;
		}
		struct Trace* t = &R.traces[R.traceCount++];
		memset(t, 0, sizeof(*t));
		snprintf(t->name, sizeof(t->name), "%s", argv[2]);
		t->addr = a;
		t->len = b;
		t->every = argc > 5 ? c : 1;
		t->countdown = t->every;
		bprintf(&r->b, ",\"id\":%u", (unsigned) (R.traceCount - 1));
	} else if (!strcmp(sub, "count")) {
		int size = argc > 4 ? parseSize(argv[4]) : 0;
		if (argc < 7 || !parseU32(argv[3], &a) || !size || !validOp(argv[5]) || !parseU32(argv[6], &c)) {
			replyError(r, "usage: trace count <name> <addr> <8|16|32> <==|!=|<|<=|>|>=|&|!&> <value>");
			return false;
		}
		if (R.traceCount >= MAX_TRACES) {
			replyError(r, "too many traces");
			return false;
		}
		struct Trace* t = &R.traces[R.traceCount++];
		memset(t, 0, sizeof(*t));
		snprintf(t->name, sizeof(t->name), "%s", argv[2]);
		t->isCount = true;
		t->addr = a;
		t->size = size;
		snprintf(t->op, sizeof(t->op), "%s", argv[5]);
		t->value = c;
		bprintf(&r->b, ",\"id\":%u", (unsigned) (R.traceCount - 1));
	} else if (!strcmp(sub, "flush") || !strcmp(sub, "report")) {
		if (R.traceFile) {
			fflush(R.traceFile);
		}
		btraces(&r->b);
	} else if (!strcmp(sub, "clear")) {
		closeTraceFile();
		free(R.tracePath);
		R.tracePath = NULL;
		R.traceCount = 0;
		R.traceBytes = 0;
	} else {
		replyError(r, "usage: trace file|add|count|flush|report|clear ...");
		return false;
	}
	return true;
}

/* ------------------------------------------------------------------ runnerstate save / load */

#define RS_MAGIC 0x52534F41u /* "AOSR" */
#define RS_VERSION 1u

static void put32(struct Buf* b, uint32_t v) {
	bufGrow(b, 4);
	b->p[b->n++] = (char) (v & 0xFF);
	b->p[b->n++] = (char) ((v >> 8) & 0xFF);
	b->p[b->n++] = (char) ((v >> 16) & 0xFF);
	b->p[b->n++] = (char) ((v >> 24) & 0xFF);
}

static void putBytes(struct Buf* b, const void* p, size_t n) {
	bufGrow(b, n);
	memcpy(b->p + b->n, p, n);
	b->n += n;
}

struct Cursor {
	const uint8_t* p;
	size_t n;
	size_t o;
	bool bad;
};

static uint32_t get32(struct Cursor* c) {
	if (c->o + 4 > c->n) {
		c->bad = true;
		return 0;
	}
	const uint8_t* q = c->p + c->o;
	c->o += 4;
	return (uint32_t) q[0] | ((uint32_t) q[1] << 8) | ((uint32_t) q[2] << 16) | ((uint32_t) q[3] << 24);
}

static void getBytes(struct Cursor* c, void* out, size_t n) {
	if (c->o + n > c->n) {
		c->bad = true;
		memset(out, 0, n);
		return;
	}
	memcpy(out, c->p + c->o, n);
	c->o += n;
}

static const char* saveRunnerState(const char* path) {
	if (R.failed) {
		return "a failure is recorded; only a clean run can be branched";
	}
	struct Buf b = { 0 };
	put32(&b, RS_MAGIC);
	put32(&b, RS_VERSION);
	const uint32_t scalars[] = {
		R.frame, R.keys, R.lastPc, R.pcSameFrames, R.waitSwisLastFrame, R.waitSwisTotal, R.lastWaitFrame, R.waitSeen,
		R.keyReadsLastFrame, R.lastFc, R.lastFcChangeFrame, R.fcAdvances, R.maxFcStall, R.roomSlotsNow, R.roomSlotsMax,
		R.particleSlotsNow, R.particleSlotsMax, R.eventsDropped, R.logKindsDropped, R.logTotal,
	};
	put32(&b, (uint32_t) (sizeof(scalars) / sizeof(*scalars)));
	for (size_t i = 0; i < sizeof(scalars) / sizeof(*scalars); ++i) {
		put32(&b, scalars[i]);
	}
	for (int i = 0; i < 8; ++i) {
		put32(&b, R.logByLevel[i]);
	}
	for (int i = 0; i < 256; ++i) {
		put32(&b, R.swiCounts[i]);
	}
	put32(&b, (uint32_t) R.eventCount);
	for (size_t i = 0; i < R.eventCount; ++i) {
		const struct Event* e = &R.events[i];
		put32(&b, e->frame);
		put32(&b, e->lastFrame);
		put32(&b, e->count);
		putBytes(&b, e->kind, sizeof(e->kind));
		put32(&b, e->pc);
		put32(&b, e->value);
	}
	put32(&b, (uint32_t) R.logCount);
	for (size_t i = 0; i < R.logCount; ++i) {
		const struct LogEntry* e = &R.logs[i];
		put32(&b, (uint32_t) e->categoryId);
		put32(&b, e->firstFrame);
		put32(&b, e->lastFrame);
		put32(&b, e->count);
		put32(&b, (uint32_t) e->level);
		putBytes(&b, e->category, sizeof(e->category));
		putBytes(&b, e->message, sizeof(e->message));
		size_t fl = strlen(e->format);
		put32(&b, (uint32_t) fl);
		putBytes(&b, e->format, fl);
	}
	/* the picture in the video buffer (mGBA states do not hold it without libpng): a screenshot right after a
	 * branched start shows the same frame as one after the original run */
	put32(&b, R.lastRendered ? 1u : 0u);
	put32(&b, (uint32_t) sizeof(color_t));
	put32(&b, R.width);
	put32(&b, R.height);
	for (unsigned y = 0; y < R.height; ++y) {
		putBytes(&b, R.video + (size_t) y * 256, (size_t) R.width * sizeof(color_t));
	}
	bool ok = writeWholeFile(path, b.p, b.n);
	free(b.p);
	return ok ? NULL : "cannot write the file";
}

static const char* loadRunnerState(const char* path) {
	size_t size = 0;
	uint8_t* data = readWholeFile(path, &size);
	if (!data) {
		return "file not readable";
	}
	struct Cursor c = { data, size, 0, false };
	if (get32(&c) != RS_MAGIC || get32(&c) != RS_VERSION) {
		free(data);
		return "not a runnerstate file of this runner version";
	}
	uint32_t ns = get32(&c);
	uint32_t s[20] = { 0 };
	if (ns != 20) {
		free(data);
		return "unexpected layout";
	}
	for (uint32_t i = 0; i < ns; ++i) {
		s[i] = get32(&c);
	}
	uint32_t byLevel[8];
	for (int i = 0; i < 8; ++i) {
		byLevel[i] = get32(&c);
	}
	uint32_t swi[256];
	for (int i = 0; i < 256; ++i) {
		swi[i] = get32(&c);
	}
	uint32_t ne = get32(&c);
	if (c.bad || ne > MAX_EVENTS) {
		free(data);
		return "truncated or corrupt (events)";
	}
	struct Event events[MAX_EVENTS];
	memset(events, 0, sizeof(events));
	for (uint32_t i = 0; i < ne; ++i) {
		events[i].frame = get32(&c);
		events[i].lastFrame = get32(&c);
		events[i].count = get32(&c);
		getBytes(&c, events[i].kind, sizeof(events[i].kind));
		events[i].kind[sizeof(events[i].kind) - 1] = 0;
		events[i].pc = get32(&c);
		events[i].value = get32(&c);
	}
	uint32_t nl = get32(&c);
	if (c.bad || nl > MAX_LOGS) {
		free(data);
		return "truncated or corrupt (logs)";
	}
	struct LogEntry logs[MAX_LOGS];
	memset(logs, 0, sizeof(logs));
	for (uint32_t i = 0; i < nl && !c.bad; ++i) {
		struct LogEntry* e = &logs[i];
		e->categoryId = (int) get32(&c);
		e->firstFrame = get32(&c);
		e->lastFrame = get32(&c);
		e->count = get32(&c);
		e->level = (int) get32(&c);
		getBytes(&c, e->category, sizeof(e->category));
		e->category[sizeof(e->category) - 1] = 0;
		getBytes(&c, e->message, sizeof(e->message));
		e->message[sizeof(e->message) - 1] = 0;
		uint32_t fl = get32(&c);
		if (c.bad || fl > 4096 || c.o + fl > c.n) {
			c.bad = true;
			break;
		}
		char* f = malloc(fl + 1);
		if (!f) {
			c.bad = true;
			break;
		}
		memcpy(f, c.p + c.o, fl);
		f[fl] = 0;
		c.o += fl;
		e->format = f;
		e->ownedFormat = true;
	}
	uint32_t lastRendered = get32(&c);
	uint32_t bpp = get32(&c);
	uint32_t w = get32(&c);
	uint32_t h = get32(&c);
	size_t pixelsAt = c.o;
	if (!c.bad && (bpp != sizeof(color_t) || w != R.width || h != R.height || c.o + (size_t) w * h * bpp != c.n)) {
		c.bad = true;
	}
	c.o = c.bad ? c.o : c.n;
	if (c.bad || c.o != c.n) {
		for (uint32_t i = 0; i < nl; ++i) {
			if (logs[i].ownedFormat) {
				free((char*) logs[i].format);
			}
		}
		free(data);
		return "truncated or corrupt";
	}
	for (unsigned y = 0; y < R.height; ++y) {
		memcpy(R.video + (size_t) y * 256, data + pixelsAt + (size_t) y * R.width * sizeof(color_t), (size_t) R.width * sizeof(color_t));
	}
	R.lastRendered = lastRendered != 0;
	free(data);
	R.frame = s[0];
	R.keys = s[1];
	R.lastPc = s[2];
	R.pcSameFrames = s[3];
	R.waitSwisLastFrame = s[4];
	R.waitSwisTotal = s[5];
	R.lastWaitFrame = s[6];
	R.waitSeen = s[7] != 0;
	R.keyReadsLastFrame = s[8];
	R.lastFc = s[9];
	R.lastFcChangeFrame = s[10];
	R.fcAdvances = s[11];
	R.maxFcStall = s[12];
	R.roomSlotsNow = s[13];
	R.roomSlotsMax = s[14];
	R.particleSlotsNow = s[15];
	R.particleSlotsMax = s[16];
	R.eventsDropped = s[17];
	R.logKindsDropped = s[18];
	R.logTotal = s[19];
	memcpy(R.logByLevel, byLevel, sizeof(byLevel));
	memcpy(R.swiCounts, swi, sizeof(swi));
	memcpy(R.events, events, sizeof(events));
	R.eventCount = ne;
	for (size_t i = 0; i < R.logCount; ++i) {
		if (R.logs[i].ownedFormat) {
			free((char*) R.logs[i].format);
		}
	}
	memcpy(R.logs, logs, sizeof(logs));
	R.logCount = nl;
	return NULL;
}

static bool doCommand(int argc, char** argv, struct Reply* r) {
	const char* cmd = argv[0];
	replyBegin(r, cmd);
	uint32_t a = 0, b = 0, c = 0, d = 0;

	if (!strcmp(cmd, "run") || !strcmp(cmd, "frames")) {
		/* run <frames> [nostatus] [norender] */
		bool status = true, renderLast = true, okArgs = argc >= 2 && parseU32(argv[1], &a);
		for (int i = 2; okArgs && i < argc; ++i) {
			if (!strcmp(argv[i], "nostatus")) {
				status = false;
			} else if (!strcmp(argv[i], "norender")) {
				renderLast = false;
			} else {
				okArgs = false;
			}
		}
		if (!okArgs) {
			replyError(r, "usage: run <frames> [nostatus] [norender]");
			return true;
		}
		uint32_t ran = runFrames(a, renderLast);
		bprintf(&r->b, ",\"ran\":%u", ran);
		r->withStatus = status;
	} else if (!strcmp(cmd, "step")) {
		/* step <keys|=> <frames> [status] [norender] [<addr> <len>]... : hold keys (= keeps them), run, read */
		bool status = false, renderLast = true;
		int i = 3;
		if (argc < 3 || (strcmp(argv[1], "=") && !parseKeys(argv[1], &b)) || !parseU32(argv[2], &a)) {
			replyError(r, "usage: step <keys|=> <frames> [status] [norender] [<addr> <len>]...");
			return true;
		}
		for (; i < argc; ++i) {
			if (!strcmp(argv[i], "status")) {
				status = true;
			} else if (!strcmp(argv[i], "norender")) {
				renderLast = false;
			} else {
				break;
			}
		}
		uint64_t total = 0;
		bool okArgs = (argc - i) % 2 == 0;
		for (int k = i; okArgs && k + 1 < argc; k += 2) {
			okArgs = parseU32(argv[k], &c) && parseU32(argv[k + 1], &d) && d <= MAX_REGION;
			total += d;
		}
		if (!okArgs || total > MAX_MULTI) {
			replyError(r, "step: regions must be <addr> <len<=0x40000> pairs, at most 0x100000 bytes in all");
			return true;
		}
		if (strcmp(argv[1], "=")) {
			R.keys = b;
		}
		uint32_t ran = runFrames(a, renderLast);
		bprintf(&r->b, ",\"ran\":%u,\"regions\":[", ran);
		for (int k = i; k + 1 < argc; k += 2) {
			parseU32(argv[k], &c);
			parseU32(argv[k + 1], &d);
			if (k > i) {
				bprintf(&r->b, ",");
			}
			bhexrange(&r->b, c, d);
		}
		bprintf(&r->b, "]");
		r->withStatus = status;
	} else if (!strcmp(cmd, "readmulti")) {
		/* readmulti <addr> <len> [<addr> <len>]... : several regions in one reply */
		uint64_t total = 0;
		bool okArgs = argc >= 3 && (argc - 1) % 2 == 0;
		for (int k = 1; okArgs && k + 1 < argc; k += 2) {
			okArgs = parseU32(argv[k], &c) && parseU32(argv[k + 1], &d) && d <= MAX_REGION;
			total += d;
		}
		if (!okArgs || total > MAX_MULTI) {
			replyError(r, "usage: readmulti <addr> <len<=0x40000> [<addr> <len>]... (at most 0x100000 bytes in all)");
			return true;
		}
		bprintf(&r->b, ",\"regions\":[");
		for (int k = 1; k + 1 < argc; k += 2) {
			parseU32(argv[k], &c);
			parseU32(argv[k + 1], &d);
			if (k > 1) {
				bprintf(&r->b, ",");
			}
			bhexrange(&r->b, c, d);
		}
		bprintf(&r->b, "]");
	} else if (!strcmp(cmd, "keys")) {
		if (argc < 2 || !parseKeys(argv[1], &a)) {
			replyError(r, "usage: keys <A+B+...|none|0xMASK>");
			return true;
		}
		R.keys = a;
		bprintf(&r->b, ",\"keys\":");
		bkeys(&r->b, R.keys);
	} else if (!strcmp(cmd, "press") || !strcmp(cmd, "tap")) {
		uint32_t hold = 6, release = 6;
		if (argc < 2 || !parseKeys(argv[1], &a) || (argc > 2 && !parseU32(argv[2], &hold)) ||
		    (argc > 3 && !parseU32(argv[3], &release))) {
			replyError(r, "usage: press <keys> [holdFrames=6] [releaseFrames=6]");
			return true;
		}
		R.keys = a;
		uint32_t ran = runFrames(hold, release == 0);
		R.keys = 0;
		if (ran == hold) {
			ran += runFrames(release, true);
		}
		bprintf(&r->b, ",\"ran\":%u", ran);
		r->withStatus = true;
	} else if (!strcmp(cmd, "timeline")) {
		if (argc < 3 || !parseU32(argv[1], &a) || !parseKeys(argv[2], &b)) {
			replyError(r, "usage: timeline <frame> <keys>");
			return true;
		}
		addTimeline(a, b);
		bprintf(&r->b, ",\"entries\":%u", (unsigned) R.tlCount);
	} else if (!strcmp(cmd, "until")) {
		/* until <maxFrames> <addr> <8|16|32> <op> <value> */
		int size = argc > 3 ? parseSize(argv[3]) : 0;
		if (argc < 6 || !parseU32(argv[1], &a) || !parseU32(argv[2], &b) || !size || !validOp(argv[4]) ||
		    !parseU32(argv[5], &c)) {
			replyError(r, "usage: until <maxFrames> <addr> <8|16|32> <==|!=|<|<=|>|>=|&|!&> <value>");
			return true;
		}
		uint32_t ran = 0;
		bool met = evalCond(rdSized(b, size), argv[4], c);
		while (!met && ran < a) {
			if (!runOneFrame(true)) { /* open-ended: any frame may be the last one */
				break;
			}
			++ran;
			met = evalCond(rdSized(b, size), argv[4], c);
		}
		bprintf(&r->b, ",\"met\":%s,\"ran\":%u,\"value\":%u", met ? "true" : "false", ran, rdSized(b, size));
		r->withStatus = true;
	} else if (!strcmp(cmd, "read")) {
		int size = argc > 2 ? parseSize(argv[2]) : 32;
		if (argc < 2 || !parseU32(argv[1], &a) || !size) {
			replyError(r, "usage: read <addr> [8|16|32]");
			return true;
		}
		uint32_t v = rdSized(a, size);
		bprintf(&r->b, ",\"addr\":");
		bhex(&r->b, a, 8);
		bprintf(&r->b, ",\"size\":%d,\"value\":%u,\"hex\":", size, v);
		bhex(&r->b, v, size / 4);
	} else if (!strcmp(cmd, "readbytes")) {
		if (argc < 3 || !parseU32(argv[1], &a) || !parseU32(argv[2], &b) || b > 0x40000) {
			replyError(r, "usage: readbytes <addr> <len<=0x40000>");
			return true;
		}
		bprintf(&r->b, ",\"addr\":");
		bhex(&r->b, a, 8);
		bprintf(&r->b, ",\"len\":%u,\"hex\":", b);
		bhexrange(&r->b, a, b);
	} else if (!strcmp(cmd, "write")) {
		int size = argc > 2 ? parseSize(argv[2]) : 0;
		if (argc < 4 || !parseU32(argv[1], &a) || !size || !parseU32(argv[3], &b)) {
			replyError(r, "usage: write <addr> <8|16|32> <value>");
			return true;
		}
		wrSized(a, size, b);
		bprintf(&r->b, ",\"readback\":%u", rdSized(a, size));
	} else if (!strcmp(cmd, "writebytes")) {
		uint32_t len = 0;
		uint8_t* bytes = NULL;
		if (argc < 3 || !parseU32(argv[1], &a) || !(bytes = parseHex(argv[2], &len))) {
			replyError(r, "usage: writebytes <addr> <hex>");
			return true;
		}
		for (uint32_t i = 0; i < len; ++i) {
			R.core->busWrite8(R.core, a + i, bytes[i]);
		}
		free(bytes);
		bprintf(&r->b, ",\"len\":%u", len);
	} else if (!strcmp(cmd, "fill")) {
		if (argc < 4 || !parseU32(argv[1], &a) || !parseU32(argv[2], &b) || !parseU32(argv[3], &c) || c > 0xFF) {
			replyError(r, "usage: fill <addr> <len> <byte>");
			return true;
		}
		for (uint32_t i = 0; i < b; ++i) {
			R.core->busWrite8(R.core, a + i, (uint8_t) c);
		}
	} else if (!strcmp(cmd, "dump")) {
		if (argc < 4 || !parseU32(argv[1], &a) || !parseU32(argv[2], &b) || b > 0x02000000) {
			replyError(r, "usage: dump <addr> <len> <path>");
			return true;
		}
		uint8_t* tmp = malloc(b ? b : 1);
		if (!tmp) {
			replyError(r, "out of memory");
			return true;
		}
		readRange(a, b, tmp);
		bool ok = writeWholeFile(argv[3], tmp, b);
		free(tmp);
		if (!ok) {
			replyError(r, "cannot write %s", argv[3]);
			return true;
		}
	} else if (!strcmp(cmd, "screenshot")) {
		if (argc < 2 || (argc > 2 && strcmp(argv[2], "force"))) {
			replyError(r, "usage: screenshot <path.png> [force]");
			return true;
		}
		if (!R.lastRendered && argc < 3) {
			/* lazy / off rendering: the buffer still shows an older frame; a stale PNG is written only on request */
			replyError(r, "frame %u was not drawn (config render %s): run a drawn frame first, or pass force for the "
			              "stale picture", R.frame, RENDER_NAMES[R.renderMode]);
			return true;
		}
		if (!writePng(argv[1])) {
			replyError(r, "cannot write %s", argv[1]);
			return true;
		}
		bprintf(&r->b, ",\"path\":");
		bstr(&r->b, argv[1]);
		bprintf(&r->b, ",\"frame\":%u", R.frame);
		if (!R.lastRendered) {
			bprintf(&r->b, ",\"stale\":true");
		}
	} else if (!strcmp(cmd, "shotat")) {
		if (argc < 3 || !parseU32(argv[1], &a)) {
			replyError(r, "usage: shotat <frame> <path.png>");
			return true;
		}
		if (R.shotCount >= MAX_SHOTS) {
			replyError(r, "too many scheduled screenshots");
			return true;
		}
		struct Shot* s = &R.shots[R.shotCount++];
		s->frame = a;
		s->path = _strdup(argv[2]);
		s->done = false;
		s->ok = false;
	} else if (!strcmp(cmd, "watch")) {
		int size = argc > 3 ? parseSize(argv[3]) : 0;
		if (argc < 4 || !parseU32(argv[2], &a) || !size) {
			replyError(r, "usage: watch <name> <addr> <8|16|32>");
			return true;
		}
		if (R.watchCount >= MAX_WATCHES) {
			replyError(r, "too many watches");
			return true;
		}
		struct Watch* w = &R.watches[R.watchCount++];
		memset(w, 0, sizeof(*w));
		snprintf(w->name, sizeof(w->name), "%s", argv[1]);
		w->addr = a;
		w->size = size;
		w->init = true;
		w->value = w->min = w->max = rdSized(a, size);
		bprintf(&r->b, ",\"value\":%u", w->value);
	} else if (!strcmp(cmd, "canary")) {
		/* canary <name> <addr> <len> <hexPattern> [fail|report] : fill now, verify after every frame */
		uint32_t plen = 0;
		uint8_t* pattern = NULL;
		if (argc < 5 || !parseU32(argv[2], &a) || !parseU32(argv[3], &b) || !b || b > 0x10000 ||
		    !(pattern = parseHex(argv[4], &plen))) {
			replyError(r, "usage: canary <name> <addr> <len> <hexPattern> [fail|report]");
			return true;
		}
		if (R.canaryCount >= MAX_CANARIES) {
			free(pattern);
			replyError(r, "too many canaries");
			return true;
		}
		struct Canary* cn = &R.canaries[R.canaryCount++];
		memset(cn, 0, sizeof(*cn));
		snprintf(cn->name, sizeof(cn->name), "%s", argv[1]);
		cn->addr = a;
		cn->len = b;
		cn->failOnChange = !(argc > 5 && !strcmp(argv[5], "report"));
		cn->expect = malloc(b);
		for (uint32_t i = 0; i < b; ++i) {
			cn->expect[i] = pattern[i % plen];
			R.core->busWrite8(R.core, a + i, cn->expect[i]);
		}
		free(pattern);
	} else if (!strcmp(cmd, "uncanary")) {
		/* uncanary <name|all> : stop checking (the report keeps no record of removed canaries) */
		if (argc < 2) {
			replyError(r, "usage: uncanary <name|all>");
			return true;
		}
		size_t kept = 0, removed = 0;
		for (size_t i = 0; i < R.canaryCount; ++i) {
			if (!strcmp(argv[1], "all") || !strcmp(argv[1], R.canaries[i].name)) {
				free(R.canaries[i].expect);
				++removed;
			} else {
				R.canaries[kept++] = R.canaries[i];
			}
		}
		R.canaryCount = kept;
		bprintf(&r->b, ",\"removed\":%u", (unsigned) removed);
	} else if (!strcmp(cmd, "mailbox")) {
		/* mailbox <cmd> [arg0] [arg1] [arg2] [waitFrames] : DiamondSoul debug mailbox (design 4.3) */
		uint32_t wait = 0;
		if (argc < 2 || !parseU32(argv[1], &a) || a > 0xFF || (argc > 2 && (!parseU32(argv[2], &b) || b > 0xFF)) ||
		    (argc > 3 && (!parseU32(argv[3], &c) || c > 0xFFFF)) || (argc > 4 && !parseU32(argv[4], &d)) ||
		    (argc > 5 && !parseU32(argv[5], &wait))) {
			replyError(r, "usage: mailbox <cmd> [arg0] [arg1] [arg2] [waitFrames]");
			return true;
		}
		R.core->busWrite32(R.core, DS_MAILBOX + 4, d);
		R.core->busWrite16(R.core, DS_MAILBOX + 2, (uint16_t) c);
		R.core->busWrite8(R.core, DS_MAILBOX + 1, (uint8_t) b);
		R.core->busWrite8(R.core, DS_MAILBOX, (uint8_t) a); /* command byte last */
		uint32_t ran = 0;
		bool consumed = rd8(DS_MAILBOX) == 0;
		while (!consumed && ran < wait) {
			if (!runOneFrame(true)) { /* open-ended: any frame may be the last one */
				break;
			}
			++ran;
			consumed = rd8(DS_MAILBOX) == 0;
		}
		bprintf(&r->b, ",\"consumed\":%s,\"ran\":%u", consumed ? "true" : "false", ran);
		r->withStatus = true;
	} else if (!strcmp(cmd, "savestate")) {
		if (argc < 2) {
			replyError(r, "usage: savestate <path>");
			return true;
		}
		struct VFile* vf = VFileMemChunk(NULL, 0);
		bool ok = vf && mCoreSaveStateNamed(R.core, vf, SAVESTATE_SAVEDATA | SAVESTATE_RTC);
		if (ok) {
			size_t size = (size_t) vf->size(vf);
			void* mem = vf->map(vf, size, MAP_READ);
			ok = mem && writeWholeFile(argv[1], mem, size);
			if (mem) {
				vf->unmap(vf, mem, size);
			}
		}
		if (vf) {
			vf->close(vf);
		}
		if (!ok) {
			replyError(r, "cannot save state to %s", argv[1]);
			return true;
		}
	} else if (!strcmp(cmd, "loadstate")) {
		size_t size = 0;
		uint8_t* data = argc > 1 ? readWholeFile(argv[1], &size) : NULL;
		if (!data) {
			replyError(r, "usage: loadstate <path> (file not readable)");
			return true;
		}
		struct VFile* vf = VFileFromConstMemory(data, size);
		bool ok = vf && mCoreLoadStateNamed(R.core, vf, SAVESTATE_SAVEDATA | SAVESTATE_RTC);
		if (vf) {
			vf->close(vf);
		}
		free(data);
		if (!ok) {
			replyError(r, "state not loaded (PNG states need a build with libpng; see docs/EMULATOR-TESTS.md)");
			return true;
		}
		resetWatchdogBaseline();
		r->withStatus = true;
	} else if (!strcmp(cmd, "reset")) {
		R.core->reset(R.core);
		initDirectBlocks();
		R.frame = 0;
		R.tlNext = 0;
		R.fcAdvances = 0;
		R.waitSeen = false;
		resetWatchdogBaseline();
		r->withStatus = true;
	} else if (!strcmp(cmd, "config")) {
		if (argc < 3) {
			replyError(r, "usage: config <hang|stuck-pc|stop-on-fail|allow-reset|allow-ewram-exec|aos|log|fail-shot|render|frame|booted> <value>");
			return true;
		}
		const char* key = argv[1];
		if (!strcmp(key, "fail-shot")) {
			free(R.failShotPath);
			R.failShotPath = strcmp(argv[2], "-") ? _strdup(argv[2]) : NULL;
		} else if (!strcmp(key, "log")) {
			R.logAll = !strcmp(argv[2], "all");
		} else if (!strcmp(key, "render")) {
			int mode = -1;
			for (int i = 0; i < 3; ++i) {
				if (!strcmp(argv[2], RENDER_NAMES[i])) {
					mode = i;
				}
			}
			if (mode < 0) {
				replyError(r, "usage: config render always|lazy|off");
				return true;
			}
			R.renderMode = mode;
			if (mode == RENDER_ALWAYS) {
				/* back to mGBA's own setting; it is 0 at every frame end anyway */
				R.gba->video.frameskip = 0;
				R.gba->video.frameskipCounter = 0;
			}
			bprintf(&r->b, ",\"render\":\"%s\"", RENDER_NAMES[R.renderMode]);
		} else if (!parseU32(argv[2], &a)) {
			replyError(r, "config value must be a number");
			return true;
		} else if (!strcmp(key, "hang")) {
			R.hangFrames = a;
		} else if (!strcmp(key, "stuck-pc")) {
			R.stuckPcFrames = a;
		} else if (!strcmp(key, "stop-on-fail")) {
			R.stopOnFail = a != 0;
		} else if (!strcmp(key, "allow-reset")) {
			R.allowReset = a != 0;
		} else if (!strcmp(key, "allow-ewram-exec")) {
			R.allowEwramExec = a != 0;
		} else if (!strcmp(key, "aos")) {
			R.aos = a != 0;
			resetWatchdogBaseline();
		} else if (!strcmp(key, "frame")) {
			/* the runner's frame number (shotat / timeline frames, reports) after loading a state of another run */
			R.frame = a;
			resetWatchdogBaseline();
		} else if (!strcmp(key, "booted")) {
			/* arm the after-boot reset criteria (RegisterRamReset, frame counter going back) as after a real boot */
			if (a && R.fcAdvances <= 60) {
				R.fcAdvances = 61;
			}
			R.waitSeen = R.waitSeen || a != 0;
		} else {
			replyError(r, "unknown config key %s", key);
			return true;
		}
	} else if (!strcmp(cmd, "trace")) {
		if (!doTrace(argc, argv, r)) {
			return true;
		}
	} else if (!strcmp(cmd, "runnerstate")) {
		/* runnerstate save|load <path> : the runner's own bookkeeping (frame number, watchdog counters, SWI counts,
		 * slot maxima, events, logs) next to a savestate, so a run branched from a saved boot reports the same totals */
		if (argc < 3 || (strcmp(argv[1], "save") && strcmp(argv[1], "load"))) {
			replyError(r, "usage: runnerstate save|load <path>");
			return true;
		}
		const char* err = !strcmp(argv[1], "save") ? saveRunnerState(argv[2]) : loadRunnerState(argv[2]);
		if (err) {
			replyError(r, "runnerstate %s: %s", argv[1], err);
			return true;
		}
	} else if (!strcmp(cmd, "clearfail")) {
		/* resume after an expected failure (e.g. a deliberate reset); the event list keeps the record */
		R.failed = false;
		R.failKind[0] = 0;
		R.failDetail[0] = 0;
		resetWatchdogBaseline();
	} else if (!strcmp(cmd, "status")) {
		r->withStatus = true;
	} else if (!strcmp(cmd, "echo")) {
		bprintf(&r->b, ",\"text\":");
		bstr(&r->b, argc > 1 ? argv[1] : "");
	} else if (!strcmp(cmd, "report")) {
		return true; /* handled by the caller */
	} else if (!strcmp(cmd, "quit") || !strcmp(cmd, "exit")) {
		return false;
	} else {
		replyError(r, "unknown command %s", cmd);
	}
	return true;
}

static int tokenize(char* line, char** argv) {
	int argc = 0;
	char* p = line;
	while (*p && argc < MAX_ARGS) {
		while (*p && isspace((unsigned char) *p)) {
			++p;
		}
		if (!*p || *p == '#') {
			break;
		}
		if (*p == '"') {
			++p;
			argv[argc++] = p;
			while (*p && *p != '"') {
				++p;
			}
		} else {
			argv[argc++] = p;
			while (*p && !isspace((unsigned char) *p)) {
				++p;
			}
		}
		if (*p) {
			*p++ = 0;
		}
	}
	if (argc == MAX_ARGS) {
		while (*p && isspace((unsigned char) *p)) {
			++p;
		}
		if (*p && *p != '#') {
			return -1; /* more arguments than MAX_ARGS: refuse rather than drop them */
		}
	}
	return argc;
}

static char* readLine(FILE* f) {
	size_t cap = 256, n = 0;
	char* s = malloc(cap);
	int ch;
	if (!s) {
		return NULL;
	}
	while ((ch = fgetc(f)) != EOF) {
		if (ch == '\n') {
			break;
		}
		if (n + 2 > cap) {
			cap *= 2;
			char* t = realloc(s, cap);
			if (!t) {
				free(s);
				return NULL;
			}
			s = t;
		}
		s[n++] = (char) ch;
	}
	if (ch == EOF && n == 0) {
		free(s);
		return NULL;
	}
	if (n && s[n - 1] == '\r') {
		--n;
	}
	s[n] = 0;
	return s;
}

static void usage(void) {
	fprintf(stderr,
	        "usage: aos-runner --rom <file.gba> [--bios <file>] [--script <file> | --stdin] [--hang-frames N]\n"
	        "                  [--no-aos] [--log all|warn] [--quiet]\n"
	        "       aos-runner --version\n"
	        "Commands are documented in docs/EMULATOR-TESTS.md.\n");
}

int main(int argc, char** argv) {
	const char* romPath = NULL;
	const char* biosPath = NULL;
	const char* scriptPath = NULL;
	bool useStdin = false;
	R.hangFrames = 180;
	R.stuckPcFrames = 180;
	R.aos = true;
	R.stopOnFail = true;

	for (int i = 1; i < argc; ++i) {
		const char* arg = argv[i];
		if (!strcmp(arg, "--version")) {
			printf("{\"runner\":\"aos-runner\",\"runnerVersion\":\"%s\",\"mgba\":\"%s\",\"gitCommit\":\"%s\",\"png\":%s,"
			       "\"features\":[\"render\",\"readmulti\",\"step\",\"nostatus\",\"trace\",\"runnerstate\"]}\n",
			       RUNNER_VERSION, projectVersion, gitCommit,
#ifdef USE_PNG
			       "true"
#else
			       "false"
#endif
			);
			return 0;
		} else if (!strcmp(arg, "--rom") && i + 1 < argc) {
			romPath = argv[++i];
		} else if (!strcmp(arg, "--bios") && i + 1 < argc) {
			biosPath = argv[++i];
		} else if (!strcmp(arg, "--script") && i + 1 < argc) {
			scriptPath = argv[++i];
		} else if (!strcmp(arg, "--stdin")) {
			useStdin = true;
		} else if (!strcmp(arg, "--hang-frames") && i + 1 < argc) {
			uint32_t v;
			if (!parseU32(argv[++i], &v)) {
				usage();
				return 1;
			}
			R.hangFrames = v;
			R.stuckPcFrames = v;
		} else if (!strcmp(arg, "--no-aos")) {
			R.aos = false;
		} else if (!strcmp(arg, "--log") && i + 1 < argc) {
			R.logAll = !strcmp(argv[++i], "all");
		} else if (!strcmp(arg, "--quiet")) {
			R.quiet = true;
		} else if (arg[0] != '-' && !romPath) {
			romPath = arg;
		} else {
			usage();
			return 1;
		}
	}
	if (!romPath || (!scriptPath && !useStdin)) {
		usage();
		return 1;
	}
#ifdef _WIN32
	SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX); /* never show an error dialog */
	_setmode(_fileno(stdout), _O_BINARY);
#endif
	crcInit();
	R.startClock = clock();

	R.romPath = _strdup(romPath);
	R.romData = readWholeFile(romPath, &R.romSize);
	if (!R.romData || R.romSize < 0xC0) {
		fprintf(stderr, "aos-runner: cannot read ROM %s\n", romPath);
		return 1;
	}
	R.romCrc = crcUpdate(0, R.romData, R.romSize);

	R.logger.log = logCallback;
	R.logger.filter = NULL;
	mLogSetDefaultLogger(&R.logger);

	R.core = GBACoreCreate();
	if (!R.core || !R.core->init(R.core)) {
		fprintf(stderr, "aos-runner: cannot create the GBA core\n");
		return 1;
	}
	mCoreInitConfig(R.core, NULL); /* in-memory defaults only: never reads the user's mGBA config.ini */
	R.core->desiredVideoDimensions(R.core, &R.width, &R.height);
	R.video = calloc(256 * 256, sizeof(color_t));
	R.core->setVideoBuffer(R.core, R.video, 256);

	struct VFile* romVf = VFileMemChunk(R.romData, R.romSize);
	if (!romVf || !R.core->loadROM(R.core, romVf)) {
		fprintf(stderr, "aos-runner: the core did not accept the ROM\n");
		return 1;
	}
	if (biosPath) {
		size_t biosSize = 0;
		uint8_t* bios = readWholeFile(biosPath, &biosSize);
		struct VFile* biosVf = bios ? VFileMemChunk(bios, biosSize) : NULL;
		free(bios);
		if (!biosVf || !R.core->loadBIOS(R.core, biosVf, 0)) {
			fprintf(stderr, "aos-runner: cannot load BIOS %s\n", biosPath);
			return 1;
		}
	}

	R.gba = R.core->board;
	R.cpu = R.core->cpu;
	R.origSwi16 = R.cpu->irqh.swi16;
	R.origSwi32 = R.cpu->irqh.swi32;
	R.origIllegal = R.cpu->irqh.hitIllegal;
	R.origStub = R.cpu->irqh.hitStub;
	R.cpu->irqh.swi16 = swi16Hook;
	R.cpu->irqh.swi32 = swi32Hook;
	R.cpu->irqh.hitIllegal = illegalHook;
	R.cpu->irqh.hitStub = stubHook;
	memset(&R.callbacks, 0, sizeof(R.callbacks));
	R.callbacks.coreCrashed = coreCrashedCallback;
	R.callbacks.shutdown = shutdownCallback;
	R.callbacks.sleep = sleepCallback;
	R.callbacks.keysRead = keysReadCallback;
	R.core->addCoreCallbacks(R.core, &R.callbacks);

	R.core->reset(R.core);
	R.ewram = mCoreGetMemoryBlock(R.core, 0x02000000u, &R.ewramSize);
	initDirectBlocks();
	R.renderMode = RENDER_ALWAYS;
	R.lastRendered = true;
	resetWatchdogBaseline();

	FILE* in = useStdin ? stdin : openFile(scriptPath, "rb");
	if (!in) {
		fprintf(stderr, "aos-runner: cannot open script %s\n", scriptPath);
		return 1;
	}
	{
		struct Buf hello = { 0 };
		char title[17] = "", code[17] = "";
		R.core->getGameTitle(R.core, title);
		R.core->getGameCode(R.core, code);
		bprintf(&hello, "{\"type\":\"ready\",\"runnerVersion\":\"%s\",\"mgba\":", RUNNER_VERSION);
		bstr(&hello, projectVersion);
		bprintf(&hello, ",\"rom\":{\"size\":%u,\"crc32\":", (unsigned) R.romSize);
		bhex(&hello, R.romCrc, 8);
		bprintf(&hello, ",\"title\":");
		bstr(&hello, title);
		bprintf(&hello, ",\"code\":");
		bstr(&hello, code);
		bprintf(&hello, "},\"hle\":%s,\"video\":[%u,%u]}", biosPath ? "false" : "true", R.width, R.height);
		if (!R.quiet) {
			emitLine(&hello);
		}
		free(hello.p);
	}

	struct Reply reply = { 0 };
	char* line;
	while ((line = readLine(in))) {
		char* args[MAX_ARGS];
		int n = tokenize(line, args);
		if (!n) {
			free(line);
			continue;
		}
		++R.commandId;
		bool go = true;
		if (n < 0) {
			replyBegin(&reply, args[0]);
			replyError(&reply, "too many arguments (at most %d)", MAX_ARGS);
			n = 1;
		} else {
			go = doCommand(n, args, &reply);
		}
		if (!strcmp(args[0], "report")) {
			struct Buf rep = { 0 };
			breport(&rep);
			emitLine(&rep);
			free(rep.p);
			free(line);
			continue;
		}
		if (!go) {
			free(line);
			break;
		}
		bprintf(&reply.b, ",\"ok\":%s,\"frame\":%u,\"fail\":", reply.ok ? "true" : "false", R.frame);
		bfail(&reply.b);
		if (R.renderMode != RENDER_ALWAYS || !R.lastRendered) {
			/* whether the video buffer holds the current frame (absent in always mode: the 1.0.0 layout) */
			bprintf(&reply.b, ",\"rendered\":%s", R.lastRendered ? "true" : "false");
		}
		if (reply.withStatus) {
			bprintf(&reply.b, ",\"status\":");
			bstatus(&reply.b);
		}
		bprintf(&reply.b, "}");
		if (!R.quiet) {
			emitLine(&reply.b);
		}
		free(line);
	}
	{
		/* the last line is always the final report */
		struct Buf rep = { 0 };
		breport(&rep);
		emitLine(&rep);
		free(rep.p);
	}
	if (in != stdin) {
		fclose(in);
	}
	closeTraceFile();
	free(reply.b.p);
	R.core->deinit(R.core);
	return R.failed ? 2 : 0;
}
