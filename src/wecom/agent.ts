import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import logger from "../utils/logger.js";
import registry from "../registry.js";
import { getPrompt, type Intent } from "./prompts.js";
import type { ChatMessage } from "./store.js";

// ---------- 意图路由：先走关键词规则，未命中再让模型分类 ----------

// 平台别名 → 榜单路由
const ROUTE_ALIASES: Array<[RegExp, string]> = [
  [/微博/, "weibo"],
  [/知乎日报/, "zhihu-daily"],
  [/知乎/, "zhihu"],
  [/百度/, "baidu"],
  [/b站|哔哩|bilibili/i, "bilibili"],
  [/抖音/, "douyin"],
  [/快手/, "kuaishou"],
  [/头条/, "toutiao"],
  [/贴吧/, "tieba"],
  [/掘金/, "juejin"],
  [/36\s*氪|36kr/i, "36kr"],
  [/it\s*之家|ithome/i, "ithome"],
  [/v2ex/i, "v2ex"],
  [/github/i, "github"],
  [/hacker\s*news/i, "hackernews"],
  [/豆瓣/, "douban-movie"],
  [/少数派/, "sspai"],
  [/澎湃/, "thepaper"],
  [/微信读书/, "weread"],
  [/什么值得买/, "smzdm"],
  [/虎扑/, "hupu"],
  [/csdn/i, "csdn"],
  [/腾讯新闻/, "qq-news"],
  [/网易新闻/, "netease-news"],
  [/新浪/, "sina"],
  [/酷安/, "coolapk"],
  [/历史上的今天/, "history"],
  [/地震/, "earthquake"],
];

const HOT_WORDS = /热搜|热榜|热点|热门|榜单|排行|上榜|hot/i;
const API_WORDS = /接口|部署|docker|rss|缓存|端口|报错|vercel|环境变量|\.env|redis|参数|调用/i;
const HUMAN_WORDS = /转人工|人工客服|找人工|真人客服/;

// 全部可用榜单
let routes: string[] | undefined;
const getRoutes = async (): Promise<string[]> => {
  if (!routes) {
    const res = await registry.request("/all");
    const json = (await res.json()) as { routes: Array<{ name: string }> };
    routes = json.routes.map((r) => r.name);
  }
  return routes;
};

export type Route = { intent: Intent; route?: string };

/** 关键词规则 */
export const routeByRules = (text: string): Route | undefined => {
  if (HUMAN_WORDS.test(text)) return { intent: "human" };
  const alias = ROUTE_ALIASES.find(([pattern]) => pattern.test(text));
  if (alias && (HOT_WORDS.test(text) || text.trim().length <= 8)) {
    return { intent: "hot", route: alias[1] };
  }
  if (API_WORDS.test(text)) return { intent: "api" };
  return undefined;
};

// ---------- Claude 调用 ----------

let client: Anthropic | undefined;
const getClient = () => (client ??= new Anthropic());

// 这些模型的请求可能被安全分类器拒绝，开启服务端自动回退
const fallbackOptions = () =>
  /fable-5-[12]|opus-5|sonnet-5-5/.test(config.WECOM_AI_MODEL)
    ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
    : {};

const logApiError = (stage: string, error: unknown) => {
  if (error instanceof Anthropic.AuthenticationError) {
    logger.error(`💬 [WeCom] ${stage}: Claude API Key 无效，请检查 ANTHROPIC_API_KEY`);
  } else if (error instanceof Anthropic.RateLimitError) {
    logger.error(`💬 [WeCom] ${stage}: Claude API 触发限流`);
  } else if (error instanceof Anthropic.APIError) {
    logger.error(`💬 [WeCom] ${stage}: Claude API 错误 ${error.status} ${error.message}`);
  } else {
    logger.error(`💬 [WeCom] ${stage}: ${error instanceof Error ? error.message : error}`);
  }
};

const textOf = (content: Anthropic.Beta.BetaContentBlock[]): string =>
  content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("")
    .trim();

