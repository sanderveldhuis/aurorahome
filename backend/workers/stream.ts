/*
 * Streams the frontend to connected clients (displays) via WebSocket.
 * Intentionally as worker and not via the live WebSocket as this might take significant CPU and network resources.
 *
 * Usage example in a browser environment:
 * const ws = new WebSocket('http://localhost:13004/');
 * ws.onmessage = (data) => {
 *   var img = document.createElement('img');
 *   img.src = URL.createObjectURL(event.data);
 *   document.body.innerHTML = '';
 *   document.body.appendChild(img);
 * };
 */
'glc service';

import {
  glconfig,
  log
} from 'glidelite/backend';
import puppeteer, {
  type Browser,
  type Page
} from 'puppeteer-core';
import sharp from 'sharp';
import {
  type ServerOptions,
  WebSocket,
  WebSocketServer
} from 'ws';

/**
 * Streams the frontend to connected clients (displays) via WebSocket.
 */
class Stream {
  _server: WebSocketServer | undefined;
  _browser: Browser | undefined;
  _page: Page | undefined;
  _timer: NodeJS.Timeout | undefined;
  _isCapturing = false;

  /**
   * Starts streaming the frontend via WebSocket.
   */
  async start(): Promise<void> {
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
    const options: ServerOptions & { closeTimeout: number; } = { port, closeTimeout, perMessageDeflate: false };
    this._server = new WebSocketServer(options);

    // Handle client connections
    this._server.on('connection', ws => {
      this._handleConnection(ws);
    });

    // Start sending frames at regular intervals to all connected clients
    this._timer = setInterval(async () => {
      this._sendFrame();
    }, interval);

    log.stream.info(`Started WebSocket server on port '${port}' with headless Chromium at '${homepage}'`);
  }

  /**
   * Stops the stream.
   * @details the stream should not be used anymore after being stopped
   */
  stop(): void {
    // Stop timer
    clearInterval(this._timer);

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
  _handleConnection(ws: WebSocket): void {
    log.stream.info(`Client connected (${this._server?.clients.size})`);

    ws.on('close', () => log.stream.info(`Client disconnected (${this._server?.clients.size})`));
    ws.on('error', err => log.stream.error('Unexpected error in client:', err instanceof Error ? err.message : 'unknown error'));
    ws.on('message', async message => {
      try {
        const data = JSON.parse(message.toString());
        if (
          'type' in data && data.type === 'click' &&
          'x' in data && typeof data.x === 'number' &&
          'y' in data && typeof data.y === 'number'
        ) {
          log.stream.debug(`Touch received at (${data.x}, ${data.y})`);
          await this._page?.mouse.click(data.x, data.y);
        }
      }
      catch (err) {
        log.stream.error('Invalid message from client:', err instanceof Error ? err.message : 'unknown error');
      }
    });
  }

  /**
   * Sends a frame to all connected clients.
   * @returns A promise that resolves when the frame has been sent to all clients
   */
  async _sendFrame(): Promise<void> {
    const quality = glconfig.stream.jpegQuality ?? 80;
    if (this._server?.clients.size === 0 || this._isCapturing) return;
    this._isCapturing = true;

    try {
      // Capture screenshot as a binary JPEG buffer
      let jpegBuffer: Buffer | Uint8Array | undefined;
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
      if (!jpegBuffer) return;

      // Send binary JPEG frame to all connected displays. Skip a display that is still
      // receiving the previous frame, so a slow network doesn't build up a growing delay.
      this._server?.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN && client.bufferedAmount === 0) {
          client.send(jpegBuffer);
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
