'use strict';

/*
 * ioBroker adapter for EnerGenie PMS-LAN power sockets (native protocol)
 */

const utils = require('@iobroker/adapter-core');
const net = require('net');
const protocol = require('./lib/protocol');

const SOCKETS = ['SOCKET_A', 'SOCKET_B', 'SOCKET_C', 'SOCKET_D'];
const IO_TIMEOUT = 10000; // device does not answer on wrong password -> timeout is essential
const MIN_POLL = 2000;

/**
 * Small helper that reads exactly n bytes from a socket (TCP may split or merge packets).
 */
class ByteReader {
    /**
     * @param {net.Socket} socket
     */
    constructor(socket) {
        this.buffer = Buffer.alloc(0);
        this.waiter = null;
        this.error = null;
        socket.on('data', (chunk) => {
            this.buffer = Buffer.concat([this.buffer, chunk]);
            this._check();
        });
        socket.on('error', (err) => this._fail(err));
        socket.on('close', () => this._fail(new Error('connection closed by device')));
    }

    _fail(err) {
        if (!this.error) this.error = err;
        if (this.waiter) {
            const w = this.waiter;
            this.waiter = null;
            clearTimeout(w.timer);
            w.reject(this.error);
        }
    }

    _check() {
        if (this.waiter && this.buffer.length >= this.waiter.n) {
            const w = this.waiter;
            this.waiter = null;
            clearTimeout(w.timer);
            const out = this.buffer.subarray(0, w.n);
            this.buffer = this.buffer.subarray(w.n);
            w.resolve(Buffer.from(out));
        }
    }

    /**
     * @param {number} n
     * @param {number} timeout
     * @returns {Promise<Buffer>}
     */
    read(n, timeout) {
        return new Promise((resolve, reject) => {
            if (this.buffer.length >= n) {
                const out = this.buffer.subarray(0, n);
                this.buffer = this.buffer.subarray(n);
                return resolve(Buffer.from(out));
            }
            if (this.error) return reject(this.error);
            const timer = setTimeout(() => {
                this.waiter = null;
                reject(new Error(`timeout waiting for ${n} bytes (wrong password?)`));
            }, timeout);
            this.waiter = { n, resolve, reject, timer };
        });
    }
}