/** 让模型做意图分类 */
const routeByModel = async (text: string): Promise<Route> => {
  try {
    const all = await getRoutes();
    const response = await getClient().beta.messages.create({
      model: config.WECOM_AI_MODEL,
      max_tokens: 2000,
      ...fallbackOptions(),
      system: getPrompt("classify"),
      messages: [{ role: "user", content: text }],
      output_config: {
        effort: "low",
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            properties: {
              intent: { type: "string", enum: ["hot", "api", "default", "no_reply"] },
              route: { anyOf: [{ type: "string", enum: all }, { type: "null" }] },
            },
            required: ["intent", "route"],
            additionalProperties: false,
          },
        },
      },
    });
    if (response.stop_reason !== "end_turn") return { intent: "default" };
    const result = JSON.parse(textOf(response.content)) as { intent: Intent; route: string | null };
    return { intent: result.intent, route: result.route ?? undefined };
  } catch (error) {
    logApiError("意图分类失败", error);
    return { intent: "default" };
  }
};

// ---------- 热榜数据 ----------

type HotItem = { title: string; hot?: number; url?: string };
type HotList = { title: string; type: string; data: HotItem[] };

const getHotList = async (route: string): Promise<HotList | undefined> => {
  try {
    const res = await registry.request(`/${route}?limit=15`);
    if (!res.ok) return undefined;
    const json = (await res.json()) as HotList;
    return json.data?.length ? json : undefined;
  } catch (error) {
    logger.error(
      `💬 [WeCom] 获取 ${route} 榜单失败: ${error instanceof Error ? error.message : error}`,
    );
    return undefined;
  }
};

const formatHotList = (list: HotList, withUrl: boolean): string =>
  list.data
    .map((item, index) => {
      const hot = item.hot ? `（ 热度 ${item.hot} ）` : "";
      return `${index + 1}. ${item.title}${hot}${withUrl && item.url ? ` ${item.url}` : ""}`;
    })
    .join("\n");

// ---------- 安全过滤 ----------

const safeFilter = (text: string): string =>
  config.WECOM_BLOCK_WORDS.some((word) => text.includes(word))
    ? "抱歉，这个问题我不方便回答，您可以回复「转人工」联系人工客服。"
    : text;

const FAILED = "抱歉，我暂时没法回答这个问题，请稍后再试，或回复「转人工」联系人工客服。";

/**
 * 生成回复
 * @returns 回复文本；intent 为 human 或 no_reply 时 reply 为空
 */
export const generateReply = async (
  text: string,
  history: ChatMessage[],
): Promise<{ intent: Intent; reply: string }> => {
  const { intent, route } = routeByRules(text) ?? (await routeByModel(text));
  if (intent === "human" || intent === "no_reply") return { intent, reply: "" };

  // 热榜：先取实时数据，再交给模型组织语言
  let userContent = text;
  let hotList: HotList | undefined;
  if (intent === "hot") {
    hotList = await getHotList(route || "weibo");
    if (!hotList) {
      return { intent, reply: "抱歉，这个榜单暂时获取失败了，请稍后再试，或者换一个平台看看。" };
    }
    userContent = `<热榜数据 平台="${hotList.title}" 类型="${hotList.type}">\n${formatHotList(hotList, true)}\n</热榜数据>\n\n${text}`;
  }

  try {
    const response = await getClient().beta.messages.create({
      model: config.WECOM_AI_MODEL,
      max_tokens: 4000,
      ...fallbackOptions(),
      output_config: { effort: "low" },
      system: getPrompt(intent),
      messages: [
        ...history.map(({ role, content }) => ({ role, content })),
        { role: "user" as const, content: userContent },
      ],
    });
    const reply = response.stop_reason === "refusal" ? "" : textOf(response.content);
    return { intent, reply: reply ? safeFilter(reply) : FAILED };
  } catch (error) {
    logApiError("生成回复失败", error);
    // 模型不可用时，热榜查询仍然直接返回榜单
    if (hotList) {
      return { intent, reply: `${hotList.title}${hotList.type}\n${formatHotList(hotList, false)}` };
    }
    return { intent, reply: FAILED };
  }
};
