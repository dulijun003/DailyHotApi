import axios from "axios";
import { config } from "../config.js";

// 企业微信服务端 API
const http = axios.create({ baseURL: config.WECOM_API_BASE, timeout: 10000 });

type WecomResult = { errcode?: number; errmsg?: string } & Record<string, unknown>;

// access_token 缓存，按 secret 区分
const tokens = new Map<string, { value: string; expire: number }>();

const getAccessToken = async (secret: string): Promise<string> => {
  const cached = tokens.get(secret);
  if (cached && cached.expire > Date.now()) return cached.value;
  const { data } = await http.get<WecomResult>("/cgi-bin/gettoken", {
    params: { corpid: config.WECOM_CORP_ID, corpsecret: secret },
  });
  if (data.errcode) throw new Error(`gettoken 失败: ${data.errcode} ${data.errmsg}`);
  const value = data.access_token as string;
  // 提前 5 分钟过期
  tokens.set(secret, { value, expire: Date.now() + ((data.expires_in as number) - 300) * 1000 });
  return value;
};

const post = async (
  secret: string,
  url: string,
  body: Record<string, unknown>,
  retry: boolean = true,
): Promise<WecomResult> => {
  const access_token = await getAccessToken(secret);
  const { data } = await http.post<WecomResult>(url, body, { params: { access_token } });
  // access_token 失效时刷新后重试一次
  if (retry && [40014, 42001].includes(data.errcode as number)) {
    tokens.delete(secret);
    return post(secret, url, body, false);
  }
  if (data.errcode) throw new Error(`${url} 失败: ${data.errcode} ${data.errmsg}`);
  return data;
};

// 文本消息上限 2048 字节，按 600 字切分
const splitText = (text: string): string[] => {
  const chars = Array.from(text);
  const parts: string[] = [];
  for (let i = 0; i < chars.length; i += 600) parts.push(chars.slice(i, i + 600).join(""));
  return parts;
};

const kfSecret = () => config.WECOM_KF_SECRET || config.WECOM_CORP_SECRET;

/** 通过自建应用给企业成员发文本消息 */
export const sendAppText = async (toUser: string, content: string) => {
  for (const part of splitText(content)) {
    await post(config.WECOM_CORP_SECRET, "/cgi-bin/message/send", {
      touser: toUser,
      msgtype: "text",
      agentid: Number(config.WECOM_AGENT_ID),
      text: { content: part },
    });
  }
};

/** 通过微信客服给外部客户发文本消息 */
export const sendKfText = async (openKfId: string, externalUserId: string, content: string) => {
  for (const part of splitText(content)) {
    await post(kfSecret(), "/cgi-bin/kf/send_msg", {
      touser: externalUserId,
      open_kfid: openKfId,
      msgtype: "text",
      text: { content: part },
    });
  }
};

export type KfMessage = {
  msgid: string;
  open_kfid: string;
  external_userid: string;
  send_time: number;
  // 3 客户发送，4 系统推送，5 接待人员发送
  origin: number;
  msgtype: string;
  text?: { content: string };
};

/** 拉取微信客服消息 */
export const syncKfMessages = async (openKfId: string, token: string, cursor: string) => {
  const data = await post(kfSecret(), "/cgi-bin/kf/sync_msg", {
    cursor,
    token,
    open_kfid: openKfId,
    limit: 1000,
  });
  return {
    nextCursor: (data.next_cursor as string) || "",
    hasMore: data.has_more === 1,
    messages: (data.msg_list as KfMessage[]) || [],
  };
};
