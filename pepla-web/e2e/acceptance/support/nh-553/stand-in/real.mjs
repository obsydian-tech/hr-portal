/** NH-553: Node's own ways out, taken before support/nh-528/stand-in/apple.mjs closes them. Only google.mjs uses them, and only to reach this machine. */
const net = process.getBuiltinModule('node:net');
export const connect = net.Socket.prototype.connect;
export const fetch = globalThis.fetch;