class Energenie extends utils.Adapter {
    /**
     * @param {Partial<utils.AdapterOptions>} [options={}]
     */
    constructor(options) {
        super({
            ...options,
            name: 'energenie',
        });

        this.ip = '';
        this.port = 5000;
        this.pollInterval = 10000;
        this.key = protocol.buildKey('');
        this.pollTimer = null;
        this.commandTimer = null;
        this.polling = false;
        this.repoll = false;
        this.stopped = false;
        this.connected = null;
        this.currentSocket = null;

        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    async onReady() {
        const ip = String(this.config.ipAddress || '').trim();
        const port = parseInt(String(this.config.port), 10) || 5000;
        let poll = parseInt(String(this.config.poll), 10) || 10000;
        if (poll < MIN_POLL) poll = MIN_POLL;

        this.ip = ip;
        this.port = port;
        this.pollInterval = poll;
        this.key = protocol.buildKey(this.config.pass);

        this.log.info(`config ip address: ${ip}, port: ${port}, poll interval: ${poll} ms`);

        for (const id of SOCKETS) {
            await this.setObjectNotExistsAsync(id, {
                type: 'state',
                common: {
                    name: `Switch state of socket ${id.slice(-1)}`,
                    type: 'boolean',
                    role: 'switch',
                    read: true,
                    write: true,
                },
                native: {},
            });
        }

        await this.setConnected(false);

        if (!ip || !net.isIP(ip) && ip.length < 3) {
            this.log.error('No valid IP address / hostname configured - adapter stays idle');
            return;
        }

        this.subscribeStates('SOCKET_*');
        this.schedulePoll(500);
    }

    /**
     * @param {boolean} value
     */
    async setConnected(value) {
        if (this.connected === value) return;
        this.connected = value;
        await this.setStateAsync('info.connection', { val: value, ack: true });
    }

    /**
     * @param {number} delay
     */
    schedulePoll(delay) {
        if (this.stopped) return;
        if (this.pollTimer) clearTimeout(this.pollTimer);
        this.pollTimer = setTimeout(() => {
            this.pollTimer = null;
            this.runPoll();
        }, delay);
    }

    async runPoll() {
        if (this.stopped) return;
        if (this.polling) {
            this.repoll = true;
            return;
        }
        this.polling = true;
        this.repoll = false;
        try {
            await this.pollDevice();
            await this.setConnected(true);
        } catch (e) {
            this.log.warn(`Communication with ${this.ip}:${this.port} failed: ${e && e.message ? e.message : e}`);
            await this.setConnected(false).catch(() => {});
        } finally {
            this.polling = false;
            // a command arrived during the poll -> handle it right away, otherwise normal interval
            this.schedulePoll(this.repoll ? 200 : this.pollInterval);
        }
    }

    /**
     * Opens a fresh TCP connection, performs the handshake and syncs the states.
     */
    async pollDevice() {
        const socket = new net.Socket();
        this.currentSocket = socket;
        const reader = new ByteReader(socket);
        socket.setNoDelay(true);

        try {
            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('connect timeout')), IO_TIMEOUT);
                socket.once('error', (err) => {
                    clearTimeout(timer);
                    reject(err);
                });
                socket.connect(this.port, this.ip, () => {
                    clearTimeout(timer);
                    resolve(undefined);
                });
            });

            this.log.debug('connected, sending start');
            socket.write(protocol.START);

            const task = await reader.read(4, IO_TIMEOUT);
            this.log.debug(`task: ${task.toString('hex')}`);
            socket.write(protocol.solveTask(task, this.key));

            const status = protocol.parseStatus(await reader.read(4, IO_TIMEOUT), task, this.key);
            this.log.debug(`status: ${JSON.stringify(status)}`);
            this.checkStatus(status);

            // determine pending commands (ack=false) and update states that changed on the device
            /** @type {(boolean|null)[]} */
            const wanted = [null, null, null, null];
            let hasCommand = false;
            for (let i = 0; i < 4; i++) {
                const devVal = status.states[i];
                if (devVal === null) continue;
                const st = await this.getStateAsync(SOCKETS[i]);
                if (st && st.ack === false && st.val !== null && st.val !== undefined) {
                    const target = this.toBool(st.val);
                    if (target !== devVal) {
                        wanted[i] = target;
                        hasCommand = true;
                        continue;
                    }
                }
                if (!st || st.ack === false || st.val !== devVal) {
                    await this.setStateAsync(SOCKETS[i], { val: devVal, ack: true });
                }
            }

            if (hasCommand) {
                this.log.debug(`sending control: ${JSON.stringify(wanted)}`);
                socket.write(protocol.buildControl(wanted, task, this.key));
                const after = protocol.parseStatus(await reader.read(4, IO_TIMEOUT), task, this.key);
                this.log.debug(`status after control: ${JSON.stringify(after)}`);
                this.checkStatus(after);
                for (let i = 0; i < 4; i++) {
                    if (wanted[i] === null || after.states[i] === null) continue;
                    if (after.states[i] === wanted[i]) {
                        await this.setStateAsync(SOCKETS[i], { val: after.states[i], ack: true });
                    } else {
                        this.log.info(`${SOCKETS[i]} not switched yet (device busy?), retrying with next poll`);
                    }
                }
            }
        } finally {
            this.currentSocket = null;
            socket.removeAllListeners('data');
            socket.on('error', () => {}); // ignore late errors (e.g. ECONNRESET) after we are done
            socket.end();
            socket.destroy();
        }
    }

    /**
     * Warns if the status could not be decoded (usually wrong password)
     * @param {{states: (boolean|null)[], raw: number[]}} status
     */
    checkStatus(status) {
        if (status.states.every((s) => s === null)) {
            throw new Error(`unknown status codes ${status.raw.map((r) => '0x' + r.toString(16)).join(',')} - wrong password?`);
        }
    }

    /**
     * @param {any} val
     * @returns {boolean}
     */
    toBool(val) {
        if (typeof val === 'string') return val === 'true' || val === '1' || val.toLowerCase() === 'on';
        return !!val;
    }

    /**
     * @param {string} id
     * @param {ioBroker.State | null | undefined} state
     */
    onStateChange(id, state) {
        if (!state) return;
        this.log.debug(`state ${id} changed: ${state.val} (ack = ${state.ack})`);
        if (!state.ack) {
            // collect several commands for a short moment, then poll
            if (this.commandTimer) clearTimeout(this.commandTimer);
            this.commandTimer = setTimeout(() => {
                this.commandTimer = null;
                if (this.polling) this.repoll = true;
                else this.schedulePoll(0);
            }, 300);
        }
    }

    /**
     * @param {() => void} callback
     */
    onUnload(callback) {
        try {
            this.stopped = true;
            if (this.pollTimer) clearTimeout(this.pollTimer);
            if (this.commandTimer) clearTimeout(this.commandTimer);
            if (this.currentSocket) this.currentSocket.destroy();
            callback();
        } catch (e) {
            callback();
        }
    }
}

if (require.main !== module) {
    /**
     * @param {Partial<utils.AdapterOptions>} [options={}]
     */
    module.exports = (options) => new Energenie(options);
    module.exports.Energenie = Energenie; // for unit tests
} else {
    new Energenie();
}
