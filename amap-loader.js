// A caller can time out before a script finishes. Keep the pending request
// until load/error so a retry cannot install two copies of the same SDK.
const pending = new Map();

export function loadExternalScript(src, name, timeout = 25000) {
  if (window[name]) return Promise.resolve(window[name]);
  if (!pending.has(name)) {
    const script = document.createElement('script');
    const request = new Promise((resolve, reject) => {
      script.onload = () => window[name] ? resolve(window[name]) : reject(new Error(name + ' 未挂载'));
      script.onerror = () => reject(new Error(name + ' 网络受限'));
      script.src = src;
      document.head.appendChild(script);
    });
    pending.set(name, request.finally(() => {
      pending.delete(name);
      script.remove();
    }));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(name + ' 加载超时')), timeout);
    pending.get(name).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export function loadSdk(config) {
  if (config.serviceHost) window._AMapSecurityConfig = { serviceHost: config.serviceHost };
  else if (config.securityKey) window._AMapSecurityConfig = { securityJsCode: config.securityKey };
  return loadExternalScript(
    `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(config.key)}&plugin=AMap.Scale,AMap.ToolBar`,
    'AMap'
  );
}
