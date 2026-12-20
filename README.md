![Logo](admin/energenie.png)
# ioBroker.energenie

[![NPM version](https://img.shields.io/npm/v/iobroker.energenie.svg)](https://www.npmjs.com/package/iobroker.energenie)
[![Downloads](https://img.shields.io/npm/dm/iobroker.energenie.svg)](https://www.npmjs.com/package/iobroker.energenie)
![Number of Installations](https://iobroker.live/badges/energenie-installed.svg)
![Current version in stable repository](https://iobroker.live/badges/energenie-stable.svg)

[![NPM](https://nodei.co/npm/iobroker.energenie.png?downloads=true)](https://nodei.co/npm/iobroker.energenie/)

**Tests:** ![Test and Release](https://github.com/nobodyMO/ioBroker.energenie/workflows/Test%20and%20Release/badge.svg)

## enerGenie PMS LAN power socket adapter for ioBroker

This is a simple implementation of an adapter for enerGenie power socket via the native interface (Default port 5000).

* The states `SOCKET_A` … `SOCKET_D` show the switch state of the four sockets.
* Writing a state with `ack=false` switches the socket immediately; the state is acknowledged as soon as the device reports the new state.
* If the device does not switch (it has a dead time of a few seconds after a change), the command stays pending and is repeated with the next poll.
* Requires Node.js >= 18, js-controller >= 5 and admin >= 6.






## Changelog
<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->
### 0.2.0 (2026-12-20)
* (nobodyMO) Rewrite for current Node.js / js-controller: fresh TCP connection per poll, robust TCP framing
* (nobodyMO) Fixed crashes on connection errors and timeouts, no more writes of undefined state values
* (nobodyMO) Switching commands are sent immediately instead of waiting for the next poll
* (nobodyMO) Admin page migrated to jsonConfig, adapter-core 3.x

### 0.1.0 (2022-04-22)
* (nobodyMO) initial release

## License
MIT License

Copyright (c) 2022 Markus Korporal <markus@korporal.de>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.