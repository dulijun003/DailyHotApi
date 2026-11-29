import fs from "fs";
import path from "path";
import { config } from "../config.js";
import logger from "../utils/logger.js";

export type ChatMessage = { role: "user" | "assistant"; content: string; time: number };

type StoreData = {
  // 会话历史
  history: Record<string, ChatMessage[]>;
  // 人工接管的到期时间（ 毫秒时间戳 ）
  manual: Record<string, number>;
  // 微信客服消息游标
  kfCursor: Record<string, string>;
};

const file = path.resolve(config.WECOM_DATA_DIR, "wecom-store.json");
let data: StoreData = { history: {}, manual: {}, kfCursor: {} };

try {
  if (fs.existsSync(file)) data = { ...data, ...JSON.parse(fs.readFileSync(file, "utf8")) };
} catch (error) {
  logger.error(`💬 [WeCom] 读取会话数据失败: ${error instanceof Error ? error.message : error}`);
}

// 延迟写盘，避免每条消息都落盘
let timer: NodeJS.Timeout | undefined;
let warned = false;
const save = () => {
  if (timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data));
    } catch (error) {
      if (!warned) {
        warned = true;
        logger.error(
          `💬 [WeCom] 会话数据无法写入 ${file}，重启后历史将丢失: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }, 1000);
  timer.unref();
};

/** 获取会话历史 */
export const getHistory = (chatId: string): ChatMessage[] => data.history[chatId] || [];

/** 追加一条消息，超出上限时丢弃最旧的 */
export const addMessage = (chatId: string, role: ChatMessage["role"], content: string) => {
  const list = [...getHistory(chatId), { role, content, time: Date.now() }];
  data.history[chatId] = list.slice(-config.WECOM_MAX_HISTORY);
  save();
};

/** 是否处于人工接管 */
export const isManual = (chatId: string): boolean => {
  const expire = data.manual[chatId];
  if (!expire) return false;
  if (expire > Date.now()) return true;
  delete data.manual[chatId];
  save();
  return false;
};

/** 切换人工接管 */
export const setManual = (chatId: string, enabled: boolean) => {
  if (enabled) data.manual[chatId] = Date.now() + config.WECOM_MANUAL_TIMEOUT * 1000;
  else delete data.manual[chatId];
  save();
};

export const getKfCursor = (openKfId: string): string => data.kfCursor[openKfId] || "";
export const setKfCursor = (openKfId: string, cursor: string) => {
  data.kfCursor[openKfId] = cursor;
  save();
};

// 已处理的消息 ID（ 企业微信超时会重推，需要去重 ）
const seen = new Map<string, number>();
export const isDuplicate = (msgId: string): boolean => {
  const now = Date.now();
  for (const [id, time] of seen) if (now - time > 600_000) seen.delete(id);
  if (seen.has(msgId)) return true;
  seen.set(msgId, now);
  return false;
};
