#!/usr/bin/env node
/** `ferreto-editor`: the MCP server on stdio. `ferreto-editor open <video>` opens the editor without Claude. */

export {};

// Standard output belongs to the protocol: one stray log line there ends the session.
console.log = console.info = console.debug = console.error;
// Remotion's download of its browser can fail outside any call we wait for. That must not end the session.
process.on("unhandledRejection", (error) => console.error("[unhandled]", error));

const [command, file] = process.argv.slice(2);
if (command === "open" && file) {
  const [{ openVideo }, { startServer }] = await Promise.all([import("./edit.ts"), import("./http.ts")]);
  try {
    const { project } = await openVideo(file, {});
    const editor = await startServer();
    process.stderr.write(`Editor for ${project.name}: ${editor.url(project.id)}\nPress Ctrl+C to stop.\n`);
    setInterval(() => undefined, 1 << 30);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1;
  }
} else if (command) {
  process.stderr.write("Usage: ferreto-editor            start the MCP server\n       ferreto-editor open <video>\n");
  process.exitCode = 2;
} else {
  const [{ StdioServerTransport }, { createServer }] = await Promise.all([import("@modelcontextprotocol/sdk/server/stdio.js"), import("./server.ts")]);
  await createServer().connect(new StdioServerTransport());
}
