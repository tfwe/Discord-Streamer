# Discord Video Stream Selfbot

This project is a containerized Node.js application that runs a Discord selfbot to broadcast a specific webpage's video and audio directly into a Discord voice channel.

## Features
* **Automated Browser Streaming**: Utilizes Puppeteer and Chromium to load a web stream full-screen.
* **Headless Media Pipeline**: Captures video and audio using Xvfb (virtual display) and PulseAudio (virtual audio sink). 
* **Hardware-Accelerated Encoding**: Pipes raw data via Linux FIFO into FFmpeg, configured to use NVIDIA's NVENC (`h264_nvenc`) for high-performance encoding.
* **VPN Routing**: Forces all selfbot traffic through a Private Internet Access (PIA) WireGuard VPN container to manage geographic routing and prevent UDP packet fragmentation.
* **Auto-Recovery**: Continuously monitors the FFmpeg process for timeline desyncs or extended silence, automatically nuking and restarting the pipeline to recover from errors.
* **Active UI Blocking**: Injects JavaScript on an interval to actively remove pop-up ads, hide overlapping UI elements, and force video elements to unmute.

## Prerequisites
* Docker and Docker Compose.
* NVIDIA Container Toolkit enabled (requires a host with an NVIDIA GPU).
* A Private Internet Access (PIA) VPN account.

## Setup and Configuration

1. **Environment Variables**: Create a `.env` file in the root of the project directory. The application now requires both your Discord credentials and your PIA VPN credentials to run:
   ```env
   DISCORD_TOKEN=your_discord_account_token
   SERVER_ID=the_target_server_id
   VOICE_CHANNEL_ID=the_target_voice_channel_id
   
   # PIA VPN Credentials
   PIA_USER=pia_username
   PIA_PASS=pia_password
   ```

2. **VPN Configuration**: The `docker-compose.yml` is configured to automatically pull your VPN credentials from the `.env` file. If you need to change the VPN region, adjust the `LOC` variable directly in the compose file.

3. **Target Stream**: Modify the `src` attribute of the `iframe` inside `stream.html` to point to the media player or webpage you want to stream.

## Running the Application

Start the application using Docker Compose:

```bash
docker compose up -d
```

### How it works
Docker Compose will bring up the VPN container first. Once healthy, the `selfbot` container will start, sharing the VPN's network namespace (`network_mode: "service:vpn"`). 

The `entrypoint.sh` script handles the necessary environment setup before running the bot:
* Cleans up any dead X11 or PulseAudio locks from previous runs.
* Starts the Xvfb virtual display on port `:99`.
* Boots PulseAudio, disables the power-saving suspension module, and creates a dummy audio sink (`BotSink`).
* Launches the Node application, forcing 4GB of RAM allocation to minimize garbage collection micro-stutters.****
