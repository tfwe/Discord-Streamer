import { Client } from 'discord.js-selfbot-v13';
import { Streamer, playStream } from '@dank074/discord-video-stream';
import puppeteer from 'puppeteer-core';
import { execSync } from 'child_process';
import { readFileSync, createReadStream } from 'fs';
import ffmpeg from 'fluent-ffmpeg';

const TOKEN = process.env.DISCORD_TOKEN;
const GUILD_ID = process.env.SERVER_ID;
const VOICE_CHANNEL_ID = process.env.VOICE_CHANNEL_ID;

if (!TOKEN || !GUILD_ID || !VOICE_CHANNEL_ID) {
    console.error("FATAL: Missing credentials. Check your .env file.");
    process.exit(1);
}

const client = new Client();
const streamer = new Streamer(client);

// Track current instances so we can murder them cleanly
let activeBrowser = null;
let activeFfmpeg = null;
let activeInterval = null;
let restartTimer = null;
let activeStream = null; // Track the read stream for clean destructions

async function startStreamPipeline() {
    console.log('--- Initializing Stream Pipeline ---');

    // 1. Clean up old instances if we are restarting
    if (restartTimer) clearTimeout(restartTimer);
    if (activeInterval) clearInterval(activeInterval);

    if (activeStream) {
        try { activeStream.destroy(); } catch (e) {}
        activeStream = null;
    }
    
    // Attempt to gracefully stop any currently broadcasting stream
    try { streamer.stopStream(); } catch (e) {}
    
    if (activeFfmpeg) {
        activeFfmpeg.kill('SIGKILL');
        activeFfmpeg = null;
    }
    
    if (activeBrowser) {
        await activeBrowser.close().catch(() => {});
        activeBrowser = null;
    }

    try {
        const chromiumPath = execSync('which chromium').toString().trim();
        const pulseMonitor = 'BotSink.monitor';
        
        activeBrowser = await puppeteer.launch({
            headless: false,
            executablePath: chromiumPath,
            ignoreDefaultArgs: ['--enable-automation'],
            args: [
                '--window-size=1280,720',
                '--window-position=0,0',
                '--display=:99',
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--kiosk',
                '--autoplay-policy=no-user-gesture-required',
                '--disable-web-security',
                '--disable-features=IsolateOrigins,site-per-process,AudioServiceOutOfProcess',
                '--disable-background-media-suspend', '--disable-renderer-backgrounding'
            ]
        });

        const page = await activeBrowser.newPage();
        await page.setViewport({ width: 1280, height: 720 });
        
        activeBrowser.on('targetcreated', async (target) => {
            if (target.type() === 'page') {
                const newPage = await target.page();
                if (newPage && newPage !== page) {
                    await newPage.close();
                }
            }
        });

        const rawHTML = readFileSync('./stream.html', 'utf8');
        await page.setContent(rawHTML, { waitUntil: 'networkidle2' });
        console.log('Waiting 7 seconds for video player to fully load...');
        await new Promise(r => setTimeout(r, 7000));

        activeInterval = setInterval(async () => {
            for (const frame of page.frames()) {
                try {
                    await frame.evaluate(() => {
                        document.querySelectorAll('div').forEach(div => {
                            if (div.innerText && (div.innerText.includes('STOP ADS') || div.innerText.includes('Chrome Web Store'))) {
                                div.remove();
                            }
                        });
                        
                        document.querySelectorAll('*').forEach(el => {
                            const style = window.getComputedStyle(el);
                            if (parseInt(style.zIndex) > 999 && el.tagName !== 'VIDEO') {
                                el.style.display = 'none';
                            }
                        });
                        
                        document.querySelectorAll('video').forEach(v => {
                            if (v.muted || v.volume < 1) {
                                v.muted = false;
                                v.volume = 1.0;
                                v.dispatchEvent(new Event('volumechange', { bubbles: true }));
                            }
                        });
                        
                        document.querySelectorAll('.jw-icon-volume.jw-off, .media-control-button[data-volume][data-muted="true"]').forEach(btn => btn.click());
                    });
                } catch (e) {
                    // Ignore context errors
                }
            }
        }, 1000);

        for (let i = 0; i < 6; i++) {
            await page.mouse.click(640, 360);
            await new Promise(r => setTimeout(r, 1000));
        }

        console.log('Creating Linux FIFO pipe...');
        try { execSync('rm -f /tmp/stream.nut'); } catch (e) {}
        execSync('mkfifo /tmp/stream.nut');
        
        console.log('Spawning raw FFmpeg pipeline...');

        activeFfmpeg = ffmpeg()
            .input(':99.0')
            .inputFormat('x11grab')
            .inputOptions([
                '-use_wallclock_as_timestamps 1',
                '-thread_queue_size 8192', 
                '-draw_mouse 0',
                '-framerate 30',
                '-video_size 1280x720'
            ])
            .input(pulseMonitor)
            .inputFormat('pulse')
            .inputOptions([
                '-use_wallclock_as_timestamps 1',
                '-thread_queue_size 8192' 
            ])
            .output('/tmp/stream.nut')
            .outputFormat('nut')
            .outputOptions([
                '-map 0:v:0',
                '-map 1:a:0',
                '-c:v h264_nvenc',
                '-preset p2',
                '-tune ull',
                '-pix_fmt yuv420p',
                '-profile:v baseline',
                '-g 30',
                '-r 30',
                '-fps_mode cfr',
                '-maxrate 2500k',
                '-bufsize 1000k',
                '-c:a libopus',
                '-b:a 128k',
                '-ar 48000',
                '-ac 2',
                '-af aresample=async=1:min_hard_comp=0.010000:first_pts=0,apad,silencedetect=noise=-45dB:d=10',
                '-muxdelay 0',
                '-flush_packets 1',
                '-max_muxing_queue_size 1024',
                '-fflags +genpts+nobuffer',
                '-flags low_delay'
            ]);

        activeFfmpeg.on('stderr', (stderrLine) => {
            if (stderrLine.includes('silence_start')) {
                console.log('10 seconds of dead silence detected. Nuking pipeline...');
                startStreamPipeline();
                return;
            }
            
            const desyncTriggers = [
                'Past duration too large',
                'Non-monotonous DTS',
                'Queue input is backward in time',
                'Application provided invalid, non monotonically increasing dts'
            ];
            
            if (desyncTriggers.some(trigger => stderrLine.includes(trigger))) {
                console.log(`Timeline shattered. Demon voice imminent. Trigger: ${stderrLine.trim()}`);
                console.log('Nuking and restarting pipeline...');
                startStreamPipeline();
            }
        });

        activeFfmpeg.on('error', (err) => {
            if (!err.message.includes('SIGKILL')) {
                console.error('FFmpeg threw an error:', err);
            }
        });
        
        activeFfmpeg.run();

        // Restart switch logic kept commented as original
        // restartTimer = setTimeout(() => { ... }, 10 * 60 * 1000);

        console.log('Sending WebRTC packets...');
        
        // FIX: Wrap the FIFO string in a native ReadStream so the library can properly .destroy() it
        activeStream = createReadStream('/tmp/stream.nut');
        
        await playStream(activeStream, streamer, { 
            type: 'go-live',
            hwAccel: true 
        });

    } catch (error) {
        console.error('Pipeline error:', error);
        console.log("Attempting to recover in 5 seconds...");
        setTimeout(startStreamPipeline, 5000);
    }
}

client.on('ready', async () => {
    console.log(`Logged in as ${client.user.tag}.`);
    try {
        await streamer.joinVoice(GUILD_ID, VOICE_CHANNEL_ID, {
            selfDeaf: false,
            selfMute: false,
            selfVideo: false
        });
        console.log('Joined voice channel.');
        startStreamPipeline();
    } catch (error) {
        console.error('Fatal error joining voice:', error);
    }
});

client.login(TOKEN);