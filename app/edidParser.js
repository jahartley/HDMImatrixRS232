// edidParser.js

// Full CEA-861 VIC Codes (up through HDMI 2.0/2.1 common set)
const vicTable = {
	1: "640x480p60 4:3",
	2: "720x480p60 4:3",
	3: "720x480p60 16:9",
	4: "1280x720p60",
	5: "1920x1080i60",
	6: "720x480i60 4:3",
	7: "720x480i60 16:9",
	8: "720x240p60 4:3",
	9: "720x240p60 16:9",
	10: "2880x480i60 4:3",
	11: "2880x480i60 16:9",
	12: "2880x240p60 4:3",
	13: "2880x240p60 16:9",
	14: "1440x480p60 4:3",
	15: "1440x480p60 16:9",
	16: "1920x1080p60",
	17: "720x576p50 4:3",
	18: "720x576p50 16:9",
	19: "1280x720p50",
	20: "1920x1080i50",
	21: "720x576i50 4:3",
	22: "720x576i50 16:9",
	23: "720x288p50 4:3",
	24: "720x288p50 16:9",
	25: "2880x576i50 4:3",
	26: "2880x576i50 16:9",
	27: "2880x288p50 4:3",
	28: "2880x288p50 16:9",
	29: "1440x576p50 4:3",
	30: "1440x576p50 16:9",
	31: "1920x1080p50",
	32: "1920x1080p24",
	33: "1920x1080p25",
	34: "1920x1080p30",
	35: "2880x480p60 4:3",
	36: "2880x480p60 16:9",
	37: "2880x576p50 4:3",
	38: "2880x576p50 16:9",
	39: "1920x1080i100",
	40: "1280x720p100",
	41: "720x576p100 4:3",
	42: "720x576p100 16:9",
	43: "720x576i100 4:3",
	44: "720x576i100 16:9",
	45: "1920x1080i120",
	46: "1280x720p120",
	47: "720x480p120 4:3",
	48: "720x480p120 16:9",
	49: "720x480i120 4:3",
	50: "720x480i120 16:9",
	51: "720x576p200 4:3",
	52: "720x576p200 16:9",
	53: "720x576i200 4:3",
	54: "720x576i200 16:9",
	55: "720x480p240 4:3",
	56: "720x480p240 16:9",
	57: "720x480i240 4:3",
	58: "720x480i240 16:9",
	// CTA-861-E/F/G additional VICs (59+)
	59: "1280x720p24",
	60: "1280x720p25",
	61: "1280x720p30",
	62: "1920x1080p120",
	63: "1920x1080p100",
	64: "1280x720p24 (Stereoscopic)",
	65: "1280x720p25 (Stereoscopic)",
	66: "1280x720p30 (Stereoscopic)",
	67: "1920x1080p120 (Stereoscopic)",
	68: "1920x1080p100 (Stereoscopic)",
	69: "3840x2160p24",
	70: "3840x2160p25",
	71: "3840x2160p30",
	72: "3840x2160p50",
	73: "3840x2160p60",
	74: "4096x2160p24",
	75: "4096x2160p25",
	76: "4096x2160p30",
	77: "4096x2160p50",
	78: "4096x2160p60",
	// HDMI 2.0+ UHD extension
	79: "3840x2160p100",
	80: "3840x2160p120",
	81: "4096x2160p100",
	82: "4096x2160p120",
	// CTA-861-G 8K modes
	93: "3840x2160p24",
	94: "3840x2160p25",
	95: "3840x2160p30",
	96: "3840x2160p50",
	97: "3840x2160p60",
	98: "4096x2160p24",
	99: "4096x2160p25",
	100: "4096x2160p30",
	101: "4096x2160p50",
	102: "4096x2160p60",
	103: "3840x2160p120",
	104: "4096x2160p120",
	105: "7680x4320p24",
	106: "7680x4320p25",
	107: "7680x4320p30",
	108: "7680x4320p50",
	109: "7680x4320p60",
	110: "7680x4320p100",
	111: "7680x4320p120",
	112: "8192x4320p24",
	113: "8192x4320p25",
	114: "8192x4320p30",
	115: "8192x4320p50",
	116: "8192x4320p60",
	117: "8192x4320p100",
	118: "8192x4320p120",
	// note: 83–92 reserved/unused, 119+ are HDMI Forum vendor-specific
};

