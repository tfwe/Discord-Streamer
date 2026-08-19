FROM node:22-bookworm

# Explicitly tell the container to use all Nvidia capabilities
ENV NVIDIA_VISIBLE_DEVICES=all
ENV NVIDIA_DRIVER_CAPABILITIES=all

RUN apt-get update && apt-get install -y \
    xvfb \
    pulseaudio \
    chromium \
    ffmpeg \
    dumb-init \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Node modules first for caching
COPY package*.json ./
RUN npm install

# Copy the rest of your code
COPY --chown=node:node . .
RUN chmod +x entrypoint.sh
RUN echo "default-sample-rate = 48000\ndefault-sample-channels = 2\ndefault-sample-format = s16le\nrealtime-scheduling = no\ndaemonize = no" > /etc/pulse/daemon.conf
USER node

ENTRYPOINT ["/usr/bin/dumb-init", "--"]
CMD ["./entrypoint.sh"]