# HDMI Matrix RS232 Control (Monoprice Blackbird 21819)

Control a **Monoprice Blackbird 21819 (8×8 HDMI/HDBaseT matrix switch)** using **Node.js**, **Web UI**, and **MQTT integration**. The normal web interface and ethernet port burned out on my HDMI Matrix, leaving me to go to the closet and press the buttons. This project fixes that issue and expands functionality to Home Assistant, via a USB to Serial cable. This project has:

* Web dashboard to monitor and switch routes.
* REST API for programmatic control.
* Home Assistant auto-discovery (via MQTT `select` entities and sensors).
* EDID parser: fetch and decode EDID data from each output.
* Docker-ready with included `docker-compose.yaml`.

---

## Features

* Switch any input to any output.
* View live connection status (input/output connected, HDCP, resolution, audio).
* Parse & display EDID blocks, VIC codes, and audio formats.
* Publish matrix state to MQTT for automation.
* Auto-create Home Assistant dropdowns to control routing via MQTT Discovery.

---

## Getting Started

### Requirements

* Node.js 18+ (if not using Docker)
* RS232 → USB adapter (matrix on `/dev/ttyUSB0`)
* MQTT broker (e.g. Mosquitto)
* (Optional) Home Assistant with MQTT discovery enabled

### Quick Start with Docker

Example docker-compose:
```yaml
services:
  node:
    image: node:latest
    restart: always
    working_dir: /app
    networks: # I use IPVLANs on my setup.
      dipv30:
        ipv4_address: 10.0.30.255
    #ports: # uncomment these two for normal docker bridge networking.
    #  - "3000:3000"
    volumes:
      - /projectFolderLocation/app:/app
    devices:
      - "/dev/ttyUSB0:/dev/ttyUSB0"   # give container access to RS232 device, change the 0 to your device number
    group_add: # add node user to the dialout group so it can tall to /dev/ttyUSB0
      - dialout
    stdin_open: true
    tty: true
    #command: bash #use for testing.
    command: npm start #use for running.
    user: node # requred for this image.
    environment:
      - NODE_ENV=production
      - NPM_CONFIG_PREFIX=/home/node/.npm-global
      - PATH=$PATH:/home/node/.npm-global/bin # optionally if you want to run npm global bin without specifying path
      - PATH=$PATH:./node_modules/.bin
      

networks:
  dipv30:
    external: true
```

The service will:

* Start on port **3000** ([http://localhost:3000](http://localhost:3000))
* Connect to your matrix via `/dev/ttyUSB0` 
* Connect to MQTT broker defined in `public/settings.json`

---

## Configuration

Edit `public/settings.json` (or via **Settings** page in UI):

```json
{
  "mqttBroker": "mqtt://mqtt.yourbroker.local:1883",
  "inputs": {
    "input1": "PC",
    "input2": "Media Player",
    "input3": "Chromecast",
    "input4": "PS5",
    "input5": "Blu-ray",
    "input6": "Camera",
    "input7": "Laptop",
    "input8": "Spare"
  },
  "outputs": {
    "output1": "Living Room TV",
    "output2": "Office Monitor",
    "output3": "Bedroom TV",
    "output4": "Theater Projector",
    "output5": "DJ Monitor",
    "output6": "AJ Monitor",
    "output7": "Spare",
    "output8": "Optical Out"
  }
}
```

If you change the MQTT broker, the service will automatically reconnect.

---

## Web API

### Switch input to output control

Example to connect input 3 to output 5.

```http
POST /switch
Content-Type: application/json
{
  "input": 3,
  "output": 5
}
```

### Refresh full status (with EDID)

Status information is returned via socket to web interface and MQTT.

```http
GET /status
```

### Get / Update settings

Used by settings.html in web interface.

```http
GET  /api/settings
POST /api/settings
```

---

## MQTT Topics

### Control

Publishing to this topic controls the matrix

* `hdmi_matrix/output/<n>/set` → payload = input name (`"PC"`) or `"Input N"`

### State

* `hdmi_matrix/output/<n>/state` → `"Input 3"`
* `hdmi_matrix/output/<n>/state_name` → `"Chromecast"`

### Input Sensors

* `hdmi_matrix/inputs/<n>/connected`
* `hdmi_matrix/inputs/<n>/hdcp`
* `hdmi_matrix/inputs/<n>/compliance`
* `hdmi_matrix/inputs/<n>/name`

### Output Sensors

* `hdmi_matrix/outputs/<n>/connected`
* `hdmi_matrix/outputs/<n>/resolution`
* `hdmi_matrix/outputs/<n>/audio`
* `hdmi_matrix/outputs/<n>/hdcp`
* `hdmi_matrix/outputs/<n>/name`

---

## Home Assistant Integration

With MQTT discovery enabled, the project publishes **dropdowns** (`select`) and **sensors**.

* `select.hdmi_matrix_output1_source` → choose from input names
* `sensor.hdmi_matrix_input1_connected`, etc.

Entities will appear automatically in HA. Changing the dropdown routes the signal on the matrix.

---

## Quick Start

1. Install Node.js 18+ or use Docker.
2. Clone repo:

   ```bash
   git clone https://github.com/<your-username>/hdmi-matrix-rs232.git
   cd hdmi-matrix-rs232
   ```
3. Plug in matrix via `/dev/ttyUSB0`.
4. Update `public/settings.json`.
5. Run either:

   ```bash
   npm install
   node index.js
   ```

   or

   ```bash
   docker-compose up -d
   ```
6. Open [http://localhost:3000](http://localhost:3000).
7. Check Home Assistant for new entities.

---

## Troubleshooting

* **No response from matrix:** check `/dev/ttyUSB0` exists & user in `dialout` group:
  Check your groups (in docker container or host)
  ```bash
  groups
  ```

  ```bash
  sudo usermod -a -G dialout $USER
  ```

* **HA entities missing:** ensure MQTT discovery is on.
* **EDID fetch fails:** no monitor connected to that output.

---

### Testing With Screen
#### Install `screen`

On Ubuntu/Debian:

```bash
sudo apt install screen
```

---

#### Connect to the Matrix

The matrix uses **9600 baud, 8N1** (8 data bits, no parity, 1 stop bit).

```bash
screen /dev/ttyUSB0 9600
```

* Replace `/dev/ttyUSB0` with the actual port your RS232 → USB adapter is using.

* If you get `Permission denied`, add your user to the `dialout` group:

  ```bash
  sudo usermod -a -G dialout $USER
  ```

  then log out/in.

#### Disconnect Cleanly

Since `screen` captures your terminal, you need to **detach**:

* Press: `Ctrl+A` then `K`, then confirm with `y`.

Failure to kill will leave screen running, preventing connection from node.

#### Test Commands (send from inside `screen`)

All commands must end with a **dot `.` or semicolon `;`**.

* **Check model info**

  ```
  /*Type;
  ```

  → should return model string.

* **Switch input 1 → output 1**

  ```
  01V01.
  ```

* **Switch input 3 → output 5**

  ```
  03V05.
  ```

* **Send input 2 → all outputs**

  ```
  02All.
  ```

* **Turn all outputs off**

  ```
  All$.
  ```

* **Status for one output**

  ```
  Status1.
  ```

* **Status of all routes**

  ```
  Status.
  ```

* **Get EDID from output 8**

  ```
  EDIDG8.
  ```

  (Will dump raw hex...)

---

- If you type a command and nothing happens, make sure you typed the trailing `.` — the matrix won’t respond without it.

---

Judson Hartley 20251002