// Audio format codes (CEA-861 spec)
const audioFormatTable = {
	1: "LPCM",
	2: "AC-3 (Dolby Digital)",
	3: "MPEG1 (Layers 1 & 2)",
	4: "MP3",
	5: "MPEG2 Multichannel",
	6: "AAC LC",
	7: "DTS",
	8: "ATRAC",
	9: "One Bit Audio (SACD)",
	10: "Dolby Digital+",
	11: "DTS-HD",
	12: "Dolby TrueHD (MAT/MLP)",
	13: "DST Audio",
	14: "WMA Pro",
	15: "Extension",
};

export function parseEdidBuffer(bytes) {
	if (!bytes || bytes.length < 128) return null;
	const edid = {};

	// --- Header check ---
	const header = bytes.slice(0, 8).toString("hex");
	edid.validHeader = header === "00ffffffffffff00";

	// --- Manufacturer ---
	const manCode = bytes.readUInt16BE(8);
	edid.manufacturer =
		String.fromCharCode(((manCode >> 10) & 0x1f) + 64) +
		String.fromCharCode(((manCode >> 5) & 0x1f) + 64) +
		String.fromCharCode((manCode & 0x1f) + 64);

	// --- Product / serial ---
	edid.productCode = bytes.readUInt16LE(10);
	edid.serialNumber = bytes.readUInt32LE(12);

	// --- Manufacture week/year ---
	edid.week = bytes[16];
	edid.year = bytes[17] + 1990;

	// --- Basic display params ---
	edid.videoInputType = bytes[20] & 0x80 ? "Digital" : "Analog";
	edid.horizontalSizeCm = bytes[21];
	edid.verticalSizeCm = bytes[22];
	edid.gamma = (bytes[23] + 100) / 100;

	// --- Preferred timing descriptor (byte 54) ---
	const dt = bytes.slice(54, 72);
	const pixelClock = dt.readUInt16LE(0) * 10_000;
	const hActive = dt[2] + ((dt[4] & 0xf0) << 4);
	const vActive = dt[5] + ((dt[7] & 0xf0) << 4);
	edid.preferredTiming = {
		hActive,
		vActive,
		pixelClockHz: pixelClock,
	};

	// --- Extension flag ---
	const numExtensions = bytes[126];
	edid.numExtensions = numExtensions;

	// --- Parse CEA extension if present ---
	if (numExtensions > 0 && bytes.length >= 128 * (1 + numExtensions)) {
		const cea = {};
		const ext = bytes.slice(128, 256);
		if (ext[0] === 0x02) {
			// CEA-861
			cea.version = ext[1];
			const dtdStart = ext[2];

			const blocks = [];
			let idx = 4;
			while (idx < dtdStart && idx < 127) {
				const tag = (ext[idx] & 0xe0) >> 5;
				const len = ext[idx] & 0x1f;
				const block = ext.slice(idx + 1, idx + 1 + len);

				if (tag === 1) {
					// Audio Data Block
					const audioFormats = [];
					for (let i = 0; i < block.length; i += 3) {
						const formatCode = (block[i] & 0x78) >> 3;
						const channels = (block[i] & 0x07) + 1;
						audioFormats.push({
							formatCode,
							formatName: audioFormatTable[formatCode] || "Unknown",
							channels,
						});
					}
					blocks.push({ type: "Audio", formats: audioFormats });
				} else if (tag === 2) {
					// Video Data Block
					const vicCodes = [];
					for (let i = 0; i < block.length; i++) {
						const vic = block[i] & 0x7f;
						vicCodes.push({
							vic,
							description: vicTable[vic] || "Unknown",
						});
					}
					blocks.push({ type: "Video", vic: vicCodes });
				} else if (tag === 3) {
					// Vendor-Specific
					blocks.push({ type: "Vendor", hex: block.toString("hex") });
				} else {
					blocks.push({ type: "Other", raw: block.toString("hex") });
				}

				idx += 1 + len;
			}

			cea.blocks = blocks;

			// Detailed timing descriptors in extension
			const dtds = [];
			for (let i = dtdStart; i + 18 <= 128; i += 18) {
				const dt = ext.slice(i, i + 18);
				const clk = dt.readUInt16LE(0) * 10_000;
				if (clk === 0) continue;
				const hAct = dt[2] + ((dt[4] & 0xf0) << 4);
				const vAct = dt[5] + ((dt[7] & 0xf0) << 4);
				dtds.push({ hActive: hAct, vActive: vAct, pixelClockHz: clk });
			}
			cea.dtds = dtds;
		}
		edid.ceaExtension = cea;
	}

	return edid;
}
