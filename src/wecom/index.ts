import { Hono } from "hono";
import { config } from "../config.js";
import logger from "../utils/logger.js";
import { decrypt, verify, xmlValue } from "./crypto.js";
import { sendAppText, sendKfText, syncKfMessages } from "./api.js";
import { generateReply } from "./agent.js";
import {
  addMessage,
  getHistory,
  getKfCursor,
  isDuplicate,
  isManual,
  setKfCursor,
  setManual,
} from "./store.js";

const app = new Hono();

const enabled = () => Boolean(config.WECOM_CORP_ID && config.WECOM_TOKEN && config.WECOM_AES_KEY);

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

// 会话 ID：app:成员UserId 或 kf:客服账号ID:客户ID
const sendTo = async (chatId: string, content: string) => {
  const [type, ...rest] = chatId.split(":");
  if (type === "kf") await sendKfText(rest[0], rest.slice(1).join(":"), content);
  else await sendAppText(rest.join(":"), content);
};

const notifyAdmin = async (content: string) => {
  if (!config.WECOM_ADMIN_USER) return;
  try {
    await sendAppText(config.WECOM_ADMIN_USER, content);
  } catch (error) {
    logger.error(`💬 [WeCom] 通知管理员失败: ${errorText(error)}`);
  }
};

// 同一会话的消息按顺序处理
const queues = new Map<string, Promise<void>>();
const enqueue = (chatId: string, task: () => Promise<void>) => {
  const next = (queues.get(chatId) ?? Promise.resolve()).then(task).catch((error) => {
    logger.error(`💬 [WeCom] 处理 ${chatId} 的消息失败: ${errorText(error)}`);
  });
  queues.set(chatId, next);
  next.finally(() => {
    if (queues.get(chatId) === next) queues.delete(chatId);
  });
};

/**
 * 管理员指令
 * /manual 会话ID       人工接管
 * /auto 会话ID         恢复机器人
 * /reply 会话ID 内容    以人工身份回复
 */
const handleAdminCommand = async (text: string): Promise<boolean> => {
  const match = text.match(/^\/(manual|auto|reply)\s+(\S+)\s*([\s\S]*)$/);
  if (!match) return false;
  const [, command, chatId, content] = match;
  if (command === "reply") {
    if (!content) {
      await notifyAdmin("用法：/reply 会话ID 回复内容");
      return true;
    }
    await sendTo(chatId, content);
    addMessage(chatId, "assistant", content);
    setManual(chatId, true);
    await notifyAdmin(`已回复 ${chatId}`);
  } else {
    setManual(chatId, command === "manual");
    await notifyAdmin(command === "manual" ? `${chatId} 已转人工` : `${chatId} 已恢复机器人回复`);
  }
  return true;
};

/** 处理一条用户文本消息 */
const handleText = async (chatId: string, text: string) => {
  logger.info(`💬 [WeCom] ${chatId}: ${text}`);

  // 人工接管中：只记录并转给管理员，不自动回复
  if (isManual(chatId)) {
    addMessage(chatId, "user", text);
    await notifyAdmin(
      `[人工会话] ${chatId}\n${text}\n\n回复：/reply ${chatId} 内容\n结束：/auto ${chatId}`,
    );
    return;
  }

  const { intent, reply } = await generateReply(text, getHistory(chatId));
  addMessage(chatId, "user", text);

  if (intent === "no_reply") return;
  if (intent === "human") {
    setManual(chatId, true);
    const tip = "好的，已为您转接人工客服，请稍等。";
    addMessage(chatId, "assistant", tip);
    await sendTo(chatId, tip);
    await notifyAdmin(
      `[转人工] ${chatId}\n${text}\n\n回复：/reply ${chatId} 内容\n结束：/auto ${chatId}`,
    );
    return;
  }

  addMessage(chatId, "assistant", reply);
  await sendTo(chatId, reply);
  logger.info(`💬 [WeCom] 回复 ${chatId}（ ${intent} ）: ${reply}`);
};

