const { test } = require("node:test");
const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const flush = () => new Promise((resolve) => setImmediate(resolve));
function load(file, deps, globals = {}) {
  const src = fs.readFileSync(path.join(__dirname, "../src", file + ".ts"), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports, require: (key) => deps[key], ...globals });
  return exports;
}
test("收益页仅在可见时刷新，版本未变不重复读取，重叠请求合并且失败能恢复", async () => {
  let tick,
    show,
    hide,
    cleanup,
    release,
    revision = 1,
    fail = false;
  const role = { getRole: () => "worker", subscribeRoleChange: () => () => {} };
  const access = load(
    "services/worker-access",
    {
      "./api-paths": { apiPaths: { workerAccess: "test" } },
      "./http": { request: async () => ({ data: { allowed: true, ledgerRevision: revision } }) },
      "../utils/session": { getToken: () => "test" },
      "../utils/role": role
    },
    {
      setInterval: (f, ms) => {
        assert.equal(ms, 10000);
        tick = f;
        return 1;
      },
      clearInterval: () => {}
    }
  );
  const stop = access.watchWorkerAccess();
  await flush();
  const { useWorkerRefresh } = load("hooks/useWorkerRefresh", {
    react: {
      useEffect: (f) => {
        cleanup = f();
      },
      useRef: (current) => ({ current })
    },
    "@tarojs/taro": {
      useDidShow: (f) => {
        show = f;
      },
      useDidHide: (f) => {
        hide = f;
      }
    },
    "../utils/role": role,
    "../services/worker-access": access
  });
  const calls = [];
  useWorkerRefresh(async (silent) => {
    calls.push(silent);
    if (calls.length === 2)
      await new Promise((res) => {
        release = res;
      });
    return !fail;
  });
  const pulse = async () => {
    tick();
    await flush();
  };
  await flush();
  show();
  await pulse();
  assert.deepEqual(calls, [false]);
  revision++;
  await pulse();
  revision++;
  await pulse();
  await pulse();
  assert.equal(calls.length, 2);
  release();
  await flush();
  assert.deepEqual(calls, [false, true, true]);
  hide();
  revision++;
  await pulse();
  assert.equal(calls.length, 3);
  show();
  await flush();
  assert.equal(calls.length, 4);
  fail = true;
  revision++;
  await pulse();
  fail = false;
  await pulse();
  await pulse();
  assert.equal(calls.length, 6);
  cleanup();
  revision++;
  await pulse();
  assert.equal(calls.length, 6);
  stop();
});
