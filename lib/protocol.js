'use strict';

/**
 * EnerGenie PMS-LAN / EG-PM2-LAN / PMS2-WLAN native protocol (TCP, default port 5000).
 *
 * Sequence:
 *   client -> device : 0x11                      (start)
 *   device -> client : 4 byte task (challenge)
 *   client -> device : 4 byte response
 *   device -> client : 4 byte encrypted status   (socket D..A)
 *   client -> device : 4 byte encrypted control  (optional)
 *   device -> client : 4 byte encrypted status   (after control)
 */

const START = Buffer.from([0x11]);

const CTRL_ON = 0x01;
const CTRL_OFF = 0x02;
const CTRL_NO_CHANGE = 0x04;

/** Status codes reported by the different firmware versions */
const STATUS_CODES = {
    0x11: true, // protocol 2.0
    0x22: false, // protocol 2.0
    0x41: true, // protocol 2.1
    0x82: false, // protocol 2.1
    0x51: true, // WLAN version
    0x92: false, // WLAN version
};

/**
 * Builds the 8 byte key from the password (padded with blanks).
 * @param {string} pass
 * @returns {number[]}
 */
function buildKey(pass) {
    const key = [32, 32, 32, 32, 32, 32, 32, 32];
    const p = String(pass || '');
    for (let i = 0; i < Math.min(p.length, 8); i++) {
        key[i] = p.charCodeAt(i) & 0xff;
    }
    return key;
}

/**
 * Calculates the answer for the challenge sent by the device.
 * @param {Buffer|number[]} task 4 byte task
 * @param {number[]} key
 * @returns {Buffer}
 */
function solveTask(task, key) {
    const r0 = (((task[0] ^ key[2]) * key[0]) ^ (key[6] | (key[4] << 8)) ^ task[2]) & 0xffff;
    const r1 = (((task[1] ^ key[3]) * key[1]) ^ (key[7] | (key[5] << 8)) ^ task[3]) & 0xffff;
    return Buffer.from([r0 & 0xff, r0 >> 8, r1 & 0xff, r1 >> 8]);
}

/**
 * Decrypts one status/control byte.
 * @param {number} b
 * @param {Buffer|number[]} task
 * @param {number[]} key
 * @returns {number}
 */
function decryptByte(b, task, key) {
    return ((((b - key[1]) ^ key[0]) - task[3]) ^ task[2]) & 0xff;
}

/**
 * Encrypts one status/control byte.
 * @param {number} v
 * @param {Buffer|number[]} task
 * @param {number[]} key
 * @returns {number}
 */
function encryptByte(v, task, key) {
    return ((((v ^ task[2]) + task[3]) ^ key[0]) + key[1]) & 0xff;
}

/**
 * Decodes the status telegram.
 * @param {Buffer|number[]} data 4 byte status
 * @param {Buffer|number[]} task
 * @param {number[]} key
 * @returns {{states: (boolean|null)[], raw: number[]}} states in order A, B, C, D; null = unknown code
 */
function parseStatus(data, task, key) {
    const states = [null, null, null, null];
    const raw = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
        const stat = decryptByte(data[i], task, key);
        raw[3 - i] = stat;
        states[3 - i] = Object.prototype.hasOwnProperty.call(STATUS_CODES, stat) ? STATUS_CODES[stat] : null;
    }
    return { states, raw };
}

/**
 * Builds the control telegram.
 * @param {(boolean|null|undefined)[]} wanted target states in order A, B, C, D; null/undefined = no change
 * @param {Buffer|number[]} task
 * @param {number[]} key
 * @returns {Buffer}
 */
function buildControl(wanted, task, key) {
    const out = Buffer.alloc(4);
    for (let i = 0; i < 4; i++) {
        const w = wanted[i];
        const val = w === true ? CTRL_ON : w === false ? CTRL_OFF : CTRL_NO_CHANGE;
        out[3 - i] = encryptByte(val, task, key);
    }
    return out;
}

module.exports = {
    START,
    CTRL_ON,
    CTRL_OFF,
    CTRL_NO_CHANGE,
    STATUS_CODES,
    buildKey,
    solveTask,
    decryptByte,
    encryptByte,
    parseStatus,
    buildControl,
};
