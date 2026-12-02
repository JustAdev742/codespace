// `npm run dev`: the Vite client (with hot reload) and the match server
// (restarting on change) side by side. Vite proxies /ws and /api to the server.
import { spawn } from "node:child_process";

const procs = [
  ["client", "npx", ["vite"]],
  ["server", "npx", ["tsx", "watch", "src/server/main.ts"]],
].map(([name, cmd, args]) => {
  const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" });
  const tag = name === "client" ? "\x1b[36m[client]\x1b[0m " : "\x1b[33m[server]\x1b[0m ";
  const pipe = (s) => (d) => s.write(d.toString().replace(/^(?=.)/gm, tag));
  p.stdout.on("data", pipe(process.stdout));
  p.stderr.on("data", pipe(process.stderr));
  p.on("exit", (code) => {
    console.log(`${tag}exited with ${code}`);
    shutdown(code ?? 0);
  });
  return p;
});

let done = false;
function shutdown(code) {
  if (done) return;
  done = true;
  for (const p of procs) p.kill();
  process.exit(code);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
