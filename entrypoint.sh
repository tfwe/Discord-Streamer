#!/bin/bash

# Clean up any dead locks from previous container restarts
rm -rf /tmp/.X* /tmp/pulse-* ~/.config/pulse/* 2>/dev/null || true

echo "Starting Xvfb on :99..."
Xvfb :99 -screen 0 1280x720x24 -ac > /dev/null 2>&1 &
export DISPLAY=:99

echo "Booting PulseAudio..."
export XDG_RUNTIME_DIR=/tmp/pulse-runtime
mkdir -p $XDG_RUNTIME_DIR
chmod 700 $XDG_RUNTIME_DIR

pulseaudio -D --exit-idle-time=-1 > /dev/null 2>&1
sleep 2

# Nuke the power-saving module so PulseAudio never sleeps during a stream buffer
pactl unload-module module-suspend-on-idle > /dev/null 2>&1 || true

pactl load-module module-null-sink sink_name=BotSink format=s16le rate=48000 channels=2 > /dev/null 2>&1
pactl set-default-sink BotSink
pactl set-sink-mute BotSink 0
pactl set-sink-volume BotSink 100%

export PULSE_SINK=BotSink

echo "Firing up the bot..."
# Force Node to keep 4GB of RAM active to stop Garbage Collection micro-stutters
node --max-old-space-size=4096 --env-file=.env index.js
node --env-file=.env index.js