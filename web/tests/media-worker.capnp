using Workerd = import "/workerd/workerd.capnp";

# 离线运行原生 FixedLengthStream，不监听端口，也不访问远端。
const checks :Workerd.Config = (
  services = [(name = "media", worker = (
    compatibilityDate = "2026-12-27",
    modules = [
      (name = "test.mjs", esModule = embed "media-worker.mjs"),
      (name = "worker.mjs", esModule = embed "../worker/media-range-worker.mjs")
    ]
  ))]
);
