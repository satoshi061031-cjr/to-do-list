// Only the process that owns the socket can announce its address. Keep IPC out of
// the production entry point, including shutdown if a test worker is interrupted.
process.once('disconnect', () => process.exit(0));
const server = require('../server/index');
server.once('error', error => process.send({ error: error.code || 'LISTEN_FAILED' }));
server.once('listening', () => {
  const { address, port } = server.address();
  if (process.argv.includes('--local-mcp')) process.env.MCP_PUBLIC_URL = `http://${address}:${port}`;
  process.send({ address, port });
});
