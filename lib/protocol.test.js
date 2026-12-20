'use strict';

/* Tests protocol + adapter poll logic against a simulated EnerGenie device */

const { expect } = require('chai');
const net = require('net');
const crypto = require('crypto');
const protocol = require('./protocol');
// adapter-core needs a running js-controller -> replace it by a minimal stub for unit tests
const coreId = require.resolve('@iobroker/adapter-core');
// @ts-ignore
require.cache[coreId] = { id: coreId, filename: coreId, loaded: true, exports: { Adapter: class {} } };
const { Energenie } = require('../main.js');

/**
 * Simulated device. states in order A..D, codes from protocol 2.1
 */
function createDevice(pass, initial, opts = {}) {
    const key = protocol.buildKey(pass);
    const dev = { states: initial.slice(), controls: 0, busy: !!opts.busy };
    dev.server = net.createServer((sock) => {
        let step = 0;
        let task;
        let buf = Buffer.alloc(0);
        const send = (b) => {
            if (opts.fragment) {
                // send byte by byte to test framing
                b.forEach((x, i) => setTimeout(() => sock.write(Buffer.from([x])), i * 5));
            } else sock.write(b);
        };
        const status = () => {
            const out = Buffer.alloc(4);
            for (let i = 0; i < 4; i++) out[3 - i] = protocol.encryptByte(dev.states[i] ? 0x41 : 0x82, task, key);
            return out;
        };
        sock.on('data', (d) => {
            buf = Buffer.concat([buf, d]);
            if (step === 0 && buf.length >= 1) {
                buf = buf.subarray(1);
                task = crypto.randomBytes(4);
                step = 1;
                send(task);
            }
            if (step === 1 && buf.length >= 4) {
                const resp = buf.subarray(0, 4);
                buf = buf.subarray(4);
                if (!resp.equals(protocol.solveTask(task, key))) return; // real device stays silent
                step = 2;
                send(status());
            }
            if (step === 2 && buf.length >= 4) {
                const ctrl = buf.subarray(0, 4);
                buf = buf.subarray(4);
                dev.controls++;
                for (let i = 0; i < 4; i++) {
                    const v = protocol.decryptByte(ctrl[3 - i], task, key);
                    if (!dev.busy && v === protocol.CTRL_ON) dev.states[i] = true;
                    if (!dev.busy && v === protocol.CTRL_OFF) dev.states[i] = false;
                }
                step = 3;
                send(status());
            }
        });
        sock.on('error', () => {});
    });
    return new Promise((resolve) => dev.server.listen(0, '127.0.0.1', () => {
        dev.port = dev.server.address().port;
        resolve(dev);
    }));
}

function createAdapter(port, pass, states) {
    const a = Object.create(Energenie.prototype);
    a.ip = '127.0.0.1';
    a.port = port;
    a.key = protocol.buildKey(pass);
    a.store = states;
    a.log = { debug() {}, info() {}, warn() {}, error() {} };
    a.getStateAsync = async (id) => a.store[id] || null;
    a.setStateAsync = async (id, st) => {
        if (st.val === undefined || st.val === null) throw new Error('invalid value for ' + id);
        a.store[id] = { ...st };
    };
    return a;
}

describe('EnerGenie protocol', () => {
    it('control and status encoding are inverse', () => {
        const key = protocol.buildKey('1');
        const task = [1, 2, 3, 4];
        const c = protocol.buildControl([true, false, null, true], task, key);
        const dec = [3, 2, 1, 0].map((i) => protocol.decryptByte(c[i], task, key));
        expect(dec).to.deep.equal([1, 2, 4, 1]);
    });

    for (const fragment of [false, true]) {
        it(`reads states from device${fragment ? ' (fragmented TCP)' : ''}`, async () => {
            const dev = await createDevice('geheim', [true, false, true, false], { fragment });
            const a = createAdapter(dev.port, 'geheim', {});
            await a.pollDevice();
            dev.server.close();
            expect(a.store.SOCKET_A).to.deep.equal({ val: true, ack: true });
            expect(a.store.SOCKET_B).to.deep.equal({ val: false, ack: true });
            expect(a.store.SOCKET_C).to.deep.equal({ val: true, ack: true });
            expect(a.store.SOCKET_D).to.deep.equal({ val: false, ack: true });
            expect(dev.controls).to.equal(0);
        });
    }

    it('switches sockets with ack=false commands', async () => {
        const dev = await createDevice('geheim', [false, false, true, true]);
        const a = createAdapter(dev.port, 'geheim', {
            SOCKET_A: { val: true, ack: false },
            SOCKET_B: { val: false, ack: true },
            SOCKET_C: { val: true, ack: false }, // already on -> only ack
            SOCKET_D: { val: false, ack: false },
        });
        await a.pollDevice();
        dev.server.close();
        expect(dev.states).to.deep.equal([true, false, true, false]);
        expect(dev.controls).to.equal(1);
        for (const id of ['SOCKET_A', 'SOCKET_B', 'SOCKET_C', 'SOCKET_D']) expect(a.store[id].ack).to.equal(true);
        expect(a.store.SOCKET_A.val).to.equal(true);
        expect(a.store.SOCKET_D.val).to.equal(false);
    });

    it('keeps command pending when device does not switch', async () => {
        const dev = await createDevice('geheim', [false, false, false, false], { busy: true });
        const a = createAdapter(dev.port, 'geheim', { SOCKET_A: { val: true, ack: false } });
        await a.pollDevice();
        dev.server.close();
        expect(a.store.SOCKET_A).to.deep.equal({ val: true, ack: false });
    });

    it('fails with timeout on wrong password', async function () {
        this.timeout(15000);
        const dev = await createDevice('geheim', [false, false, false, false]);
        const a = createAdapter(dev.port, 'falsch', {});
        let err;
        try {
            await a.pollDevice();
        } catch (e) {
            err = e;
        }
        dev.server.close();
        expect(err).to.be.an('error');
        expect(err.message).to.match(/timeout/);
    });

    it('fails cleanly when device is unreachable', async () => {
        const a = createAdapter(1, 'x', {});
        let err;
        try {
            await a.pollDevice();
        } catch (e) {
            err = e;
        }
        expect(err).to.be.an('error');
    });
});
