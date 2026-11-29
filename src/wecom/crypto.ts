import crypto from "crypto";

// 企业微信回调加解密（ AES-256-CBC，块大小按 32 字节做 PKCS#7 填充 ）
const BLOCK_SIZE = 32;

const getKey = (encodingAesKey: string): Buffer => {
  const key = Buffer.from(encodingAesKey + "=", "base64");
  if (key.length !== 32) throw new Error("WECOM_AES_KEY 无效，应为 43 位字符");
  return key;
};

/** 计算签名：sha1( sort(token, timestamp, nonce, encrypt).join("") ) */
export const sign = (token: string, timestamp: string, nonce: string, encrypt: string): string =>
  crypto
    .createHash("sha1")
    .update([token, timestamp, nonce, encrypt].sort().join(""))
    .digest("hex");

/** 校验签名（ 定长比较 ） */
export const verify = (
  signature: string,
  token: string,
  timestamp: string,
  nonce: string,
  encrypt: string,
): boolean => {
  const expected = Buffer.from(sign(token, timestamp, nonce, encrypt));
  const actual = Buffer.from(signature || "");
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
};

/** 解密，返回明文消息与 receiveId（ 企业 ID ） */
export const decrypt = (
  encodingAesKey: string,
  encrypted: string,
): { message: string; receiveId: string } => {
  const key = getKey(encodingAesKey);
  const decipher = crypto.createDecipheriv("aes-256-cbc", key, key.subarray(0, 16));
  decipher.setAutoPadding(false);
  const padded = Buffer.concat([decipher.update(encrypted, "base64"), decipher.final()]);
  const pad = padded[padded.length - 1];
  if (pad < 1 || pad > BLOCK_SIZE) throw new Error("解密失败：填充无效");
  const plain = padded.subarray(0, padded.length - pad);
  // 16 字节随机串 + 4 字节消息长度 + 消息 + receiveId
  const length = plain.readUInt32BE(16);
  if (20 + length > plain.length) throw new Error("解密失败：长度无效");
  return {
    message: plain.subarray(20, 20 + length).toString("utf8"),
    receiveId: plain.subarray(20 + length).toString("utf8"),
  };
};

/** 加密（ 被动回复或测试时使用 ） */
export const encrypt = (encodingAesKey: string, message: string, receiveId: string): string => {
  const key = getKey(encodingAesKey);
  const body = Buffer.from(message, "utf8");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const plain = Buffer.concat([crypto.randomBytes(16), length, body, Buffer.from(receiveId)]);
  const pad = BLOCK_SIZE - (plain.length % BLOCK_SIZE);
  const cipher = crypto.createCipheriv("aes-256-cbc", key, key.subarray(0, 16));
  cipher.setAutoPadding(false);
  return Buffer.concat([
    cipher.update(Buffer.concat([plain, Buffer.alloc(pad, pad)])),
    cipher.final(),
  ]).toString("base64");
};

/** 从 XML 中取出某个标签的文本（ 兼容 CDATA ） */
export const xmlValue = (xml: string, tag: string): string => {
  const match = xml.match(
    new RegExp(`<${tag}>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))</${tag}>`),
  );
  return match ? (match[1] ?? match[2] ?? "") : "";
};
