/*
 * Streams the frontend to connected clients (displays) via WebSocket.
 * Intentionally as worker and not via the live WebSocket as this might take significant CPU and network resources.
 *
 * Usage example in a browser environment:
 * const ws = new WebSocket('http://localhost:9004/');
 * ws.onmessage = async (event) => {
 *   try {
 *     // Handle configuration update
 *     const json = JSON.parse(await event.data.text());
 *     console.log('Config:', json);
 *     ws.send('{"type":"config","ack":1}');
 *   } catch {
 *     // Handle frame
 *     var img = document.createElement('img');
 *     img.src = URL.createObjectURL(event.data);
 *     document.body.innerHTML = '';
 *     document.body.appendChild(img);
 *   }
 * };
 */
'glc service';
import { glconfig, log } from 'glidelite/backend';
import puppeteer, {} from 'puppeteer-core';
import sharp from 'sharp';
import { WebSocket, WebSocketServer } from 'ws';
/**
 * Streams the frontend to connected clients (displays) via WebSocket.
 */
class Stream {
    _server;
    _clients = new WeakMap();
    _browser;
    _page;
    _configTimer;
    _frameTimer;
    _isCapturing = false;
    /**
     * Starts streaming the frontend via WebSocket.
     */
    async start() {
        const homepage = glconfig.homepage ?? 'http://localhost:5173/';
        const port = glconfig.ports.stream ?? 9004;
        const interval = glconfig.stream.intervalMs ?? 1000;
        const width = glconfig.stream.displayWidth ?? 1024;
        const height = glconfig.stream.displayHeight ?? 768;
        const closeTimeout = glconfig.stream.closeTimeoutMs ?? 5000;
        const chromium = glconfig.stream.chromiumPath ?? (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : '/usr/bin/chromium');
        // Launch headless Chromium browser
        this._browser = await puppeteer.launch({
            executablePath: chromium,
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-gpu'
            ]
        });
        // Load a new page in the Chromium browser with the resolution matching the display
        this._page = await this._browser.newPage();
        await this._page.setViewport({ width, height, deviceScaleFactor: 1 });
        await this._page.goto(homepage, { waitUntil: 'load' });
        // No compression to prevent compression bombs and compression side channel attacks
        // The `closeTimeout` option is supported by `ws` but not yet by `@types/ws`
        const options = { port, closeTimeout, perMessageDeflate: false };
        this._server = new WebSocketServer(options);
        // Handle client connections
        this._server.on('connection', ws => {
            this._handleConnection(ws);
        });
        // Start sending at regular intervals to all connected clients
        this._configTimer = setInterval(async () => {
            this._sendConfig();
        }, 1000);
        this._frameTimer = setInterval(async () => {
            this._sendFrame();
        }, interval);
        log.stream.info(`Started WebSocket server on port '${port}' with headless Chromium at '${homepage}'`);
    }
    /**
     * Stops the stream.
     * @details the stream should not be used anymore after being stopped
     */
    stop() {
        // Stop timers
        clearInterval(this._frameTimer);
        clearInterval(this._configTimer);
        // Close clients and server
        this._server?.clients.forEach(client => {
            client.close();
        });
        this._server?.close();
        // Close headless Chromium browser
        this._page?.close();
        this._browser?.close();
        log.stream.info('Stopped');
    }
    /**
     * Handles a new WebSocket connection from a client.
     * @param ws The WebSocket connection
     */
    _handleConnection(ws) {
        log.stream.info(`Client connected (${this._server?.clients.size})`);
        // Register handlers
        ws.on('close', () => {
            log.stream.info(`Client disconnected (${this._server?.clients.size})`);
            this._clients.delete(ws);
        });
        ws.on('error', err => {
            log.stream.error('Unexpected error in client:', err instanceof Error ? err.message : 'unknown error');
            this._clients.delete(ws);
        });
        ws.on('message', async (message) => {
            try {
                const data = JSON.parse(message.toString());
                if ('type' in data && data.type === 'click' &&
                    'x' in data && typeof data.x === 'number' &&
                    'y' in data && typeof data.y === 'number') {
                    log.stream.debug(`Touch received at (${data.x}, ${data.y})`);
                    await this._page?.mouse.click(data.x, data.y);
                }
                else if ('type' in data && data.type === 'config' &&
                    'ack' in data && data.ack === 1) {
                    log.stream.debug('Config acknowledgment received');
                    this._clients.get(ws).sendConfig = false;
                    this._clients.get(ws).sendFrames = true;
                }
            }
            catch (err) {
                log.stream.error('Invalid message from client:', err instanceof Error ? err.message : 'unknown error');
            }
        });
        // Enable sending configuration updates to the client
        this._clients.set(ws, { sendConfig: true, sendFrames: false });
    }
    /**
     * Sends a configuration updates to all connected clients.
     * @returns A promise that resolves when the frame has been sent to all clients
     */
    async _sendConfig() {
        // Send configuration updates to all connected displays. Skip a display that already acknowledged the configuration
        this._server?.clients.forEach(client => {
            if (client.readyState === WebSocket.OPEN && client.bufferedAmount === 0 && this._clients.get(client)?.sendConfig) {
                // TODO: get config value via IPC from configuration manager, when updating this value ensure to keep the sendFrame on true
                client.send('{"type":"config","brightness":50}', { binary: true });
            }
        });
    }
    /**
     * Sends a frame to all connected clients.
     * @returns A promise that resolves when the frame has been sent to all clients
     */
    async _sendFrame() {
        const quality = glconfig.stream.jpegQuality ?? 80;
        if (this._server?.clients.size === 0 || this._isCapturing)
            return;
        this._isCapturing = true;
        try {
            // Capture screenshot as a binary JPEG buffer
            let jpegBuffer;
            try {
                const pngBuffer = await this._page?.screenshot({ type: 'png' });
                jpegBuffer = await sharp(pngBuffer)
                    .jpeg({ quality, optimiseCoding: false, chromaSubsampling: '4:4:4', mozjpeg: false })
                    .toBuffer();
            }
            catch (err) {
                log.stream.error('Re-encoding with sharp failed, falling back to Chromium JPEG:', err instanceof Error ? err.message : 'unknown error');
                jpegBuffer = await this._page?.screenshot({ type: 'jpeg', quality });
            }
            if (!jpegBuffer)
                return;
            // Send binary JPEG frame to all connected displays. Skip a display that is still
            // receiving the previous frame, so a slow network doesn't build up a growing delay.
            this._server?.clients.forEach(client => {
                if (client.readyState === WebSocket.OPEN && client.bufferedAmount === 0 && this._clients.get(client)?.sendFrames) {
                    client.send(jpegBuffer, { binary: true });
                }
            });
        }
        catch (err) {
            log.stream.error('Frame capture error:', err instanceof Error ? err.message : 'unknown error');
        }
        finally {
            this._isCapturing = false;
        }
    }
}
// Construct the stream and handle graceful/error shutdown
const stream = new Stream();
process.on('SIGINT', () => {
    stream.stop();
});
stream.start().catch(err => {
    log.stream.error('Unexpected error during startup:', err instanceof Error ? err.message : 'unknown error');
    stream.stop();
});
