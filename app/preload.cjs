// Safe bridge between the renderer and the Electron main process.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cd", {
  run: (task, observe) => ipcRenderer.send("run", { task, observe }),
  stop: () => ipcRenderer.send("stop"),
  answer: (id, ok) => ipcRenderer.send("answer", { id, ok }),
  fresh: (observe) => ipcRenderer.send("new", observe),
  mode: (observe) => ipcRenderer.send("mode", observe),
  resize: (h) => ipcRenderer.send("resize", h),
  hide: () => ipcRenderer.send("hide"),
  quit: () => ipcRenderer.send("quit"),
  onEvent: (cb) => ipcRenderer.on("event", (_e, d) => cb(d)),
});
