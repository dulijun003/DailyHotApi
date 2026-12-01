import type { ListContext, RouterData } from "../types.js";
import { config } from "../config.js";
import axios from "axios";
import logger from "./logger.js";

// markdown 内容字节上限（ 群机器人 4096，应用消息 2048 ）
const ROBOT_MAX_BYTES = 4096;
const APP_MAX_BYTES = 2048;

interface WecomResponse {
  errcode: number;
  errmsg: string;
  access_token?: string;
  expires_in?: number;
}

export interface PushResult {
  channel: "robot" | "app";
  success: boolean;
  message: string;
}

// 是否配置了群机器人
const robotEnabled = () => !!config.WECOM_WEBHOOK_KEY;

// 是否配置了自建应用
const appEnabled = () =>
  !!(config.WECOM_CORP_ID && config.WECOM_CORP_SECRET && config.WECOM_AGENT_ID);

// 是否可推送
export const wecomEnabled = () => robotEnabled() || appEnabled();

// access_token 缓存
let tokenCache: { token: string; expiresAt: number } | null = null;

const request = async (path: string, body?: object, params?: object): Promise<WecomResponse> => {
  const { data } = await axios.request<WecomResponse>({
    url: `${config.WECOM_API_BASE.replace(/\/+$/, "")}/cgi-bin${path}`,
    method: body ? "POST" : "GET",
    data: body,
    params,
    timeout: config.REQUEST_TIMEOUT,
  });
  return data;
};

// 获取应用 access_token
const getAccessToken = async (force = false): Promise<string> => {
  if (!force && tokenCache && tokenCache.expiresAt > Date.now()) return tokenCache.token;
  const data = await request("/gettoken", undefined, {
    corpid: config.WECOM_CORP_ID,
    corpsecret: config.WECOM_CORP_SECRET,
  });
  if (data.errcode !== 0 || !data.access_token) {
    throw new Error(`gettoken failed: ${data.errcode} ${data.errmsg}`);
  }
  tokenCache = {
    token: data.access_token,
    // 提前 5 分钟过期
    expiresAt: Date.now() + ((data.expires_in ?? 7200) - 300) * 1000,
  };
  return tokenCache.token;
};

// 生成 markdown 内容，超出字节上限时截断条目
export const buildMarkdown = (list: RouterData, limit: number, maxBytes: number): string => {
  const header = `**${list.title} · ${list.type}**\n`;
  const footer = list.link ? `\n[查看完整榜单](${list.link})` : "";
  let content = header;
  const items = (list.data ?? []).slice(0, limit);
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    // 避免标题中的方括号破坏链接语法
    const title = String(item.title ?? "")
      .replace(/[[\]\n]/g, " ")
      .trim();
    const url = item.mobileUrl || item.url;
    const line = `\n${i + 1}. ${url ? `[${title}](${url})` : title}`;
    if (Buffer.byteLength(content + line + footer, "utf8") > maxBytes) break;
    content += line;
  }
  return content + footer;
};

// 群机器人推送
const sendByRobot = async (content: string): Promise<PushResult> => {
  const data = await request(
    "/webhook/send",
    { msgtype: "markdown", markdown: { content } },
    { key: config.WECOM_WEBHOOK_KEY },
  );
  return { channel: "robot", success: data.errcode === 0, message: data.errmsg };
};

// 自建应用推送
const sendByApp = async (content: string): Promise<PushResult> => {
  const body = {
    touser: config.WECOM_TO_USER,
    msgtype: "markdown",
    agentid: config.WECOM_AGENT_ID,
    markdown: { content },
  };
  let data = await request("/message/send", body, { access_token: await getAccessToken() });
  // token 失效时刷新后重试一次
  if ([40014, 42001].includes(data.errcode)) {
    data = await request("/message/send", body, { access_token: await getAccessToken(true) });
  }
  return { channel: "app", success: data.errcode === 0, message: data.errmsg };
};

// 推送单个榜单至所有已配置的渠道
export const pushList = async (list: RouterData, limit: number): Promise<PushResult[]> => {
  const tasks: [PushResult["channel"], () => Promise<PushResult>][] = [];
  if (robotEnabled()) {
    tasks.push(["robot", () => sendByRobot(buildMarkdown(list, limit, ROBOT_MAX_BYTES))]);
  }
  if (appEnabled()) {
    tasks.push(["app", () => sendByApp(buildMarkdown(list, limit, APP_MAX_BYTES))]);
  }
  return Promise.all(
    tasks.map(async ([channel, send]) => {
      try {
        return await send();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { channel, success: false, message };
      }
    }),
  );
};

// 获取榜单并推送
export const pushSource = async (
  source: string,
  limit: number,
  c?: ListContext,
): Promise<{ source: string; results: PushResult[] }> => {
  // 定时任务没有请求上下文，使用路由默认参数
  const ctx = c ?? { req: { query: () => undefined } };
  const { handleRoute } = await import(`../routes/${source}.js`);
  const list: RouterData = await handleRoute(ctx, false);
  const results = await pushList(list, limit);
  for (const r of results) {
    if (r.success) logger.info(`📨 [WECOM] ${source} pushed via ${r.channel}`);
    else logger.error(`❌ [WECOM] ${source} push via ${r.channel} failed: ${r.message}`);
  }
  return { source, results };
};

// 定时推送
export const startWecomSchedule = () => {
  const times = config.WECOM_PUSH_TIMES.split(",")
    .map((t) => t.trim())
    .filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t));
  const sources = config.WECOM_PUSH_SOURCES.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!times.length || !sources.length) return;
  if (!wecomEnabled()) {
    logger.warn("⚠️ [WECOM] WECOM_PUSH_TIMES is set but no push channel is configured");
    return;
  }
  let lastRun = "";
  const timer = setInterval(async () => {
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const stamp = `${now.toDateString()} ${hhmm}`;
    if (!times.includes(hhmm) || stamp === lastRun) return;
    lastRun = stamp;
    for (const source of sources) {
      try {
        await pushSource(source, config.WECOM_PUSH_LIMIT);
      } catch (error) {
        logger.error(`❌ [WECOM] ${source} push failed: ${error}`);
      }
    }
  }, 20 * 1000);
  timer.unref?.();
  logger.info(`⏰ [WECOM] Scheduled push at ${times.join(", ")} for ${sources.join(", ")}`);
};
