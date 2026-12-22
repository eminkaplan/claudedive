// Safe bridge between the renderer and the Electron main process.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cd", {
  run: (task, observe) => ipcRenderer.send("run", { task, observe }),
  cancel: () => ipcRenderer.send("cancel"),
  resize: (h) => ipcRenderer.send("resize", h),
  hide: () => ipcRenderer.send("hide"),
  quit: () => ipcRenderer.send("quit"),
  onEvent: (cb) => ipcRenderer.on("event", (_e, d) => cb(d)),
});