// 超过有效期的消息不再回复，避免重启或积压后集中回复旧消息
const isExpired = (seconds: number) => Date.now() / 1000 - seconds > config.WECOM_MESSAGE_EXPIRE;

/** 微信客服：收到事件后拉取新消息 */
const handleKfEvent = async (openKfId: string, token: string) => {
  let hasMore = true;
  while (hasMore) {
    const result = await syncKfMessages(openKfId, token, getKfCursor(openKfId));
    if (result.nextCursor) setKfCursor(openKfId, result.nextCursor);
    hasMore = result.hasMore && Boolean(result.nextCursor);
    for (const message of result.messages) {
      // 只处理客户发来的文本消息
      if (message.origin !== 3 || isExpired(message.send_time) || isDuplicate(message.msgid)) {
        continue;
      }
      const chatId = `kf:${message.open_kfid}:${message.external_userid}`;
      const text = message.msgtype === "text" ? message.text?.content.trim() : "";
      enqueue(chatId, () =>
        text ? handleText(chatId, text) : sendTo(chatId, "目前只支持文字消息哦。"),
      );
    }
  }
};

/** 分发解密后的回调消息 */
const dispatch = async (xml: string) => {
  const msgType = xmlValue(xml, "MsgType");

  if (msgType === "event") {
    if (xmlValue(xml, "Event") === "kf_msg_or_event") {
      const openKfId = xmlValue(xml, "OpenKfId");
      enqueue(`kf-sync:${openKfId}`, () => handleKfEvent(openKfId, xmlValue(xml, "Token")));
    }
    return;
  }

  // 自建应用收到的成员消息
  const user = xmlValue(xml, "FromUserName");
  const msgId = xmlValue(xml, "MsgId");
  if (!user || isExpired(Number(xmlValue(xml, "CreateTime")))) return;
  if (msgId && isDuplicate(msgId)) return;

  const chatId = `app:${user}`;
  if (msgType !== "text") {
    enqueue(chatId, () => sendTo(chatId, "目前只支持文字消息哦。"));
    return;
  }
  const text = xmlValue(xml, "Content").trim();
  if (!text) return;
  enqueue(chatId, async () => {
    if (user === config.WECOM_ADMIN_USER && (await handleAdminCommand(text))) return;
    await handleText(chatId, text);
  });
};

// 校验回调地址
app.get("/", (c) => {
  if (!enabled()) return c.text("WeCom bot is not configured", 404);
  const { msg_signature, timestamp, nonce, echostr } = c.req.query();
  if (!echostr || !verify(msg_signature, config.WECOM_TOKEN, timestamp, nonce, echostr)) {
    return c.text("invalid signature", 403);
  }
  try {
    return c.text(decrypt(config.WECOM_AES_KEY, echostr).message);
  } catch (error) {
    logger.error(`💬 [WeCom] 回调地址校验失败: ${errorText(error)}`);
    return c.text("decrypt failed", 400);
  }
});

// 接收消息与事件
app.post("/", async (c) => {
  if (!enabled()) return c.text("WeCom bot is not configured", 404);
  const { msg_signature, timestamp, nonce } = c.req.query();
  const encrypted = xmlValue(await c.req.text(), "Encrypt");
  if (!encrypted || !verify(msg_signature, config.WECOM_TOKEN, timestamp, nonce, encrypted)) {
    return c.text("invalid signature", 403);
  }
  let xml: string;
  try {
    const result = decrypt(config.WECOM_AES_KEY, encrypted);
    if (result.receiveId !== config.WECOM_CORP_ID) return c.text("invalid receiveid", 403);
    xml = result.message;
  } catch (error) {
    logger.error(`💬 [WeCom] 消息解密失败: ${errorText(error)}`);
    return c.text("decrypt failed", 400);
  }
  // 企业微信要求 5 秒内响应，先应答，再异步处理并通过接口主动回复
  dispatch(xml).catch((error) => logger.error(`💬 [WeCom] 消息分发失败: ${errorText(error)}`));
  return c.text("success");
});

export default app;
