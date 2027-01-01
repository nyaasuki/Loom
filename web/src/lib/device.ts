/** Names a browser and its system the way people would, from the User-Agent header. */
export function deviceName(agent: string | null): string {
  if (!agent) return "还没打开过控制台的登录";
  const browser = /Edg/.test(agent)
    ? "Edge"
    : /OPR|Opera/.test(agent)
      ? "Opera"
      : /Firefox|FxiOS/.test(agent)
        ? "Firefox"
        : /MicroMessenger/.test(agent)
          ? "微信"
          : /Chrome|CriOS/.test(agent)
            ? "Chrome"
            : /Safari/.test(agent)
              ? "Safari"
              : null;
  const system = /iPhone/.test(agent)
    ? "iPhone"
    : /iPad/.test(agent)
      ? "iPad"
      : /Android/.test(agent)
        ? "安卓设备"
        : /Windows/.test(agent)
          ? "Windows 电脑"
          : /Mac OS X|Macintosh/.test(agent)
            ? "Mac"
            : /Linux|X11/.test(agent)
              ? "Linux 电脑"
              : null;
  if (browser && system) return `${system}${/[A-Za-z]$/.test(system) ? " " : ""}上的 ${browser}`;
  return browser ?? system ?? agent.slice(0, 40);
}
