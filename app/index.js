import { ReadlineParser } from "@serialport/parser-readline";
import express from "express";
import fs from "fs";
import http from "http";
import mqtt from "mqtt";
import path from "path";
import { SerialPort } from "serialport";
import { Server as SocketIOServer } from "socket.io";
import { fileURLToPath } from "url";
import { parseEdidBuffer } from "./edidParser.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server);

app.use(express.json());

// --- Log Helpers ---
function ts() {
	const now = new Date();
	const pad = (n) => String(n).padStart(2, "0");
	return (
		`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
		`${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
	);
}

function cLog(...args) {
	console.log(`[${ts()}]`, ...args);
}

function cError(...args) {
	console.error(`[${ts()}] ERROR:`, ...args);
}

// --- Settings ---
const settingsPath = path.join(__dirname, "public", "settings.json");
let settings = { mqttBroker: "mqtt://localhost:1883" };
if (fs.existsSync(settingsPath)) {
	try {
		settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
	} catch (err) {
		cError("Failed to parse settings.json, using defaults", err);
	}
}

// --- Serial Port ---
const port = new SerialPort({
	path: "/dev/ttyUSB0",
	baudRate: 9600,
	dataBits: 8,
	stopBits: 1,
	parity: "none",
});

const parser = port.pipe(new ReadlineParser({ delimiter: "\r\n" }));
parser.on("data", (line) => {
	io.emit("matrix-response", line.trim());
});

// --- Status store ---
const statusObj = { inputs: [], outputs: [], system: [] };
for (let i = 1; i <= 8; i++) {
	statusObj.inputs[i] = {
		connected: false,
		hdcp: false,
		compliance: false,
	};
	statusObj.outputs[i] = {
		connected: false,
		resolution: "",
		audio: false,
		hdcp: false,
		edidParsed: null,
		source: null,
	};
}

// --- MQTT ---
let mqttClient = null;

function disconnectMqtt() {
	if (mqttClient) {
		try {
			mqttClient.end(true, () => {
				cLog("🔌 Disconnected from old MQTT broker");
			});
		} catch (err) {
			cError("Error disconnecting MQTT:", err);
		}
		mqttClient = null;
	}
}

function connectMqtt() {
	cLog("Try to connect to MQTT broker at", settings.mqttBroker);
	mqttClient = mqtt.connect(settings.mqttBroker);

	mqttClient.on("connect", async () => {
		cLog("Connected to MQTT broker at", settings.mqttBroker);
		publishDiscovery();
		publishStatusToMqtt(statusObj);
		mqttClient.subscribe("hdmi_matrix/output/+/set");
	});

	mqttClient.on("message", async (topic, message) => {
		const match = topic.match(/^hdmi_matrix\/output\/(\d+)\/set$/);
		if (match) {
			const outputNum = parseInt(match[1], 10);
			const inputLabel = message.toString().trim();
			let inputNum = null;

			// Try to match input names from settings
			for (let i = 1; i <= 8; i++) {
				const name = settings.inputs?.[`input${i}`] || `Input ${i}`;
				if (name === inputLabel) {
					inputNum = i;
					break;
				}
			}
			// Fallback: parse "Input N"
			if (!inputNum) {
				const match = inputLabel.match(/Input\s+(\d+)/i);
				if (match) inputNum = parseInt(match[1], 10);
			}

			if (!validInputNumber(outputNum)) {
				cError("Output Number is invalid", outputNum);
				return;
			}

			if (!validInputNumber(inputNum)) {
				cError("Input Number is invalid", inputNum);
				return;
			}

			try {
				await routeInputToOutputs(inputNum, outputNum);
			} catch (err) {
				cError("MQTT route failed:", err);
			}
		}
	});
}

// --- MQTT Discovery ---
function publishDiscovery() {
	// Output selects
	for (let i = 1; i <= 8; i++) {
		const options = [];
		for (let j = 1; j <= 8; j++) {
			const inputName = settings.inputs?.[`input${j}`] || `Input ${j}`;
			options.push(inputName);
		}

		const selectPayload = {
			name: `HDMI Matrix Output ${i} Source`,
			command_topic: `hdmi_matrix/output/${i}/set`,
			state_topic: `hdmi_matrix/output/${i}/state`,
			options,
			unique_id: `hdmi_matrix_output${i}_source`,
			device: {
				identifiers: ["hdmi_matrix_21819"],
				name: "HDMI Matrix",
				model: "Monoprice Blackbird 21819",
				manufacturer: "Monoprice",
			},
		};
		mqttClient.publish(
			`homeassistant/select/hdmi_matrix_output${i}/config`,
			JSON.stringify(selectPayload),
			{ retain: true },
		);

		// Output sensors
		const sensors = ["connected", "resolution", "audio", "hdcp", "name"];
		sensors.forEach((field) => {
			const payload = {
				name: `HDMI Matrix Output ${i} ${field}`,
				state_topic: `hdmi_matrix/outputs/${i}/${field}`,
				unique_id: `hdmi_matrix_output${i}_${field}`,
				device: selectPayload.device,
			};
			mqttClient.publish(
				`homeassistant/sensor/hdmi_matrix_output${i}_${field}/config`,
				JSON.stringify(payload),
				{ retain: true },
			);
		});
	}

	// Input sensors
	for (let i = 1; i <= 8; i++) {
		const sensors = ["connected", "hdcp", "compliance", "name"];
		sensors.forEach((field) => {
			const payload = {
				name: `HDMI Matrix Input ${i} ${field}`,
				state_topic: `hdmi_matrix/inputs/${i}/${field}`,
				unique_id: `hdmi_matrix_input${i}_${field}`,
				device: {
					identifiers: ["hdmi_matrix_21819"],
					name: "HDMI Matrix",
					model: "Monoprice Blackbird 21819",
					manufacturer: "Monoprice",
				},
			};
			mqttClient.publish(
				`homeassistant/sensor/hdmi_matrix_input${i}_${field}/config`,
				JSON.stringify(payload),
				{ retain: true },
			);
		});
	}
}

// --- MQTT status publisher ---
function publishStatusToMqtt(status) {
	if (!mqttClient || !mqttClient.connected) return;

	Object.entries(status.inputs || {}).forEach(([id, input]) => {
		const name = settings.inputs?.[`input${id}`] || `Input ${id}`;
		mqttClient.publish(
			`hdmi_matrix/inputs/${id}/connected`,
			String(input.connected),
		);
		mqttClient.publish(`hdmi_matrix/inputs/${id}/hdcp`, String(input.hdcp));
		mqttClient.publish(
			`hdmi_matrix/inputs/${id}/compliance`,
			String(input.compliance),
		);
		mqttClient.publish(`hdmi_matrix/inputs/${id}/name`, name);
	});

	Object.entries(status.outputs || {}).forEach(([id, output]) => {
		const name = settings.outputs?.[`output${id}`] || `Output ${id}`;
		mqttClient.publish(
			`hdmi_matrix/outputs/${id}/connected`,
			String(output.connected),
		);
		mqttClient.publish(
			`hdmi_matrix/outputs/${id}/resolution`,
			output.resolution || "",
		);
		mqttClient.publish(`hdmi_matrix/outputs/${id}/audio`, String(output.audio));
		mqttClient.publish(`hdmi_matrix/outputs/${id}/hdcp`, String(output.hdcp));
		mqttClient.publish(`hdmi_matrix/outputs/${id}/name`, name);

		if (output.source) {
			const inputName =
				settings.inputs?.[`input${output.source}`] || `Input ${output.source}`;
			mqttClient.publish(
				`hdmi_matrix/output/${id}/state`,
				`Input ${output.source}`,
			);
			mqttClient.publish(`hdmi_matrix/output/${id}/state_name`, inputName);
		}
	});
}

// --- SERIAL PORT OPERATIONS ---

// --- Helper: validate input or output is number between 1 to 8
function validInputNumber(number) {
	if (number > 0 && number < 9) return true;
	return false;
}

// --- Helper: send command and wait for lines ---
function sendCommand(cmd, { expectLines = 1 } = {}) {
	return new Promise((resolve, reject) => {
		const lines = [];
		let timeout;

		const listener = (rawLine) => {
			const line = rawLine.replace(/[^\x20-\x7E]/g, "").trim();
			if (!line) return;
			lines.push(line);
			if (lines.length >= expectLines) {
				cleanup();
				resolve(lines);
			}
		};

		function cleanup() {
			clearTimeout(timeout);
			parser.removeListener("data", listener);
		}

		timeout = setTimeout(() => {
			cleanup();
			resolve(lines);
		}, 2000);

		parser.on("data", listener);
		port.write(cmd, (err) => {
			if (err) {
				cleanup();
				reject(err);
			}
		});
	});
}

// --- Helper: Parse routes from Status. ---
function parseRoutes(lines) {
	return lines
		.filter((line) => line.startsWith("AV:"))
		.map((line) => {
			const match = line.match(/AV:(\d+)->(\d+)/);
			return match
				? { input: parseInt(match[1], 10), output: parseInt(match[2], 10) }
				: null;
		})
		.filter(Boolean);
}

// --- Helper: Parse yes no table
function parseYNTable(lines) {
	// lines = 4-element array
	// Example: ["In 01 02 03 04", "Connect Y Y Y Y", "In 05 06 07 08", "Connect Y N Y Y"]

	const result = {};

	for (let block = 0; block < 2; block++) {
		const header = lines[block * 2].trim().split(/\s+/).slice(1); // ["01","02","03","04"]
		const values = lines[block * 2 + 1].trim().split(/\s+/).slice(1); // ["Y","Y","Y","Y"] or ["Y","N","Y","Y"]

		header.forEach((id, idx) => {
			result[parseInt(id, 10)] = values[idx] === "Y";
		});
	}

	return result; // {1:true, 2:true, 3:true, 4:true, 5:true, 6:false, 7:true, 8:true}
}

// --- Helper: EDID fetcher to get binary bytes
async function getEdidBuffer(outputNum) {
	return new Promise((resolve, reject) => {
		let buffer = Buffer.alloc(0);
		let timeout;

		const listener = (chunk) => {
			buffer = Buffer.concat([buffer, chunk]);
		};

		function cleanup() {
			clearTimeout(timeout);
			port.removeListener("data", listener);
		}

		timeout = setTimeout(() => {
			cleanup();
			if (
				buffer.length >= 2 &&
				buffer[buffer.length - 2] === 0x0d &&
				buffer[buffer.length - 1] === 0x0a
			) {
				buffer = buffer.slice(0, -2);
			}
			if (buffer.length >= 20) {
				resolve(buffer);
			} else {
				reject(
					new Error(
						`Timeout/too few bytes from output ${outputNum}, maybe no monitor connected.`,
					),
				);
			}
		}, 2000);

		port.on("data", listener);
		port.write(`EDIDG${outputNum}.\r`, (err) => {
			if (err) {
				cleanup();
				reject(err);
			}
		});
	});
}

// --- Fast status query (no EDID refresh, keep cached EDID) ---
async function runFastStatusQuery() {
	try {
		const sysLines = await sendCommand("Status.\r", { expectLines: 16 });
		const avRoutes = parseRoutes(sysLines);
		statusObj.system = avRoutes;

		io.emit("status-update", statusObj); // send matrix immediately
		publishStatusToMqtt(statusObj);
		// --- Inputs ---
		const inConnLines = await sendCommand("%9971.\r", { expectLines: 4 });
		const inConnTable = parseYNTable(inConnLines);

		const inHDCPLines = await sendCommand("%9973.\r", { expectLines: 4 });
		const inHDCPTable = parseYNTable(inHDCPLines);

		const inCompLines = await sendCommand("%9978.\r", { expectLines: 4 });
		const inCompTable = parseYNTable(inCompLines);

		// --- Outputs ---
		const outConnLines = await sendCommand("%9972.\r", { expectLines: 4 });
		const outConnTable = parseYNTable(outConnLines);

		const outHDCPLines = await sendCommand("%9974.\r", { expectLines: 4 });
		const outHDCPTable = parseYNTable(outHDCPLines);

		const outAudioLines = await sendCommand("%9977.\r", { expectLines: 4 });
		const outAudioTable = parseYNTable(outAudioLines);

		const outResLines = await sendCommand("%9976.\r", { expectLines: 9 });
		// Example lines: "Out 1       1920x1080"
		// Parse into map
		const outResTable = {};
		outResLines.forEach((line) => {
			const match = line.match(/Out\s+(\d+)\s+([0-9x]+)/);
			if (match) {
				outResTable[parseInt(match[1], 10)] = match[2];
			}
		});

		const inputs = {};
		const outputs = {};
		for (let i = 1; i <= 8; i++) {
			inputs[i] = {
				connected: inConnTable[i] || false,
				hdcp: inHDCPTable[i] || false,
				compliance: inCompTable[i] || false,
			};
			outputs[i] = {
				connected: outConnTable[i] || false,
				resolution: outResTable[i] || "",
				audio: outAudioTable[i] || false,
				hdcp: outHDCPTable[i] || false,
				edidParsed: statusObj?.outputs[i]?.edidParsed || null,
			};
		}

		avRoutes.forEach((r) => {
			if (outputs[r.output]) outputs[r.output].source = r.input;
		});

		statusObj.inputs = inputs;
		statusObj.outputs = outputs;

		io.emit("status-update", statusObj);
		publishStatusToMqtt(statusObj);
	} catch (e) {
		cError("Fast status query failed:", e);
	}
}

// --- Full status query (includes EDID) ---
async function runFullStatusQuery() {
	await runFastStatusQuery();

	for (let i = 1; i <= 8; i++) {
		try {
			const edidBuf = await getEdidBuffer(i);
			const parsed = parseEdidBuffer(edidBuf);
			statusObj.outputs[i].edidParsed = parsed;
		} catch (err) {
			cError(`EDID fetch failed for output ${i}:`, err.message);
		}
	}

	io.emit("status-update", statusObj);
	publishStatusToMqtt(statusObj);
	return statusObj;
}

// --- Make routing change ---
async function routeInputToOutputs(input, output) {
	const cmd = `${String(input).padStart(2, "0")}V${String(output).padStart(2, "0")}.\r`;
	await sendCommand(cmd);
	cLog("switch routing command", cmd);
	await runFastStatusQuery();
}

// --- Web server ---
// --- Track connected clients ---
let clientsConnected = 0;
io.on("connection", (socket) => {
	clientsConnected++;
	cLog("Client connected:", clientsConnected);
	io.emit("status-update", statusObj); //send status

	socket.on("disconnect", () => {
		clientsConnected--;
		cLog("Client disconnected:", clientsConnected);
	});
});

// --- Express APIs ---
app.post("/switch", async (req, res) => {
	const { input, output } = req.body;
	if (!validInputNumber(input) || !validInputNumber(output)) {
		return res.status(400).json({ error: "Need input and output numbers" });
	}
	try {
		await routeInputToOutputs(input, output);
		res.json({ status: "ok", input, output });
	} catch (err) {
		cError("API switch failed:", err);
		res.status(500).json({ error: "Failed to switch route" });
	}
});

app.get("/status", async (req, res) => {
	await runFullStatusQuery();
	res.json({ started: true });
});

app.get("/api/settings", (req, res) => {
	fs.readFile(settingsPath, "utf8", (err, data) => {
		if (err)
			return res.status(500).json({ error: "Could not read settings.json" });
		res.type("json").send(data);
	});
});

app.post("/api/settings", async (req, res) => {
	try {
		await fs.promises.writeFile(
			settingsPath,
			JSON.stringify(req.body, null, 2),
		);
		if (req.body.mqttBroker && req.body.mqttBroker !== settings.mqttBroker) {
			cLog(
				`MQTT broker changed from ${settings.mqttBroker} → ${req.body.mqttBroker}`,
			);
			disconnectMqtt();
			settings.mqttBroker = req.body.mqttBroker;
			connectMqtt();
		}
		settings = req.body;
		io.emit("settings-updated");
		res.json({ status: "ok" });
	} catch (err) {
		cError("Failed to update settings.json:", err);
		res.status(500).json({ error: "Could not write settings.json" });
	}
});

// --- Startup ---
async function startup() {
	cLog("Startup, getting initial data.");
	cLog("Settings: ", settings);
	await runFullStatusQuery(); // includes EDID
	cLog("Data Polling completed.");
	connectMqtt();
	app.use(express.static(path.join(__dirname, "public")));
	server.listen(3000, () => {
		cLog("HDMI Matrix API + Web UI at http://localhost:3000");
	});
}
startup();
